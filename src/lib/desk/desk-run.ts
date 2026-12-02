import { analyzeInstrument, type InstrumentAnalysis } from "./engine.ts";
import { INSTRUMENTS } from "./instruments.ts";
import { disciplineCheck } from "./risk.ts";
import { dayKey, marketHours, newsBlackout, sessionsNow, type NewsEvent, type SessionSnapshot } from "./sessions.ts";
import type { InstrumentId, JournalMark, Settings } from "./types.ts";
import { INSTRUMENT_IDS } from "./types.ts";
import type { MarketBundle } from "../market/types.ts";

export type DeskRow = InstrumentAnalysis & { disabled: boolean; newsNote: string };

/** Close of the session before the latest daily bar. Not Yahoo chartPreviousClose (that is the close before the requested range). */
export function priorDailyClose(daily: { close: number }[]): number | null {
  if (daily.length < 2) return null;
  const close = daily[daily.length - 2]!.close;
  return Number.isFinite(close) && close !== 0 ? close : null;
}

export function runDesk(input: {
  bundles: MarketBundle[];
  settings: Settings;
  events: NewsEvent[] | null;
  calendarOk: boolean;
  calendarError: string | null;
  now: Date;
  journal: JournalMark[];
  issuedDays: string[];
}): { rows: DeskRow[]; sessions: SessionSnapshot; market: ReturnType<typeof marketHours> } {
  const sessions = sessionsNow(input.now, input.settings.timezone);
  const market = marketHours(input.now);
  const day = dayKey(input.now, input.settings.timezone);
  const discipline = disciplineCheck({
    enforce: input.settings.enforceDiscipline,
    day,
    maxTrades: input.settings.maxTradesPerDay,
    maxLosses: input.settings.maxConsecutiveLosses,
    cooldownMin: input.settings.cooldownMinutes,
    dailyLossLimitPct: input.settings.dailyLossLimitPct,
    riskPct: input.settings.riskPct,
    issuedDays: input.issuedDays,
    journal: input.journal.map((j) => ({
      day: dayKey(new Date(j.markedAt), input.settings.timezone),
      result: j.result,
      markedAt: j.markedAt,
    })),
    now: input.now.getTime(),
  });

  const rows: DeskRow[] = INSTRUMENT_IDS.map((id) => {
    const spec = INSTRUMENTS[id];
    const bundle = input.bundles.find((b) => b.instrumentId === id);
    if (!input.settings.enabled[id]) {
      return disabledRow(id, "Instrument disabled in Settings.");
    }
    const extra: string[] = [];
    if (discipline.blocked) extra.push(...discipline.reasons);
    if (input.settings.preferredSessionsOnly && !spec.preferredSessions.some((s) => sessions.active.includes(s))) {
      extra.push(`Outside the preferred session for ${id} (${spec.preferredSessions.join(", ")}).`);
    }
    if (spec.estimatedSpread > input.settings.maxSpread[id]) {
      extra.push(
        `Estimated spread ${spec.estimatedSpread} is above your maximum ${input.settings.maxSpread[id]}. The vendor does not send a live bid/ask.`,
      );
    }
    let newsNote = "";
    if (!input.calendarOk) {
      newsNote = input.calendarError
        ? `News filter unavailable (${input.calendarError}). Nothing was invented.`
        : "News filter unavailable. The economic calendar is disconnected.";
    } else if (input.settings.useNewsFilter && input.events) {
      const gate = newsBlackout(input.events, spec.currencies, input.now.getTime(), input.settings.newsBlackoutMin);
      if (gate.blocked && gate.reason) extra.push(gate.reason);
      else if (gate.next) {
        const mins = Math.round((gate.next.time - input.now.getTime()) / 60000);
        newsNote = `Next high-impact ${gate.next.country}: ${gate.next.title} in ${mins} min.`;
      } else newsNote = "No high-impact USD, GBP, or JPY event inside the loaded calendar.";
    } else newsNote = "News filter is turned off in Settings.";

    if (!bundle) {
      const row = analyzeInstrument({
        instrumentId: id,
        candles: {},
        nowSec: Math.floor(input.now.getTime() / 1000),
        marketOpen: market.open,
        marketReason: market.reason,
        connected: false,
        sourceLabel: "No response from the data feed.",
        spread: spec.estimatedSpread,
        slippage: input.settings.slippage[id],
        minRr: input.settings.minRr,
        minScore: input.settings.minScore,
        mode: input.settings.mode,
        extraBlocks: ["Market data has not loaded.", ...extra],
        price: null,
      });
      return { ...row, disabled: false, newsNote };
    }
    if (!bundle.ok) {
      const row = analyzeInstrument({
        instrumentId: id,
        candles: {},
        nowSec: Math.floor(input.now.getTime() / 1000),
        marketOpen: market.open,
        marketReason: market.reason,
        connected: false,
        sourceLabel: bundle.error,
        spread: spec.estimatedSpread,
        slippage: input.settings.slippage[id],
        minRr: input.settings.minRr,
        minScore: input.settings.minScore,
        mode: input.settings.mode,
        extraBlocks: [bundle.error, ...extra],
        price: null,
      });
      return { ...row, disabled: false, newsNote };
    }
    const row = analyzeInstrument({
      instrumentId: id,
      candles: bundle.candles,
      nowSec: Math.floor(input.now.getTime() / 1000),
      marketOpen: market.open,
      marketReason: market.reason,
      connected: true,
      sourceLabel: `${bundle.vendor}. Delayed vendor quote, not a broker bid/ask. ${bundle.warnings.join(" ")}`.trim(),
      spread: spec.estimatedSpread,
      slippage: input.settings.slippage[id],
      minRr: input.settings.minRr,
      minScore: input.settings.minScore,
      mode: input.settings.mode,
      extraBlocks: extra,
      price: bundle.price,
    });
    const prev = priorDailyClose(bundle.candles.D1) ?? (bundle.previousClose != null && bundle.previousClose !== 0 ? bundle.previousClose : null);
    const change =
      bundle.price != null && prev != null ? ((bundle.price - prev) / prev) * 100 : null;
    return {
      ...row,
      disabled: false,
      newsNote,
      changeNote: change == null ? bundle.currency ?? "" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}% vs prior daily close`,
    };
  });

  return { rows, sessions, market };
}

function disabledRow(id: InstrumentId, reason: string): DeskRow {
  return {
    instrumentId: id,
    quality: {
      connected: false,
      marketOpen: false,
      marketReason: reason,
      stale: false,
      staleReason: null,
      gaps: 0,
      asOf: null,
      allowConfirm: false,
      sourceLabel: reason,
    },
    condition: "Disabled",
    htf: "—",
    price: null,
    changeNote: "",
    candidates: [],
    confirmed: null,
    developing: [],
    blocked: [reason],
    modelTf: "M15",
    overlays: null,
    disabled: true,
    newsNote: "",
  };
}
