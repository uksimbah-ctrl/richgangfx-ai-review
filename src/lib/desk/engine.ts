import { ema, volatilityRegime, type IndicatorPack } from "./indicators.ts";
import {
  buildModel,
  candlePattern,
  describeCondition,
  isTriggerCandle,
  lastClosedIndex,
  overlaps,
  sessionExtreme,
  structureBiasAt,
  visibleSwings,
  zoneAlive,
  type SeriesModel,
  type StructureEvent,
  type Sweep,
  type Zone,
} from "./market-structure.ts";
import { gradeFor, type Grade } from "./score.ts";
import type {
  Candle,
  Direction,
  InstrumentId,
  ScoreBreakdown,
  SetupId,
  Signal,
  SignalStatus,
  Timeframe,
  TradeStyle,
} from "./types.ts";
import { SETUP_NAMES, TF_SEC } from "./types.ts";

export type HtfRead = {
  dir: "bull" | "bear" | "neutral";
  strong: boolean;
  points: number;
  note: string;
};

export type Candidate = {
  setupId: SetupId;
  direction: Direction;
  style: TradeStyle;
  entry: number;
  entryZone: [number, number];
  stop: number;
  tp1: number;
  tp2: number;
  tp3: number;
  rr: number;
  anchorTime: number;
  breakdown: ScoreBreakdown;
  structure: string;
  liquidity: string;
  smc: string;
  indicators: string;
  condition: string;
  invalidation: string;
  htf: string;
  m15: string;
  m5: string;
  m1: string;
  entryAssumed: boolean;
  atr: number;
  gates: string[];
};

export function gradeLabel(score: number): Grade {
  return gradeFor(score);
}

export function readHtf(
  style: TradeStyle,
  primary: { dir: "bull" | "bear" | "range"; strong: boolean; name: string },
  secondary: { dir: "bull" | "bear" | "range"; strong: boolean; name: string } | null,
): HtfRead {
  const map = (d: "bull" | "bear" | "range") => (d === "range" ? "neutral" : d);
  const p = map(primary.dir);
  const s = secondary ? map(secondary.dir) : "neutral";
  const note = secondary
    ? `${primary.name} ${primary.dir}${primary.strong ? " (strong)" : ""}; ${secondary.name} ${secondary.dir}.`
    : `${primary.name} ${primary.dir}${primary.strong ? " (strong)" : ""}.`;
  if (style === "scalping") {
    if (p === "bull" || p === "bear") {
      if (s === p && (primary.strong || secondary?.strong)) return { dir: p, strong: true, points: 15, note };
      if (s === "neutral" || s === p) return { dir: p, strong: primary.strong, points: 11, note };
      if (secondary?.strong) return { dir: p, strong: false, points: 4, note: `${note} Higher timeframe strongly opposes.` };
      return { dir: p, strong: false, points: 7, note: `${note} Higher timeframe leans the other way.` };
    }
    return { dir: "neutral", strong: false, points: 6, note };
  }
  if (p !== "neutral" && s === p && (primary.strong || secondary?.strong)) {
    return { dir: p, strong: true, points: 15, note };
  }
  if (p !== "neutral" && (s === p || s === "neutral")) return { dir: p, strong: false, points: 10, note };
  if (p !== "neutral" && s !== p) return { dir: p, strong: false, points: 4, note: `${note} H4/H1 are not aligned.` };
  return { dir: "neutral", strong: false, points: 6, note };
}

function roundZone(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}

function targets(
  direction: Direction,
  entry: number,
  stop: number,
  minRr: number,
  magnets: number[],
): { tp1: number; tp2: number; tp3: number; rr: number } | null {
  const risk = Math.abs(entry - stop);
  if (!(risk > 0)) return null;
  const side = direction === "BUY" ? 1 : -1;
  const beyond = magnets
    .filter((m) => (m - entry) * side > risk * 0.6)
    .sort((a, b) => Math.abs(a - entry) - Math.abs(b - entry));
  const atR = (r: number) => entry + side * risk * r;
  const tp1 = beyond.find((m) => Math.abs(m - entry) / risk <= 1.6) ?? atR(1);
  const tp2raw = beyond.find((m) => Math.abs(m - entry) >= Math.abs(tp1 - entry) * 1.15 && Math.abs(m - entry) / risk >= minRr);
  const tp2 = tp2raw ?? atR(Math.max(2, minRr));
  const tp3raw = beyond.find((m) => Math.abs(m - entry) >= Math.abs(tp2 - entry) * 1.1);
  const tp3 = tp3raw ?? atR(Math.max(3, minRr + 1));
  const rr = Math.abs(tp2 - entry) / risk;
  if (rr + 1e-9 < minRr) return null;
  return { tp1, tp2, tp3, rr };
}

function indicatorNotes(ind: IndicatorPack, i: number, direction: Direction, close: number): { points: number; note: string } {
  const bits: string[] = [];
  let n = 0;
  const e9 = ind.ema9[i];
  const e20 = ind.ema20[i];
  const e50 = ind.ema50[i];
  const stackBull = e9 != null && e20 != null && e50 != null && e9 > e20 && e20 > e50;
  const stackBear = e9 != null && e20 != null && e50 != null && e9 < e20 && e20 < e50;
  if ((direction === "BUY" && stackBull) || (direction === "SELL" && stackBear)) {
    n += 1;
    bits.push(direction === "BUY" ? "EMA 9/20/50 stacked up" : "EMA 9/20/50 stacked down");
  }
  const rv = ind.rsi[i];
  if (rv != null && ((direction === "BUY" && rv >= 50 && rv < 75) || (direction === "SELL" && rv <= 50 && rv > 25))) {
    n += 1;
    bits.push(`RSI ${rv.toFixed(1)}`);
  }
  const hist = ind.macdHist[i];
  if (hist != null && ((direction === "BUY" && hist > 0) || (direction === "SELL" && hist < 0))) {
    n += 1;
    bits.push(hist > 0 ? "MACD histogram positive" : "MACD histogram negative");
  }
  const vw = ind.vwap[i];
  if (vw != null && ((direction === "BUY" && close > vw) || (direction === "SELL" && close < vw))) {
    n += 1;
    bits.push(ind.vwapMode === "volume" ? "price vs VWAP agrees" : "price vs range-weighted VWAP agrees");
  }
  const pdi = ind.plusDI[i];
  const mdi = ind.minusDI[i];
  if (pdi != null && mdi != null && ((direction === "BUY" && pdi > mdi) || (direction === "SELL" && mdi > pdi))) {
    n += 1;
    bits.push(direction === "BUY" ? "+DI above −DI" : "−DI above +DI");
  }
  return { points: Math.min(10, n * 2), note: bits.length ? bits.join("; ") : "Indicators do not confirm this direction." };
}

function momentumPoints(regime: string, adx: number | null, direction: Direction, pdi: number | null, mdi: number | null): { points: number; note: string; block: boolean } {
  if (regime === "extreme") return { points: 0, note: "Extreme volatility — confirmation blocked.", block: true };
  let pts = regime === "normal" ? 6 : regime === "high" ? 4 : 3;
  const note = [`Volatility ${regime}`];
  if (adx != null) note.push(`ADX ${adx.toFixed(1)}`);
  const aligned = pdi != null && mdi != null && ((direction === "BUY" && pdi > mdi) || (direction === "SELL" && mdi > pdi));
  if (adx != null && adx >= 20 && aligned) {
    pts += 4;
    note.push("ADX supports the direction");
  } else if (adx == null || adx < 18) {
    note.push("trend strength is soft");
  }
  return { points: Math.min(10, pts), note: note.join("; "), block: false };
}

type BuildArgs = {
  model: SeriesModel;
  i: number;
  style: TradeStyle;
  htf: HtfRead;
  spread: number;
  slippage: number;
  minRr: number;
  trigger: boolean;
  triggerNote: string;
  m15: string;
  m5: string;
  m1: string;
  entryPoints: number;
  referenceLevels?: { price: number; side: "buy" | "sell" }[];
};

type Draft = {
  setupId: SetupId;
  direction: Direction;
  style: TradeStyle;
  rawEntry: number;
  entryZone: [number, number];
  stop: number;
  anchorTime: number;
  structure: string;
  liquidity: string;
  smc: string;
  invalidation: string;
  structurePoints: number;
  liquidityPoints: number;
  smcPoints: number;
  gates: string[];
};

function finalize(args: BuildArgs, partial: Draft): Candidate | null {
  const { model, i, htf, spread, slippage, minRr } = args;
  const c = model.candles[i]!;
  const half = spread / 2 + slippage;
  const entry = partial.direction === "BUY" ? partial.rawEntry + half : partial.rawEntry - half;
  const risk = Math.abs(entry - partial.stop);
  if (!(risk > 0)) return null;
  if (partial.direction === "BUY" && !(partial.stop < entry)) return null;
  if (partial.direction === "SELL" && !(partial.stop > entry)) return null;
  const magnets = [
    ...visibleSwings(model.swings, i)
      .slice(-8)
      .map((s) => s.price),
    sessionExtreme(model.candles, i, "high"),
    sessionExtreme(model.candles, i, "low"),
    ...(args.referenceLevels ?? []).map((l) => l.price),
  ].filter((n): n is number => n != null && Number.isFinite(n));
  const tg = targets(partial.direction, entry, partial.stop, minRr, magnets);
  if (!tg) {
    partial.gates.push("Reward to risk is below the minimum after spread and slippage.");
    return null;
  }
  const indN = indicatorNotes(model.ind, i, partial.direction, c.close);
  const { regime } = volatilityRegime(model.ind.atr, i);
  const mom = momentumPoints(regime, model.ind.adx[i] ?? null, partial.direction, model.ind.plusDI[i] ?? null, model.ind.minusDI[i] ?? null);
  if (mom.block) partial.gates.push(mom.note);
  const rrPts = tg.rr >= 2 ? 5 : tg.rr >= 1.5 ? 3 : 1;
  const cond = describeCondition(model.candles, model.ind, model.swings, model.events, i);
  const notes = {
    htf: htf.note,
    structure: partial.structure,
    liquidity: partial.liquidity,
    smc: partial.smc,
    indicators: indN.note,
    momentum: mom.note,
    entry: args.triggerNote,
    rr: `Planned ${tg.rr.toFixed(2)}R to target 2 after estimated spread and slippage. Not a win probability.`,
  };
  const breakdown: ScoreBreakdown = {
    htf: htf.points,
    structure: partial.structurePoints,
    liquidity: partial.liquidityPoints,
    smc: partial.smcPoints,
    indicators: indN.points,
    momentum: mom.block ? 0 : mom.points,
    entry: args.entryPoints,
    rr: rrPts,
    total: 0,
    notes,
  };
  breakdown.total =
    breakdown.htf +
    breakdown.structure +
    breakdown.liquidity +
    breakdown.smc +
    breakdown.indicators +
    breakdown.momentum +
    breakdown.entry +
    breakdown.rr;
  const zone = roundZone(partial.entryZone[0], partial.entryZone[1]);
  const inside = c.close >= zone[0] && c.close <= zone[1];
  const atr = model.ind.atr[i] ?? risk;
  const extended =
    partial.direction === "BUY" ? c.close > zone[1] + atr * 0.8 : c.close < zone[0] - atr * 0.8;
  if (extended) partial.gates.push("Price has already left the entry zone by more than 0.8 ATR.");
  if (args.style === "intraday") {
    const closedWith = partial.direction === "BUY" ? c.close > c.open : c.close < c.open;
    if (!closedWith) partial.gates.push("Setup candle closed against the trade. Intraday confirmation needs the close in the signal direction.");
  }
  return {
    setupId: partial.setupId,
    direction: partial.direction,
    style: args.style,
    entry,
    entryZone: zone,
    stop: partial.stop,
    tp1: tg.tp1,
    tp2: tg.tp2,
    tp3: tg.tp3,
    rr: tg.rr,
    anchorTime: partial.anchorTime,
    breakdown,
    structure: partial.structure,
    liquidity: partial.liquidity,
    smc: partial.smc,
    indicators: indN.note,
    condition: `${cond.name}. ${cond.note}`,
    invalidation: partial.invalidation,
    htf: htf.note,
    m15: args.m15,
    m5: args.m5,
    m1: args.m1,
    entryAssumed: inside || !extended,
    atr,
    gates: partial.gates,
  };
}

function recentEvents(model: SeriesModel, i: number, lookback: number): StructureEvent[] {
  return model.events.filter((e) => e.index <= i && i - e.index <= lookback);
}

function recentSweeps(model: SeriesModel, i: number, lookback: number): Sweep[] {
  return model.sweeps.filter((s) => s.index <= i && i - s.index <= lookback);
}

function aliveZones(model: SeriesModel, i: number, kind?: Zone["kind"]): Zone[] {
  return model.zones.filter((z) => zoneAlive(z, i) && (kind == null || z.kind === kind));
}

export function findCandidates(args: BuildArgs): Candidate[] {
  const { model, i, htf, style } = args;
  if (i < 30) return [];
  const lookback = style === "scalping" ? 10 : 12;
  const c = model.candles[i]!;
  const atr = model.ind.atr[i];
  if (atr == null || !(atr > 0)) return [];
  const buffer = Math.max(atr * 0.15, args.spread);
  const events = recentEvents(model, i, lookback);
  const swingSweeps = recentSweeps(model, i, lookback);
  const refSweeps: Sweep[] = [];
  const refs = [...(args.referenceLevels ?? [])];
  const sessHigh = sessionExtreme(model.candles, i, "high");
  const sessLow = sessionExtreme(model.candles, i, "low");
  if (sessHigh != null) refs.push({ price: sessHigh, side: "buy" });
  if (sessLow != null) refs.push({ price: sessLow, side: "sell" });
  const minPen = atr * 0.05;
  for (const level of refs) {
    if (level.side === "buy" && c.high > level.price + minPen && c.close < level.price) {
      refSweeps.push({ index: i, time: c.time, side: "buy", level: level.price, wick: c.high, direction: "SELL" });
    }
    if (level.side === "sell" && c.low < level.price - minPen && c.close > level.price) {
      refSweeps.push({ index: i, time: c.time, side: "sell", level: level.price, wick: c.low, direction: "BUY" });
    }
  }
  const sweeps = [...swingSweeps, ...refSweeps];
  const out: Candidate[] = [];
  const bias = structureBiasAt(model.swings, i);
  const pattern = (dir: Direction) => candlePattern(model.candles, i, dir);

  const push = (cand: Candidate | null) => {
    if (cand) out.push(cand);
  };

  for (const direction of ["BUY", "SELL"] as Direction[]) {
    const bull = direction === "BUY";
    const opposeStrong = (bull && htf.dir === "bear" && htf.strong) || (!bull && htf.dir === "bull" && htf.strong);
    const oppose = (bull && htf.dir === "bear") || (!bull && htf.dir === "bull");

    const sweep = [...sweeps].reverse().find((s) => s.direction === direction);
    const dirName = bull ? "bull" : "bear";
    const choch = [...events].reverse().find((e) => (e.type === "CHOCH" || e.type === "MSS") && e.direction === dirName);
    const bos = [...events].reverse().find((e) => e.type === "BOS" && e.direction === dirName);
    const pat = pattern(direction);

    if (sweep && (choch || pat === "pin" || pat === "rejection" || pat === "engulfing")) {
      if (!(opposeStrong && !choch)) {
        const wick = sweep.wick;
        const stop = bull ? Math.min(wick, c.low) - buffer : Math.max(wick, c.high) + buffer;
        const zoneLow = Math.min(sweep.level, c.low);
        const zoneHigh = Math.max(sweep.level, c.high);
        push(
          finalize(args, {
            setupId: "liquidity-sweep",
            direction,
            style,
            rawEntry: c.close,
            entryZone: [Math.min(zoneLow, c.close), Math.max(zoneHigh, c.close)],
            stop,
            anchorTime: sweep.time,
            structurePoints: choch ? 20 : 12,
            liquidityPoints: 15,
            smcPoints: choch ? 10 : 6,
            structure: choch
              ? `${choch.type} ${choch.direction} through ${choch.level.toPrecision(6)} after the sweep.`
              : `${bias} structure. Sweep reaction is the shift evidence on this bar.` ,
            liquidity: `${sweep.side === "sell" ? "Sell-side" : "Buy-side"} liquidity swept at ${sweep.level.toPrecision(6)} and the bar closed back inside.`,
            smc: choch ? "Sweep is paired with a character change." : "No fresh order-block requirement on this sweep model.",
            invalidation: `Idea fails on a close beyond ${stop.toPrecision(6)} (sweep extreme plus buffer).`,
            gates: args.trigger ? [] : ["Entry trigger candle is not confirmed on the entry timeframe."],
          }),
        );
      }
    }

    if (choch && (pat || args.trigger)) {
      const ob = aliveZones(model, i, "ob").find(
        (z) => z.direction === (bull ? "bull" : "bear") && overlaps(c.low, c.high, z),
      );
      const levelTouch = Math.abs(c.low - choch.level) <= atr * 0.35 || Math.abs(c.high - choch.level) <= atr * 0.35 || (c.low <= choch.level && c.high >= choch.level);
      if (ob || levelTouch) {
        const stop = ob
          ? bull
            ? ob.bottom - buffer
            : ob.top + buffer
          : bull
            ? Math.min(c.low, choch.level) - buffer
            : Math.max(c.high, choch.level) + buffer;
        const zone = ob ? [ob.bottom, ob.top] : roundZone(choch.level - atr * 0.15, choch.level + atr * 0.15);
        const gates: string[] = [];
        if (!args.trigger) gates.push("CHOCH reversal still needs an entry-timeframe trigger candle.");
        if (opposeStrong && args.style === "scalping" && choch.type !== "MSS" && !events.some((e) => e.type === "MSS")) {
          gates.push("Countertrend reversal needs an MSS displacement, not only a CHOCH.");
        }
        push(
          finalize(args, {
            setupId: "choch-reversal",
            direction,
            style,
            rawEntry: c.close,
            entryZone: zone as [number, number],
            stop,
            anchorTime: choch.time,
            structurePoints: choch.type === "MSS" ? 20 : 16,
            liquidityPoints: sweep ? 15 : 6,
            smcPoints: ob ? 15 : 8,
            structure: `${choch.type} ${choch.direction} at ${choch.level.toPrecision(6)}.`,
            liquidity: sweep ? `Sweep at ${sweep.level.toPrecision(6)} supports the reversal.` : "No sweep in the lookback. Liquidity points stay partial.",
            smc: ob ? `${ob.label} is being retested.` : "Retest is of the broken structure level, not a fresh order block.",
            invalidation: `Close beyond ${stop.toPrecision(6)} invalidates the reversal.`,
            gates,
          }),
        );
      }
    }

    if (bos && !opposeStrong && (bias === (bull ? "bull" : "bear") || bias === "range")) {
      const zone = aliveZones(model, i).find(
        (z) => z.direction === (bull ? "bull" : "bear") && overlaps(c.low, c.high, z),
      );
      const e20 = model.ind.ema20[i];
      const emaTouch = e20 != null && c.low <= e20 && c.close >= e20 && bull ? true : e20 != null && c.high >= e20 && c.close <= e20 && !bull;
      if (zone || emaTouch) {
        const swingStop = bull
          ? Math.min(...model.candles.slice(Math.max(0, i - 5), i + 1).map((b) => b.low)) - buffer
          : Math.max(...model.candles.slice(Math.max(0, i - 5), i + 1).map((b) => b.high)) + buffer;
        const gates = args.trigger ? [] : ["BOS continuation needs the entry trigger candle."];
        if (oppose) gates.push("Higher-timeframe bias is not aligned. Continuation is held back.");
        push(
          finalize(args, {
            setupId: "bos-continuation",
            direction,
            style,
            rawEntry: c.close,
            entryZone: zone ? [zone.bottom, zone.top] : roundZone((e20 ?? c.close) - atr * 0.1, (e20 ?? c.close) + atr * 0.1),
            stop: swingStop,
            anchorTime: bos.time,
            structurePoints: 20,
            liquidityPoints: sweep ? 12 : 6,
            smcPoints: zone ? 15 : 7,
            structure: `BOS ${bos.direction} through ${bos.level.toPrecision(6)}. Local structure is ${bias}.`,
            liquidity: sweep ? `Recent sweep at ${sweep.level.toPrecision(6)}.` : "No sweep. External liquidity is only a target, not confirmation.",
            smc: zone ? `${zone.label} holds the pullback.` : "Pullback is to EMA 20, not an order block or fair value gap.",
            invalidation: `Close beyond the pullback extreme ${swingStop.toPrecision(6)} kills the continuation.`,
            gates,
          }),
        );
      }
    }

    for (const kind of ["ob", "fvg"] as const) {
      const zone = aliveZones(model, i, kind).find(
        (z) => z.direction === (bull ? "bull" : "bear") && overlaps(c.low, c.high, z) && i - z.createdIndex <= 40,
      );
      if (!zone || opposeStrong) continue;
      if (!args.trigger && !pat) continue;
      const stop = bull ? zone.bottom - buffer : zone.top + buffer;
      const gates: string[] = [];
      if (!args.trigger) gates.push("Zone touch has no entry-timeframe trigger yet.");
      if (oppose) gates.push("Direction is counter to the higher-timeframe bias.");
      push(
        finalize(args, {
          setupId: kind === "ob" ? "order-block" : "fvg-retest",
          direction,
          style,
          rawEntry: c.close,
          entryZone: [zone.bottom, zone.top],
          stop,
          anchorTime: zone.createdTime,
          structurePoints: bias === (bull ? "bull" : "bear") ? 14 : 8,
          liquidityPoints: sweep ? 12 : 5,
          smcPoints: 15,
          structure: `Structure bias ${bias}. Zone formed at bar ${zone.createdIndex}.`,
          liquidity: sweep ? `Sweep ${sweep.level.toPrecision(6)} is in the lookback.` : "No liquidity sweep in the lookback.",
          smc: `${zone.label} from ${zone.bottom.toPrecision(6)} to ${zone.top.toPrecision(6)} is unmitigated and in contact with price.`,
          invalidation: `A close through ${stop.toPrecision(6)} mitigates the zone.`,
          gates,
        }),
      );
    }

    if (bos && pat && !opposeStrong) {
      const broke = bos.level;
      const retest =
        bull
          ? c.low <= broke + atr * 0.15 && c.close > broke
          : c.high >= broke - atr * 0.15 && c.close < broke;
      if (retest && i > bos.index) {
        const stop = bull ? c.low - buffer : c.high + buffer;
        push(
          finalize(args, {
            setupId: "breakout-retest",
            direction,
            style,
            rawEntry: c.close,
            entryZone: roundZone(broke, bull ? broke + atr * 0.2 : broke - atr * 0.2),
            stop,
            anchorTime: bos.time,
            structurePoints: 18,
            liquidityPoints: 8,
            smcPoints: 8,
            structure: `Break of ${broke.toPrecision(6)} is being retested and held.`,
            liquidity: "The broken swing is the liquidity reference.",
            smc: "Retest of the break level. Not an order-block model.",
            invalidation: `Close back through ${stop.toPrecision(6)} is a failed breakout.`,
            gates: args.trigger ? [] : ["Retest needs the entry trigger candle."],
          }),
        );
      }
    }

    const e9 = model.ind.ema9[i];
    const e20 = model.ind.ema20[i];
    const e50 = model.ind.ema50[i];
    const adx = model.ind.adx[i];
    const pdi = model.ind.plusDI[i];
    const mdi = model.ind.minusDI[i];
    const stack = bull ? e9 != null && e20 != null && e50 != null && e9 > e20 && e20 > e50 : e9 != null && e20 != null && e50 != null && e9 < e20 && e20 < e50;
    const diOk = pdi != null && mdi != null && (bull ? pdi > mdi : mdi > pdi);
    if (stack && e20 != null && adx != null && adx >= 20 && diOk && !opposeStrong && args.trigger) {
      const touched = bull ? c.low <= e20 && c.close > e20 : c.high >= e20 && c.close < e20;
      if (touched) {
        const stop = bull
          ? Math.min(...model.candles.slice(Math.max(0, i - 3), i + 1).map((b) => b.low)) - buffer
          : Math.max(...model.candles.slice(Math.max(0, i - 3), i + 1).map((b) => b.high)) + buffer;
        push(
          finalize(args, {
            setupId: "trend-pullback",
            direction,
            style,
            rawEntry: c.close,
            entryZone: roundZone(e20, e50 ?? e20),
            stop,
            anchorTime: c.time,
            structurePoints: bias === (bull ? "bull" : "bear") ? 14 : 8,
            liquidityPoints: 4,
            smcPoints: 4,
            structure: `EMA stack aligns. Swing bias is ${bias}.`,
            liquidity: "This model does not require a sweep. Liquidity score stays low on purpose.",
            smc: "No order block or fair value gap is required for an EMA pullback.",
            invalidation: `Close beyond the pullback extreme ${stop.toPrecision(6)}.`,
            gates: oppose ? ["Higher timeframe is not aligned with the EMA stack."] : [],
          }),
        );
      }
    }

    const vw = model.ind.vwap[i];
    const prev = model.candles[i - 1];
    const prevV = model.ind.vwap[i - 1];
    if (vw != null && prev && prevV != null && args.trigger && !opposeStrong) {
      const reclaim = bull ? prev.close < prevV && c.close > vw : prev.close > prevV && c.close < vw;
      if (reclaim) {
        const stop = bull ? c.low - buffer : c.high + buffer;
        push(
          finalize(args, {
            setupId: "vwap-reclaim",
            direction,
            style,
            rawEntry: c.close,
            entryZone: roundZone(vw - atr * 0.1, vw + atr * 0.1),
            stop,
            anchorTime: c.time,
            structurePoints: bias === (bull ? "bull" : "bear") ? 12 : 6,
            liquidityPoints: 4,
            smcPoints: 4,
            structure: `Structure bias ${bias}.`,
            liquidity: "VWAP model does not use a sweep.",
            smc: model.ind.vwapMode === "volume" ? "Session VWAP reclaim/rejection (UTC day reset)." : "Range-weighted VWAP — this symbol has no exchange volume, so this is not true VWAP.",
            invalidation: `Close back through ${stop.toPrecision(6)} undoes the reclaim.`,
            gates: model.ind.vwapMode === "range" ? ["VWAP is range-weighted because volume is zero. Treat it as secondary."] : [],
          }),
        );
      }
    }

    const e200 = model.ind.ema200[i];
    const e9prev = model.ind.ema9[i - 3];
    if (stack && adx != null && adx >= 25 && e9 != null && e9prev != null && args.trigger && !oppose && (bull ? e9 > e9prev : e9 < e9prev)) {
      const with200 = e200 == null || (bull ? c.close > e200 : c.close < e200);
      const shallow = bull ? c.low <= e9 && c.close > e9 : c.high >= e9 && c.close < e9;
      if (with200 && shallow && (htf.dir === (bull ? "bull" : "bear") || htf.dir === "neutral")) {
        const stop = bull ? c.low - buffer : c.high + buffer;
        push(
          finalize(args, {
            setupId: "ema-continuation",
            direction,
            style,
            rawEntry: c.close,
            entryZone: roundZone(e9, e20 ?? e9),
            stop,
            anchorTime: c.time,
            structurePoints: 12,
            liquidityPoints: 4,
            smcPoints: 4,
            structure: `EMA slope and stack agree. ADX ${adx.toFixed(1)}.`,
            liquidity: "No sweep required.",
            smc: "EMA continuation does not claim an order block.",
            invalidation: `Close through ${stop.toPrecision(6)} breaks the shallow pullback.`,
            gates: [],
          }),
        );
      }
    }

    if (pat && !opposeStrong) {
      const lows = model.swings.filter((s) => s.kind === "low" && s.confirmedAt <= i).slice(-2);
      const highs = model.swings.filter((s) => s.kind === "high" && s.confirmedAt <= i).slice(-2);
      let divergence = false;
      let divNote = "";
      if (bull && lows.length === 2) {
        const r1 = model.ind.rsi[lows[0]!.index];
        const r2 = model.ind.rsi[lows[1]!.index];
        if (r1 != null && r2 != null && lows[1]!.price < lows[0]!.price && r2 > r1 && r2 < 45) {
          divergence = true;
          divNote = `Price lower low ${lows[1]!.price.toPrecision(6)} vs ${lows[0]!.price.toPrecision(6)} while RSI rose from ${r1.toFixed(1)} to ${r2.toFixed(1)}.`;
        }
      }
      if (!bull && highs.length === 2) {
        const r1 = model.ind.rsi[highs[0]!.index];
        const r2 = model.ind.rsi[highs[1]!.index];
        if (r1 != null && r2 != null && highs[1]!.price > highs[0]!.price && r2 < r1 && r2 > 55) {
          divergence = true;
          divNote = `Price higher high while RSI fell from ${r1.toFixed(1)} to ${r2.toFixed(1)}.`;
        }
      }
      const bbLo = model.ind.bbLo[i];
      const bbUp = model.ind.bbUp[i];
      const atBand = bull ? bbLo != null && c.low <= bbLo : bbUp != null && c.high >= bbUp;
      if (divergence && (atBand || sweep)) {
        const stop = bull
          ? Math.min(c.low, lows.at(-1)?.price ?? c.low) - buffer
          : Math.max(c.high, highs.at(-1)?.price ?? c.high) + buffer;
        const gates = args.trigger ? [] : ["Momentum reversal needs the trigger candle."];
        push(
          finalize(args, {
            setupId: "momentum-reversal",
            direction,
            style,
            rawEntry: c.close,
            entryZone: roundZone(c.low, c.high),
            stop,
            anchorTime: c.time,
            structurePoints: 8,
            liquidityPoints: sweep ? 12 : atBand ? 6 : 4,
            smcPoints: 4,
            structure: divNote,
            liquidity: sweep ? `Sweep coincides with the divergence.` : atBand ? "Price is at the Bollinger band." : "No extra liquidity event.",
            smc: "Divergence model does not require an order block.",
            invalidation: `Close beyond ${stop.toPrecision(6)} negates the divergence swing.`,
            gates,
          }),
        );
      }
    }
  }

  const best = new Map<string, Candidate>();
  for (const cand of out) {
    const key = `${cand.setupId}:${cand.direction}`;
    const prev = best.get(key);
    if (!prev || cand.breakdown.total > prev.breakdown.total) best.set(key, cand);
  }
  return [...best.values()].sort((a, b) => b.breakdown.total - a.breakdown.total);
}

export type TfMap = Partial<Record<Timeframe, Candle[]>>;

export type Quality = {
  connected: boolean;
  marketOpen: boolean;
  marketReason: string;
  stale: boolean;
  staleReason: string | null;
  gaps: number;
  asOf: number | null;
  allowConfirm: boolean;
  sourceLabel: string;
};

function dropForming(candles: Candle[], tf: Timeframe, nowSec: number): Candle[] {
  if (!candles.length) return [];
  const last = candles[candles.length - 1]!;
  if (last.time + TF_SEC[tf] > nowSec + 5) return candles.slice(0, -1);
  return candles.slice();
}

function countGaps(candles: Candle[], tfSec: number): number {
  let gaps = 0;
  for (let i = 1; i < candles.length; i++) {
    const d = candles[i]!.time - candles[i - 1]!.time;
    if (d > tfSec * 3 && d < 36 * 3600) gaps += 1;
  }
  return gaps;
}

export function dataQuality(input: {
  connected: boolean;
  candles: Candle[];
  tf: Timeframe;
  nowSec: number;
  marketOpen: boolean;
  marketReason: string;
  sourceLabel: string;
}): Quality {
  const last = input.candles[input.candles.length - 1];
  const asOf = last?.time ?? null;
  const age = asOf == null ? Infinity : input.nowSec - (asOf + TF_SEC[input.tf]);
  const limit = input.tf === "M1" ? 180 : input.tf === "M5" ? 900 : input.tf === "M15" ? 1800 : 7200;
  const stale = input.marketOpen && age > limit;
  const gaps = countGaps(input.candles, TF_SEC[input.tf]);
  const allowConfirm = input.connected && input.marketOpen && !stale && input.candles.length >= 60;
  return {
    connected: input.connected,
    marketOpen: input.marketOpen,
    marketReason: input.marketReason,
    stale,
    staleReason: stale ? `Last ${input.tf} candle is older than the freshness limit while the market is open.` : null,
    gaps,
    asOf,
    allowConfirm,
    sourceLabel: input.sourceLabel,
  };
}

function refsFromModel(model: SeriesModel): { price: number; side: "buy" | "sell" }[] {
  const out: { price: number; side: "buy" | "sell" }[] = [];
  if (model.levels.pdh != null) out.push({ price: model.levels.pdh, side: "buy" });
  if (model.levels.pdl != null) out.push({ price: model.levels.pdl, side: "sell" });
  if (model.levels.pwh != null) out.push({ price: model.levels.pwh, side: "buy" });
  if (model.levels.pwl != null) out.push({ price: model.levels.pwl, side: "sell" });
  for (const price of model.levels.eqHighs) out.push({ price, side: "buy" });
  for (const price of model.levels.eqLows) out.push({ price, side: "sell" });
  return out;
}

function biasFromModel(model: SeriesModel | null, name: string): { dir: "bull" | "bear" | "range"; strong: boolean; name: string } {
  if (!model || model.candles.length < 40) return { dir: "range", strong: false, name };
  const i = model.candles.length - 1;
  const dir = structureBiasAt(model.swings, i);
  const adx = model.ind.adx[i];
  return { dir, strong: adx != null && adx >= 25 && dir !== "range", name };
}

function triggerOn(candles: Candle[] | undefined, direction: Direction): { ok: boolean; note: string } {
  if (!candles || candles.length < 20) return { ok: false, note: "Entry timeframe is not loaded." };
  const i = candles.length - 1;
  const e9 = ema(
    candles.map((c) => c.close),
    9,
  )[i];
  const ok = isTriggerCandle(candles, i, direction, e9 ?? null);
  const c = candles[i]!;
  return {
    ok,
    note: ok
      ? `Trigger candle closed ${direction === "BUY" ? "bullish" : "bearish"} at ${c.close.toPrecision(6)}.`
      : `Latest closed bar is not a ${direction === "BUY" ? "bullish" : "bearish"} trigger. Body must be at least 45% of the range and close on the EMA 9 side.`,
  };
}

export function evaluateStyle(input: {
  style: TradeStyle;
  candles: TfMap;
  daily: Candle[];
  spread: number;
  slippage: number;
  minRr: number;
  nowSec: number;
}): { candidates: Candidate[]; model: SeriesModel | null; notes: { m15: string; m5: string; m1: string; htf: HtfRead } } {
  const m15 = dropForming(input.candles.M15 ?? [], "M15", input.nowSec);
  const m5 = dropForming(input.candles.M5 ?? [], "M5", input.nowSec);
  const m1 = dropForming(input.candles.M1 ?? [], "M1", input.nowSec);
  const h1 = dropForming(input.candles.H1 ?? [], "H1", input.nowSec);
  const h4raw = input.candles.H4 ?? [];
  const h4 = dropForming(h4raw, "H4", input.nowSec);
  const setupTf: Timeframe = input.style === "scalping" ? "M5" : "M15";
  const setup = setupTf === "M5" ? m5 : m15;
  if (setup.length < 80) {
    const empty: HtfRead = { dir: "neutral", strong: false, points: 0, note: "Not enough closed candles on the setup timeframe." };
    return {
      candidates: [],
      model: null,
      notes: { m15: m15.length ? `${m15.length} closed M15 bars.` : "M15 unavailable.", m5: "Setup data short.", m1: "—", htf: empty },
    };
  }
  const model = buildModel(setup, input.daily);
  const i = model.candles.length - 1;
  const asOfClose = model.candles[i]!.time + TF_SEC[setupTf];
  const h1i = lastClosedIndex(h1, TF_SEC.H1, asOfClose);
  const h4i = lastClosedIndex(h4, TF_SEC.H4, asOfClose);
  const m15i = lastClosedIndex(m15, TF_SEC.M15, asOfClose);
  const h1m = h1.length > 80 ? buildModel(h1.slice(0, Math.max(h1i + 1, 0)), input.daily) : null;
  const h4m = h4.length > 40 ? buildModel(h4.slice(0, Math.max(h4i + 1, 0)), input.daily) : null;
  const m15m = m15.length > 80 ? buildModel(m15.slice(0, Math.max(m15i + 1, 0)), input.daily) : null;
  const htf =
    input.style === "scalping"
      ? readHtf("scalping", biasFromModel(m15m, "M15"), biasFromModel(h1m, "H1"))
      : readHtf("intraday", biasFromModel(h1m, "H1"), biasFromModel(h4m, "H4"));

  const m15Note = m15m
    ? describeCondition(m15m.candles, m15m.ind, m15m.swings, m15m.events, m15m.candles.length - 1).name
    : "M15 context unavailable.";
  const referenceLevels = refsFromModel(model);
  const trigByDir = {
    BUY: triggerOn(input.style === "scalping" ? m1 : m5, "BUY"),
    SELL: triggerOn(input.style === "scalping" ? m1 : m5, "SELL"),
  } as const;
  const m1ByDir = {
    BUY: input.style === "intraday" ? triggerOn(m1, "BUY") : { ok: false, note: "" },
    SELL: input.style === "intraday" ? triggerOn(m1, "SELL") : { ok: false, note: "" },
  } as const;

  const refined: Candidate[] = [];
  for (const direction of ["BUY", "SELL"] as const) {
    const trig = trigByDir[direction];
    const optional = m1ByDir[direction];
    const entryPoints = trig.ok ? (input.style === "intraday" && optional.ok ? 10 : input.style === "scalping" ? 10 : 8) : 4;
    const m1note =
      input.style === "scalping"
        ? trig.note
        : optional.ok
          ? optional.note
          : m1.length
            ? "M1 loaded. No additional trigger beyond M5."
            : "M1 not loaded. Intraday confirmation uses M5.";
    const found = findCandidates({
      model,
      i,
      style: input.style,
      htf,
      spread: input.spread,
      slippage: input.slippage,
      minRr: input.minRr,
      trigger: trig.ok,
      triggerNote: trig.note,
      m15: m15Note,
      m5: input.style === "scalping" ? "M5 is the setup timeframe." : trig.note,
      m1: m1note,
      entryPoints,
      referenceLevels,
    });
    for (const cand of found) if (cand.direction === direction) refined.push(cand);
  }
  refined.sort((a, b) => b.breakdown.total - a.breakdown.total);
  return {
    candidates: refined,
    model,
    notes: { m15: m15Note, m5: refined[0]?.m5 ?? `${m5.length} M5 bars.`, m1: refined[0]?.m1 ?? `${m1.length} M1 bars.`, htf },
  };
}

export type InstrumentAnalysis = {
  instrumentId: InstrumentId;
  quality: Quality;
  condition: string;
  htf: string;
  price: number | null;
  changeNote: string;
  candidates: Candidate[];
  confirmed: Candidate | null;
  developing: Candidate[];
  blocked: string[];
  modelTf: Timeframe;
  overlays: SeriesModel | null;
};

export function toSignal(id: InstrumentId, cand: Candidate, status: SignalStatus, nowMs: number): Signal {
  const expiry = cand.style === "scalping" ? 30 * 60 * 1000 : 6 * 60 * 60 * 1000;
  const grade = gradeFor(cand.breakdown.total);
  return {
    id: `${id}|${cand.setupId}|${cand.direction}|${cand.anchorTime}`,
    instrumentId: id,
    direction: cand.direction,
    style: cand.style,
    setupId: cand.setupId,
    setupName: SETUP_NAMES[cand.setupId],
    status,
    entry: cand.entry,
    entryZone: cand.entryZone,
    stop: cand.stop,
    tp1: cand.tp1,
    tp2: cand.tp2,
    tp3: cand.tp3,
    rr: cand.rr,
    score: cand.breakdown.total,
    grade,
    breakdown: cand.breakdown,
    htf: cand.htf,
    m15: cand.m15,
    m5: cand.m5,
    m1: cand.m1,
    structure: cand.structure,
    liquidity: cand.liquidity,
    indicators: cand.indicators,
    condition: cand.condition,
    explanation: [],
    invalidation: cand.invalidation,
    createdAt: nowMs,
    expiresAt: cand.anchorTime * 1000 + expiry,
    anchorTime: cand.anchorTime,
    entryAssumed: cand.entryAssumed && (status === "CONFIRMED" || status === "ENTRY ZONE REACHED"),
    actionable: status === "CONFIRMED" || status === "ENTRY ZONE REACHED",
    atr: cand.atr,
  };
}

export function advanceSignal(sig: Signal, candles: Candle[], nowMs: number): Signal {
  const terminal: SignalStatus[] = [
    "INVALIDATED",
    "EXPIRED",
    "TARGET 1 HIT",
    "TARGET 2 HIT",
    "TARGET 3 HIT",
    "STOP LOSS HIT",
  ];
  if (terminal.includes(sig.status) && sig.status !== "TARGET 1 HIT" && sig.status !== "TARGET 2 HIT") return sig;
  const after = candles.filter((c) => c.time * 1000 >= sig.createdAt - 1000);
  let status = sig.status;
  let assumed = sig.entryAssumed;
  let tpLevel = status === "TARGET 3 HIT" ? 3 : status === "TARGET 2 HIT" ? 2 : status === "TARGET 1 HIT" ? 1 : 0;
  for (const c of after) {
    if (!assumed) {
      const inZone = c.low <= sig.entryZone[1] && c.high >= sig.entryZone[0];
      const hitInvalid = sig.direction === "BUY" ? c.low <= sig.stop : c.high >= sig.stop;
      const ranAway = sig.direction === "BUY" ? c.close > sig.entry + sig.atr : c.close < sig.entry - sig.atr;
      if (hitInvalid) {
        status = "INVALIDATED";
        break;
      }
      if (inZone) {
        assumed = true;
        status = "ENTRY ZONE REACHED";
      } else if (ranAway) {
        status = "EXPIRED";
        break;
      }
      continue;
    }
    const sl = sig.direction === "BUY" ? c.low <= sig.stop : c.high >= sig.stop;
    const t1 = sig.direction === "BUY" ? c.high >= sig.tp1 : c.low <= sig.tp1;
    const t2 = sig.direction === "BUY" ? c.high >= sig.tp2 : c.low <= sig.tp2;
    const t3 = sig.direction === "BUY" ? c.high >= sig.tp3 : c.low <= sig.tp3;
    if (sl) {
      status = "STOP LOSS HIT";
      break;
    }
    if (t3) tpLevel = 3;
    else if (t2) tpLevel = Math.max(tpLevel, 2);
    else if (t1) tpLevel = Math.max(tpLevel, 1);
  }
  if (status !== "STOP LOSS HIT" && status !== "INVALIDATED" && status !== "EXPIRED") {
    if (tpLevel === 3) status = "TARGET 3 HIT";
    else if (tpLevel === 2) status = "TARGET 2 HIT";
    else if (tpLevel === 1) status = "TARGET 1 HIT";
    else if (nowMs > sig.expiresAt && status !== "ENTRY ZONE REACHED") status = "EXPIRED";
    else if (nowMs > sig.expiresAt && tpLevel === 0) status = "EXPIRED";
  }
  const actionable = status === "CONFIRMED" || status === "ENTRY ZONE REACHED" || status === "WAITING FOR CONFIRMATION";
  return { ...sig, status, entryAssumed: assumed, actionable: actionable && nowMs <= sig.expiresAt };
}

export function analyzeInstrument(input: {
  instrumentId: InstrumentId;
  candles: TfMap;
  nowSec: number;
  marketOpen: boolean;
  marketReason: string;
  connected: boolean;
  sourceLabel: string;
  spread: number;
  slippage: number;
  minRr: number;
  minScore: number;
  mode: "scalping" | "intraday" | "hybrid";
  extraBlocks: string[];
  price: number | null;
}): InstrumentAnalysis {
  const daily = dropForming(input.candles.D1 ?? [], "D1", input.nowSec);
  const probe = dropForming(input.candles.M15 ?? input.candles.M5 ?? [], input.candles.M15 ? "M15" : "M5", input.nowSec);
  const quality = dataQuality({
    connected: input.connected,
    candles: probe,
    tf: input.candles.M15 ? "M15" : "M5",
    nowSec: input.nowSec,
    marketOpen: input.marketOpen,
    marketReason: input.marketReason,
    sourceLabel: input.sourceLabel,
  });
  const styles: TradeStyle[] = input.mode === "hybrid" ? ["intraday", "scalping"] : [input.mode];
  const all: Candidate[] = [];
  let overlays: SeriesModel | null = null;
  let htf = "Higher timeframe not available.";
  for (const style of styles) {
    const ev = evaluateStyle({
      style,
      candles: input.candles,
      daily,
      spread: input.spread,
      slippage: input.slippage,
      minRr: input.minRr,
      nowSec: input.nowSec,
    });
    if (!overlays && ev.model) overlays = ev.model;
    if (ev.notes.htf.note) htf = ev.notes.htf.note;
    all.push(...ev.candidates);
  }
  all.sort((a, b) => b.breakdown.total - a.breakdown.total);
  const blocked = [...input.extraBlocks];
  if (!quality.connected) blocked.push("Market data is disconnected. Live confirmation is off.");
  if (!quality.marketOpen) blocked.push(quality.marketReason);
  if (quality.stale && quality.staleReason) blocked.push(quality.staleReason);
  if (quality.gaps > 8) blocked.push(`${quality.gaps} missing-candle gaps in the loaded history. Structure may be incomplete.`);
  const hardBlock = blocked.length > 0 || !quality.allowConfirm;
  const passed = all.filter((c) => c.gates.length === 0 && c.breakdown.total >= input.minScore);
  const scalpPassed = passed.filter((c) => c.style === "scalping");
  const tradable = passed.filter((c) => c.style !== "scalping");
  const confirmed = !hardBlock ? (tradable[0] ?? null) : null;
  if (!hardBlock && scalpPassed.length > 0 && (input.mode === "scalping" || tradable.length === 0)) {
    blocked.push(
      "Scalp confirmation is off. A vendor-history test of this 30-minute model did not clear estimated spread, slippage, and same-bar stops. The idea can still show as Developing. Not a forecast.",
    );
  }
  const developing = all.filter((c) => c !== confirmed && c.breakdown.total >= 70).slice(0, 4);
  const condition = overlays
    ? describeCondition(overlays.candles, overlays.ind, overlays.swings, overlays.events, overlays.candles.length - 1).name
    : input.connected
      ? "Waiting for enough closed candles."
      : "No market condition — data disconnected.";
  return {
    instrumentId: input.instrumentId,
    quality,
    condition,
    htf,
    price: input.price,
    changeNote: "",
    candidates: all.slice(0, 6),
    confirmed,
    developing,
    blocked,
    modelTf: input.mode === "scalping" ? "M5" : "M15",
    overlays,
  };
}
