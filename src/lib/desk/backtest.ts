import { findCandidates, readHtf, type Candidate } from "./engine.ts";
import { buildModel, lastClosedIndex, structureBiasAt, type SeriesModel } from "./market-structure.ts";
import type { Candle, InstrumentId, TradeStyle } from "./types.ts";
import { TF_SEC } from "./types.ts";
import { marketHours, sessionsNow } from "./sessions.ts";

type Sim = {
  outcome: BacktestTrade["outcome"];
  exit: number;
  exitIndex: number;
  fill: number;
  stop: number;
  risk: number;
};

export type BacktestTrade = {
  instrumentId: InstrumentId;
  setupId: string;
  setupName: string;
  style: TradeStyle;
  direction: "BUY" | "SELL";
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  stop: number;
  r: number;
  outcome: "tp2" | "tp3" | "sl" | "expiry";
  session: string;
};

export type StatBlock = {
  label: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number | null;
  profitFactor: number | null;
  avgR: number | null;
  expectancy: number | null;
  maxDrawdownR: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  maxConsecutiveLosses: number;
};

export type BacktestReport = {
  instrumentId: InstrumentId;
  style: TradeStyle;
  trades: BacktestTrade[];
  overall: StatBlock;
  bySetup: StatBlock[];
  bySession: StatBlock[];
  equity: { time: number; r: number }[];
  assumptions: string[];
  windowStart: number | null;
  windowEnd: number | null;
};

function stats(label: string, trades: BacktestTrade[]): StatBlock {
  const wins = trades.filter((t) => t.r > 0);
  const losses = trades.filter((t) => t.r < 0);
  const grossWin = wins.reduce((a, t) => a + t.r, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.r, 0));
  let peak = 0;
  let equity = 0;
  let maxDd = 0;
  let consec = 0;
  let maxConsec = 0;
  for (const t of trades) {
    equity += t.r;
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak - equity);
    if (t.r < 0) {
      consec += 1;
      maxConsec = Math.max(maxConsec, consec);
    } else consec = 0;
  }
  const avg = (arr: BacktestTrade[]) => (arr.length ? arr.reduce((s, t) => s + t.r, 0) / arr.length : null);
  return {
    label,
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : null,
    profitFactor: grossLoss === 0 ? (grossWin > 0 ? null : null) : grossWin / grossLoss,
    avgR: avg(trades),
    expectancy: avg(trades),
    maxDrawdownR: trades.length ? maxDd : null,
    avgWinR: avg(wins),
    avgLossR: avg(losses),
    maxConsecutiveLosses: maxConsec,
  };
}

function runBar(candles: Candle[], i: number, cand: Candidate, maxBars: number): Sim | null {
  const next = candles[i + 1];
  if (!next) return null;
  const gap = next.open - candles[i]!.close;
  const fill = cand.entry + gap;
  const stop = cand.stop + gap;
  const tp2 = cand.tp2 + gap;
  const tp3 = cand.tp3 + gap;
  if (cand.direction === "BUY" && !(stop < fill)) return null;
  if (cand.direction === "SELL" && !(stop > fill)) return null;
  if (cand.direction === "BUY" && next.low <= stop && next.open <= stop) return null;
  const risk = Math.abs(fill - stop);
  if (!(risk > 0)) return null;
  const last = Math.min(candles.length - 1, i + maxBars);
  for (let j = i + 1; j <= last; j++) {
    const c = candles[j]!;
    const sl = cand.direction === "BUY" ? c.low <= stop : c.high >= stop;
    const hit3 = cand.direction === "BUY" ? c.high >= tp3 : c.low <= tp3;
    const hit2 = cand.direction === "BUY" ? c.high >= tp2 : c.low <= tp2;
    if (sl && (hit2 || hit3)) return { outcome: "sl", exit: stop, exitIndex: j, fill, stop, risk };
    if (sl) return { outcome: "sl", exit: stop, exitIndex: j, fill, stop, risk };
    if (hit3) return { outcome: "tp3", exit: tp3, exitIndex: j, fill, stop, risk };
    if (hit2) return { outcome: "tp2", exit: tp2, exitIndex: j, fill, stop, risk };
  }
  const c = candles[last]!;
  return { outcome: "expiry", exit: c.close, exitIndex: last, fill, stop, risk };
}

export function runBacktest(input: {
  instrumentId: InstrumentId;
  style: TradeStyle;
  setup: Candle[];
  h1: Candle[];
  h4: Candle[];
  m15: Candle[];
  daily: Candle[];
  spread: number;
  slippage: number;
  minRr: number;
  minScore: number;
  displayTz: string;
}): BacktestReport {
  const assumptions = [
    "Signals are decided on the close of each setup bar using only swings that were already confirmed.",
    "Fill is the next bar's open, shifted by the same spread and slippage already inside the signal entry. Same-bar stop and target is counted as a stop.",
    "No news blackout is applied — the calendar is not replayed inside the backtest.",
    "Higher-timeframe bias uses only candles that had closed before the setup bar closed.",
    "Results are hypothetical R-multiples, not brokerage P&L. Spread and slippage are the estimates in Settings.",
    "Bars outside futures market hours are skipped, the same way live confirmation is held when the market is closed.",
  ];
  if (input.style === "scalping") {
    assumptions.push(
      "Live mode does not confirm scalps. This test still replays them so you can see the hypothetical result. It is not a forecast and it is not what the desk will alert.",
    );
  }
  const setupTf = input.style === "scalping" ? TF_SEC.M5 : TF_SEC.M15;
  const model = buildModel(input.setup, input.daily);
  const h1m = input.h1.length > 50 ? buildModel(input.h1, input.daily) : null;
  const h4m = input.h4.length > 30 ? buildModel(input.h4, input.daily) : null;
  const m15m = input.m15.length > 50 ? buildModel(input.m15, input.daily) : null;
  const maxBars = input.style === "scalping" ? 6 : 24;
  const trades: BacktestTrade[] = [];
  let cursor = 80;
  for (let i = 80; i < model.candles.length - 2; i++) {
    if (i < cursor) continue;
    if (!marketOpenAt(model.candles[i]!.time)) continue;
    const asOf = model.candles[i]!.time + setupTf;
    const htf = htfAt(input.style, h1m, h4m, m15m, asOf);
    const cands = findCandidates({
      model,
      i,
      style: input.style,
      htf,
      spread: input.spread,
      slippage: input.slippage,
      minRr: input.minRr,
      trigger: true,
      triggerNote: "Backtest treats the setup-bar close as the trigger. A separate entry-timeframe candle is not replayed.",
      m15: "Backtest",
      m5: "Backtest",
      m1: "Not replayed",
      entryPoints: input.style === "scalping" ? 6 : 8,
    });
    const pick = cands.find((c) => c.gates.length === 0 && c.breakdown.total >= input.minScore);
    if (!pick) continue;
    const sim = runBar(model.candles, i, pick, maxBars);
    if (!sim) continue;
    const r = pick.direction === "BUY" ? (sim.exit - sim.fill) / sim.risk : (sim.fill - sim.exit) / sim.risk;
    const when = new Date(model.candles[i]!.time * 1000);
    const sess = sessionsNow(when, input.displayTz);
    trades.push({
      instrumentId: input.instrumentId,
      setupId: pick.setupId,
      setupName: pick.setupId,
      style: input.style,
      direction: pick.direction,
      entryTime: model.candles[i + 1]!.time,
      exitTime: model.candles[sim.exitIndex]!.time,
      entry: sim.fill,
      exit: sim.exit,
      stop: sim.stop,
      r,
      outcome: sim.outcome,
      session: sess.overlap ? "overlap" : (sess.active[0] ?? "off"),
    });
    cursor = sim.exitIndex + 1;
  }
  const bySetupMap = new Map<string, BacktestTrade[]>();
  const bySessMap = new Map<string, BacktestTrade[]>();
  for (const t of trades) {
    const a = bySetupMap.get(t.setupId) ?? [];
    a.push(t);
    bySetupMap.set(t.setupId, a);
    const b = bySessMap.get(t.session) ?? [];
    b.push(t);
    bySessMap.set(t.session, b);
  }
  let equityR = 0;
  const equity = trades.map((t) => {
    equityR += t.r;
    return { time: t.exitTime, r: equityR };
  });
  return {
    instrumentId: input.instrumentId,
    style: input.style,
    trades,
    overall: stats("All", trades),
    bySetup: [...bySetupMap.entries()].map(([k, v]) => stats(k, v)),
    bySession: [...bySessMap.entries()].map(([k, v]) => stats(k, v)),
    equity,
    assumptions,
    windowStart: model.candles[80]?.time ?? null,
    windowEnd: model.candles.at(-1)?.time ?? null,
  };
}

function htfAt(
  style: TradeStyle,
  h1: SeriesModel | null,
  h4: SeriesModel | null,
  m15: SeriesModel | null,
  asOfClose: number,
) {
  const snap = (model: SeriesModel | null, tf: number, name: string) => {
    if (!model) return { dir: "range" as const, strong: false, name };
    const i = lastClosedIndex(model.candles, tf, asOfClose);
    if (i < 30) return { dir: "range" as const, strong: false, name };
    const dir = structureBiasAt(model.swings, i);
    const adx = model.ind.adx[i];
    return { dir, strong: adx != null && adx >= 25 && dir !== "range", name };
  };
  if (style === "scalping") return readHtf("scalping", snap(m15, TF_SEC.M15, "M15"), snap(h1, TF_SEC.H1, "H1"));
  return readHtf("intraday", snap(h1, TF_SEC.H1, "H1"), snap(h4, TF_SEC.H4, "H4"));
}

export function marketOpenAt(timeSec: number): boolean {
  return marketHours(new Date(timeSec * 1000)).open;
}
