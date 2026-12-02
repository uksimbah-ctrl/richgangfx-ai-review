import { buildIndicators, median, volatilityRegime, type IndicatorPack, type VolRegime } from "./indicators.ts";
import type { Candle, Direction } from "./types.ts";

export type Swing = {
  index: number;
  time: number;
  price: number;
  kind: "high" | "low";
  confirmedAt: number;
};

export type StructureEvent = {
  type: "BOS" | "CHOCH" | "MSS";
  direction: "bull" | "bear";
  index: number;
  time: number;
  level: number;
};

export type Zone = {
  kind: "ob" | "fvg";
  direction: "bull" | "bear";
  top: number;
  bottom: number;
  createdIndex: number;
  createdTime: number;
  mitigatedIndex: number | null;
  label: string;
};

export type Sweep = {
  index: number;
  time: number;
  side: "buy" | "sell";
  level: number;
  wick: number;
  direction: Direction;
};

export type LevelSet = {
  pdh: number | null;
  pdl: number | null;
  pwh: number | null;
  pwl: number | null;
  eqHighs: number[];
  eqLows: number[];
};

export function findSwings(candles: Candle[], strength = 2): Swing[] {
  const out: Swing[] = [];
  for (let i = strength; i < candles.length - strength; i++) {
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= strength; k++) {
      if (candles[i]!.high < candles[i - k]!.high || candles[i]!.high <= candles[i + k]!.high) isHigh = false;
      if (candles[i]!.low > candles[i - k]!.low || candles[i]!.low >= candles[i + k]!.low) isLow = false;
    }
    if (isHigh) {
      out.push({
        index: i,
        time: candles[i]!.time,
        price: candles[i]!.high,
        kind: "high",
        confirmedAt: i + strength,
      });
    }
    if (isLow) {
      out.push({
        index: i,
        time: candles[i]!.time,
        price: candles[i]!.low,
        kind: "low",
        confirmedAt: i + strength,
      });
    }
  }
  return out.sort((a, b) => a.confirmedAt - b.confirmedAt || a.index - b.index);
}

export function visibleSwings(swings: Swing[], index: number): Swing[] {
  return swings.filter((s) => s.confirmedAt <= index);
}

export function detectStructure(candles: Candle[], atr: (number | null)[], strength = 2): {
  swings: Swing[];
  events: StructureEvent[];
} {
  const swings = findSwings(candles, strength);
  const events: StructureEvent[] = [];
  let trend: "bull" | "bear" | "range" = "range";
  let lastHigh: Swing | null = null;
  let prevHigh: Swing | null = null;
  let lastLow: Swing | null = null;
  let prevLow: Swing | null = null;
  let si = 0;

  for (let i = 0; i < candles.length; i++) {
    while (si < swings.length && swings[si]!.confirmedAt <= i) {
      const s = swings[si]!;
      si += 1;
      if (s.kind === "high") {
        prevHigh = lastHigh;
        lastHigh = s;
      } else {
        prevLow = lastLow;
        lastLow = s;
      }
      if (lastHigh && prevHigh && lastLow && prevLow) {
        const hh = lastHigh.price > prevHigh.price;
        const hl = lastLow.price > prevLow.price;
        const lh = lastHigh.price < prevHigh.price;
        const ll = lastLow.price < prevLow.price;
        if (hh && hl) trend = "bull";
        else if (lh && ll) trend = "bear";
        else trend = "range";
      }
    }
    if (i === 0) continue;
    const c = candles[i]!;
    const prev = candles[i - 1]!;
    const a = atr[i] ?? atr[i - 1] ?? Math.max(c.high - c.low, 1e-9);
    if (lastHigh && lastHigh.index < i && prev.close <= lastHigh.price && c.close > lastHigh.price) {
      const against = trend === "bear";
      const type: StructureEvent["type"] = !against && trend === "bull" ? "BOS" : "CHOCH";
      events.push({ type, direction: "bull", index: i, time: c.time, level: lastHigh.price });
      const body = Math.abs(c.close - c.open);
      if (type === "CHOCH" && body >= a * 0.8) {
        events.push({ type: "MSS", direction: "bull", index: i, time: c.time, level: lastHigh.price });
      }
      if (against) trend = "bull";
    }
    if (lastLow && lastLow.index < i && prev.close >= lastLow.price && c.close < lastLow.price) {
      const against = trend === "bull";
      const type: StructureEvent["type"] = !against && trend === "bear" ? "BOS" : "CHOCH";
      events.push({ type, direction: "bear", index: i, time: c.time, level: lastLow.price });
      const body = Math.abs(c.close - c.open);
      if (type === "CHOCH" && body >= a * 0.8) {
        events.push({ type: "MSS", direction: "bear", index: i, time: c.time, level: lastLow.price });
      }
      if (against) trend = "bear";
    }
  }
  return { swings, events };
}

export function structureBiasAt(swings: Swing[], index: number): "bull" | "bear" | "range" {
  const vis = visibleSwings(swings, index);
  const highs = vis.filter((s) => s.kind === "high").slice(-2);
  const lows = vis.filter((s) => s.kind === "low").slice(-2);
  if (highs.length < 2 || lows.length < 2) return "range";
  const hh = highs[1]!.price > highs[0]!.price;
  const hl = lows[1]!.price > lows[0]!.price;
  const lh = highs[1]!.price < highs[0]!.price;
  const ll = lows[1]!.price < lows[0]!.price;
  if (hh && hl) return "bull";
  if (lh && ll) return "bear";
  return "range";
}

function mitigate(candles: Candle[], zone: Omit<Zone, "mitigatedIndex">): Zone {
  let mitigatedIndex: number | null = null;
  for (let j = zone.createdIndex + 1; j < candles.length; j++) {
    const c = candles[j]!;
    if (zone.direction === "bull" && c.close < zone.bottom) {
      mitigatedIndex = j;
      break;
    }
    if (zone.direction === "bear" && c.close > zone.top) {
      mitigatedIndex = j;
      break;
    }
  }
  return { ...zone, mitigatedIndex };
}

export function detectZones(candles: Candle[], events: StructureEvent[], atr: (number | null)[]): Zone[] {
  const zones: Zone[] = [];
  for (let i = 2; i < candles.length; i++) {
    const a = candles[i]!;
    const c = candles[i - 2]!;
    if (a.low > c.high) {
      zones.push(
        mitigate(candles, {
          kind: "fvg",
          direction: "bull",
          top: a.low,
          bottom: c.high,
          createdIndex: i,
          createdTime: a.time,
          label: "Bullish FVG",
        }),
      );
    } else if (a.high < c.low) {
      zones.push(
        mitigate(candles, {
          kind: "fvg",
          direction: "bear",
          top: c.low,
          bottom: a.high,
          createdIndex: i,
          createdTime: a.time,
          label: "Bearish FVG",
        }),
      );
    }
  }

  for (const ev of events) {
    if (ev.type === "MSS") continue;
    const a = atr[ev.index] ?? 0;
    const impulse = Math.abs(candles[ev.index]!.close - candles[ev.index]!.open);
    if (a > 0 && impulse < a * 0.5) continue;
    const dir = ev.direction;
    for (let k = ev.index - 1; k >= Math.max(0, ev.index - 15); k--) {
      const candle = candles[k]!;
      const bearish = candle.close < candle.open;
      const bullish = candle.close > candle.open;
      if (dir === "bull" && bearish) {
        zones.push(
          mitigate(candles, {
            kind: "ob",
            direction: "bull",
            top: candle.high,
            bottom: candle.low,
            createdIndex: ev.index,
            createdTime: candles[ev.index]!.time,
            label: "Bullish order block",
          }),
        );
        break;
      }
      if (dir === "bear" && bullish) {
        zones.push(
          mitigate(candles, {
            kind: "ob",
            direction: "bear",
            top: candle.high,
            bottom: candle.low,
            createdIndex: ev.index,
            createdTime: candles[ev.index]!.time,
            label: "Bearish order block",
          }),
        );
        break;
      }
    }
  }
  return zones;
}

export function zoneAlive(zone: Zone, index: number): boolean {
  return zone.createdIndex < index && (zone.mitigatedIndex == null || zone.mitigatedIndex > index);
}

export function overlaps(priceLow: number, priceHigh: number, zone: Zone): boolean {
  return priceHigh >= zone.bottom && priceLow <= zone.top;
}

export function equalPrices(swings: Swing[], kind: "high" | "low", tolerance: number): number[] {
  const list = swings.filter((s) => s.kind === kind);
  const used = new Set<number>();
  const out: number[] = [];
  for (let i = 0; i < list.length; i++) {
    if (used.has(i)) continue;
    const group = [list[i]!];
    for (let j = i + 1; j < list.length; j++) {
      if (Math.abs(list[j]!.price - list[i]!.price) <= tolerance) {
        group.push(list[j]!);
        used.add(j);
      }
    }
    if (group.length >= 2) out.push(group[group.length - 1]!.price);
  }
  return out;
}

/** Sweeps only reference swings that were already confirmed before the bar. */
export function causalSweeps(candles: Candle[], swings: Swing[], atr: (number | null)[]): Sweep[] {
  const sweeps: Sweep[] = [];
  for (let i = 1; i < candles.length; i++) {
    const a = atr[i];
    if (a == null || !(a > 0)) continue;
    const known = swings.filter((s) => s.confirmedAt < i && s.index < i).slice(-10);
    const levels = known.map((s) => ({
      price: s.price,
      side: s.kind === "high" ? ("buy" as const) : ("sell" as const),
    }));
    const c = candles[i]!;
    const minPen = a * 0.05;
    for (const level of levels) {
      if (level.side === "buy" && c.high > level.price + minPen && c.close < level.price) {
        sweeps.push({ index: i, time: c.time, side: "buy", level: level.price, wick: c.high, direction: "SELL" });
      }
      if (level.side === "sell" && c.low < level.price - minPen && c.close > level.price) {
        sweeps.push({ index: i, time: c.time, side: "sell", level: level.price, wick: c.low, direction: "BUY" });
      }
    }
  }
  return sweeps;
}

export function sessionExtreme(candles: Candle[], asOfIndex: number, side: "high" | "low"): number | null {
  if (asOfIndex <= 0) return null;
  const day = Math.floor(candles[asOfIndex]!.time / 86400);
  let extreme: number | null = null;
  for (let i = asOfIndex - 1; i >= 0; i--) {
    if (Math.floor(candles[i]!.time / 86400) !== day) break;
    const px = side === "high" ? candles[i]!.high : candles[i]!.low;
    if (extreme == null) extreme = px;
    else extreme = side === "high" ? Math.max(extreme, px) : Math.min(extreme, px);
  }
  return extreme;
}

export function priorDayLevels(daily: Candle[]): { pdh: number | null; pdl: number | null } {
  if (daily.length < 2) return { pdh: null, pdl: null };
  const prev = daily[daily.length - 2]!;
  return { pdh: prev.high, pdl: prev.low };
}

export function priorWeekLevels(daily: Candle[]): { pwh: number | null; pwl: number | null } {
  if (daily.length < 6) return { pwh: null, pwl: null };
  const weekKey = (time: number) => {
    const d = new Date(time * 1000);
    const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const day = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() - day + 1);
    return utc.toISOString().slice(0, 10);
  };
  const buckets = new Map<string, Candle[]>();
  for (const c of daily) {
    const k = weekKey(c.time);
    const arr = buckets.get(k) ?? [];
    arr.push(c);
    buckets.set(k, arr);
  }
  const keys = [...buckets.keys()].sort();
  if (keys.length < 2) return { pwh: null, pwl: null };
  const prev = buckets.get(keys[keys.length - 2]!)!;
  return {
    pwh: Math.max(...prev.map((c) => c.high)),
    pwl: Math.min(...prev.map((c) => c.low)),
  };
}

export function levelsAsOf(daily: Candle[], asOfCloseSec: number): LevelSet {
  const closed = daily.filter((c) => c.time + 86400 <= asOfCloseSec);
  const pd = priorDayLevels(closed.length ? closed : daily.slice(0, -1));
  const pw = priorWeekLevels(closed.length ? closed : daily);
  return { pdh: pd.pdh, pdl: pd.pdl, pwh: pw.pwh, pwl: pw.pwl, eqHighs: [], eqLows: [] };
}

export type ConditionName =
  | "Strong bullish trend"
  | "Weak bullish trend"
  | "Strong bearish trend"
  | "Weak bearish trend"
  | "Sideways market"
  | "Consolidation"
  | "Volatile market"
  | "Trend reversal developing";

export function describeCondition(
  candles: Candle[],
  ind: IndicatorPack,
  swings: Swing[],
  events: StructureEvent[],
  i: number,
): { name: ConditionName; note: string; vol: VolRegime } {
  const close = candles[i]!.close;
  const adx = ind.adx[i];
  const ema50 = ind.ema50[i];
  const ema200 = ind.ema200[i];
  const bias = structureBiasAt(swings, i);
  const { regime } = volatilityRegime(ind.atr, i);
  const recentShift = events.filter((e) => e.type !== "BOS" && e.index <= i && i - e.index <= 8).at(-1);
  const widths: number[] = [];
  for (let k = Math.max(0, i - 40); k <= i; k++) if (ind.bbWidth[k] != null) widths.push(ind.bbWidth[k]!);
  const wNow = ind.bbWidth[i];
  const wMed = median(widths.slice(0, -1));
  const contracting = wNow != null && wMed != null && wNow < wMed * 0.75;

  if (regime === "extreme") {
    return {
      name: "Volatile market",
      note: "ATR is extreme versus its recent median. New sniper confirmation is blocked.",
      vol: regime,
    };
  }
  if (recentShift) {
    return {
      name: "Trend reversal developing",
      note: `${recentShift.type} printed ${i - recentShift.index} bar(s) ago through ${recentShift.level.toPrecision(6)}.`,
      vol: regime,
    };
  }
  if ((adx != null && adx < 18 && bias === "range") || contracting) {
    return {
      name: contracting ? "Consolidation" : "Sideways market",
      note: contracting ? "Bollinger bandwidth is contracting." : "ADX is weak and swings are mixed.",
      vol: regime,
    };
  }
  const above200 = ema200 == null || close > ema200;
  const below200 = ema200 == null || close < ema200;
  const strong = adx != null && adx >= 25;
  if (bias === "bull" && ema50 != null && close > ema50 && above200) {
    return {
      name: strong ? "Strong bullish trend" : "Weak bullish trend",
      note: strong ? "Bullish structure, price above EMA 50, ADX at least 25." : "Bullish structure, ADX only moderate.",
      vol: regime,
    };
  }
  if (bias === "bear" && ema50 != null && close < ema50 && below200) {
    return {
      name: strong ? "Strong bearish trend" : "Weak bearish trend",
      note: strong ? "Bearish structure, price below EMA 50, ADX at least 25." : "Bearish structure, ADX only moderate.",
      vol: regime,
    };
  }
  if (bias === "bull") return { name: "Weak bullish trend", note: "Higher highs and higher lows without full EMA agreement.", vol: regime };
  if (bias === "bear") return { name: "Weak bearish trend", note: "Lower highs and lower lows without full EMA agreement.", vol: regime };
  return { name: "Sideways market", note: "No aligned swing sequence.", vol: regime };
}

export type CandlePattern = "engulfing" | "pin" | "inside" | "rejection" | null;

export function candlePattern(candles: Candle[], i: number, direction: Direction): CandlePattern {
  if (i < 1) return null;
  const c = candles[i]!;
  const p = candles[i - 1]!;
  const range = Math.max(c.high - c.low, 1e-12);
  const body = Math.abs(c.close - c.open);
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  if (c.high < p.high && c.low > p.low) return "inside";
  if (direction === "BUY") {
    const engulf =
      c.close > c.open &&
      p.close < p.open &&
      c.close >= p.open &&
      c.open <= p.close &&
      body > Math.abs(p.close - p.open) * 0.8;
    if (engulf) return "engulfing";
    if (lower >= body * 2 && upper <= body && c.close > c.open) return "pin";
    if (lower >= range * 0.55 && c.close > (c.high + c.low) / 2) return "rejection";
  } else {
    const engulf =
      c.close < c.open &&
      p.close > p.open &&
      c.close <= p.open &&
      c.open >= p.close &&
      body > Math.abs(p.close - p.open) * 0.8;
    if (engulf) return "engulfing";
    if (upper >= body * 2 && lower <= body && c.close < c.open) return "pin";
    if (upper >= range * 0.55 && c.close < (c.high + c.low) / 2) return "rejection";
  }
  return null;
}

export function isTriggerCandle(candles: Candle[], i: number, direction: Direction, ema9: number | null): boolean {
  const c = candles[i]!;
  const range = c.high - c.low;
  if (!(range > 0)) return false;
  const body = Math.abs(c.close - c.open);
  if (body < range * 0.45) return false;
  if (direction === "BUY") {
    if (!(c.close > c.open)) return false;
    if (ema9 != null && c.close < ema9) return false;
    return true;
  }
  if (!(c.close < c.open)) return false;
  if (ema9 != null && c.close > ema9) return false;
  return true;
}

export type SeriesModel = {
  candles: Candle[];
  ind: IndicatorPack;
  swings: Swing[];
  events: StructureEvent[];
  zones: Zone[];
  sweeps: Sweep[];
  levels: LevelSet;
};

export function buildModel(candles: Candle[], dailyForLevels?: Candle[]): SeriesModel {
  const ind = buildIndicators(candles);
  const { swings, events } = detectStructure(candles, ind.atr, 2);
  const zones = detectZones(candles, events, ind.atr);
  const last = Math.max(0, candles.length - 1);
  const atrLast = ind.atr[last] ?? 0;
  const tol = Math.max(atrLast * 0.12, (candles[last]?.close ?? 1) * 0.00015);
  const eqHighs = equalPrices(visibleSwings(swings, last), "high", tol);
  const eqLows = equalPrices(visibleSwings(swings, last), "low", tol);
  const daily = dailyForLevels ?? [];
  const pd = priorDayLevels(daily);
  const pw = priorWeekLevels(daily);
  const sweeps = causalSweeps(candles, swings, ind.atr);
  return {
    candles,
    ind,
    swings,
    events,
    zones,
    sweeps,
    levels: { pdh: pd.pdh, pdl: pd.pdl, pwh: pw.pwh, pwl: pw.pwl, eqHighs, eqLows },
  };
}

export function lastClosedIndex(candles: Candle[], tfSec: number, asOfClose: number): number {
  let i = candles.length - 1;
  while (i >= 0 && candles[i]!.time + tfSec > asOfClose) i -= 1;
  return i;
}
