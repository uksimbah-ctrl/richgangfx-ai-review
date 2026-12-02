import type { Candle } from "./types.ts";

export function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  if (period < 1 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i]!;
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    prev = values[i]! * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function wilder(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  if (period < 1 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i]!;
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = (prev * (period - 1) + values[i]!) / period;
    out[i] = prev;
  }
  return out;
}

/** Wilder RSI. Flat series returns 50 after the seed. Rising series approaches 100. */
export function rsi(closes: number[], period = 14): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  const write = (i: number, g: number, l: number) => {
    if (l === 0 && g === 0) out[i] = 50;
    else if (l === 0) out[i] = 100;
    else out[i] = 100 - 100 / (1 + g / l);
  };
  write(period, gain, loss);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    gain = (gain * (period - 1) + g) / period;
    loss = (loss * (period - 1) + l) / period;
    write(i, gain, loss);
  }
  return out;
}

export function macd(closes: number[], fast = 12, slow = 26, signalP = 9) {
  const ef = ema(closes, fast);
  const es = ema(closes, slow);
  const line: (number | null)[] = closes.map((_, i) =>
    ef[i] != null && es[i] != null ? ef[i]! - es[i]! : null,
  );
  const compact: number[] = [];
  const indexMap: number[] = [];
  line.forEach((v, i) => {
    if (v != null) {
      compact.push(v);
      indexMap.push(i);
    }
  });
  const sigC = ema(compact, signalP);
  const signal: (number | null)[] = Array(closes.length).fill(null);
  const hist: (number | null)[] = Array(closes.length).fill(null);
  sigC.forEach((v, j) => {
    if (v == null) return;
    const i = indexMap[j]!;
    signal[i] = v;
    hist[i] = line[i]! - v;
  });
  return { line, signal, hist };
}

export function bollinger(closes: number[], period = 20, mult = 2) {
  const mid: (number | null)[] = Array(closes.length).fill(null);
  const up: (number | null)[] = Array(closes.length).fill(null);
  const lo: (number | null)[] = Array(closes.length).fill(null);
  const width: (number | null)[] = Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    let s = 0;
    for (let k = i - period + 1; k <= i; k++) s += closes[k]!;
    const m = s / period;
    let v = 0;
    for (let k = i - period + 1; k <= i; k++) {
      const d = closes[k]! - m;
      v += d * d;
    }
    const sd = Math.sqrt(v / period);
    mid[i] = m;
    up[i] = m + mult * sd;
    lo[i] = m - mult * sd;
    width[i] = m === 0 ? 0 : (up[i]! - lo[i]!) / m;
  }
  return { mid, up, lo, width };
}

export function dmi(candles: Candle[], period = 14) {
  const n = candles.length;
  const atr: (number | null)[] = Array(n).fill(null);
  const plusDI: (number | null)[] = Array(n).fill(null);
  const minusDI: (number | null)[] = Array(n).fill(null);
  const adx: (number | null)[] = Array(n).fill(null);
  if (n < period + 2) return { atr, plusDI, minusDI, adx };

  const tr: number[] = [0];
  const pdm: number[] = [0];
  const mdm: number[] = [0];
  for (let i = 1; i < n; i++) {
    const hi = candles[i]!.high;
    const lo = candles[i]!.low;
    const prevC = candles[i - 1]!.close;
    tr.push(Math.max(hi - lo, Math.abs(hi - prevC), Math.abs(lo - prevC)));
    const up = hi - candles[i - 1]!.high;
    const down = candles[i - 1]!.low - lo;
    pdm.push(up > down && up > 0 ? up : 0);
    mdm.push(down > up && down > 0 ? down : 0);
  }

  let trS = 0;
  let pS = 0;
  let mS = 0;
  for (let i = 1; i <= period; i++) {
    trS += tr[i]!;
    pS += pdm[i]!;
    mS += mdm[i]!;
  }
  trS /= period;
  pS /= period;
  mS /= period;

  const dx: (number | null)[] = Array(n).fill(null);
  const writeDi = (i: number) => {
    atr[i] = trS;
    plusDI[i] = trS === 0 ? 0 : (100 * pS) / trS;
    minusDI[i] = trS === 0 ? 0 : (100 * mS) / trS;
    const a = plusDI[i]!;
    const b = minusDI[i]!;
    const den = a + b;
    dx[i] = den === 0 ? 0 : (100 * Math.abs(a - b)) / den;
  };
  writeDi(period);
  for (let i = period + 1; i < n; i++) {
    trS = (trS * (period - 1) + tr[i]!) / period;
    pS = (pS * (period - 1) + pdm[i]!) / period;
    mS = (mS * (period - 1) + mdm[i]!) / period;
    writeDi(i);
  }

  if (n > period * 2) {
    let sum = 0;
    for (let k = 0; k < period; k++) sum += dx[period + k] ?? 0;
    let prev = sum / period;
    adx[period + period - 1] = prev;
    for (let i = period * 2; i < n; i++) {
      prev = (prev * (period - 1) + (dx[i] ?? 0)) / period;
      adx[i] = prev;
    }
  }
  return { atr, plusDI, minusDI, adx };
}

export function vwapSeries(candles: Candle[]): { line: (number | null)[]; mode: "volume" | "range" } {
  const volSum = candles.reduce((a, c) => a + (Number.isFinite(c.volume) ? c.volume : 0), 0);
  const mode: "volume" | "range" = volSum > 0 ? "volume" : "range";
  const line: (number | null)[] = Array(candles.length).fill(null);
  let cumPV = 0;
  let cumW = 0;
  let day = Number.NaN;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]!;
    const d = Math.floor(c.time / 86400);
    if (d !== day) {
      day = d;
      cumPV = 0;
      cumW = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const w = mode === "volume" ? Math.max(c.volume, 0) : Math.max(c.high - c.low, 1e-9);
    cumPV += typical * w;
    cumW += w;
    line[i] = cumW > 0 ? cumPV / cumW : typical;
  }
  return { line, mode };
}

export type IndicatorPack = {
  ema9: (number | null)[];
  ema20: (number | null)[];
  ema50: (number | null)[];
  ema200: (number | null)[];
  rsi: (number | null)[];
  macd: (number | null)[];
  macdSignal: (number | null)[];
  macdHist: (number | null)[];
  atr: (number | null)[];
  adx: (number | null)[];
  plusDI: (number | null)[];
  minusDI: (number | null)[];
  bbMid: (number | null)[];
  bbUp: (number | null)[];
  bbLo: (number | null)[];
  bbWidth: (number | null)[];
  vwap: (number | null)[];
  vwapMode: "volume" | "range";
};

export function buildIndicators(candles: Candle[]): IndicatorPack {
  const closes = candles.map((c) => c.close);
  const mac = macd(closes);
  const bb = bollinger(closes);
  const dm = dmi(candles);
  const vw = vwapSeries(candles);
  return {
    ema9: ema(closes, 9),
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi: rsi(closes, 14),
    macd: mac.line,
    macdSignal: mac.signal,
    macdHist: mac.hist,
    atr: dm.atr,
    adx: dm.adx,
    plusDI: dm.plusDI,
    minusDI: dm.minusDI,
    bbMid: bb.mid,
    bbUp: bb.up,
    bbLo: bb.lo,
    bbWidth: bb.width,
    vwap: vw.line,
    vwapMode: vw.mode,
  };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export type VolRegime = "low" | "normal" | "high" | "extreme";

export function volatilityRegime(atr: (number | null)[], i: number): { regime: VolRegime; ratio: number | null } {
  const cur = atr[i];
  if (cur == null) return { regime: "normal", ratio: null };
  const window: number[] = [];
  for (let k = Math.max(0, i - 60); k < i; k++) {
    if (atr[k] != null) window.push(atr[k]!);
  }
  const med = median(window);
  if (med == null || med === 0) return { regime: "normal", ratio: null };
  const ratio = cur / med;
  if (ratio < 0.65) return { regime: "low", ratio };
  if (ratio < 1.35) return { regime: "normal", ratio };
  if (ratio < 1.9) return { regime: "high", ratio };
  return { regime: "extreme", ratio };
}
