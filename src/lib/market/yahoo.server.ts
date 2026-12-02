import type { Candle, InstrumentId, Timeframe } from "../desk/types.ts";
import { TF_SEC } from "../desk/types.ts";
import type { CalendarPayload, CandleMap, MarketBundle } from "./types.ts";

const VENDOR = "Yahoo Finance";
const UA = "Mozilla/5.0 (compatible; RichGangFXAnalysis/1.0)";

const cache = new Map<string, { at: number; bundle: MarketBundle }>();
const CAL_TTL = 10 * 60 * 1000;
const MKT_TTL = 20 * 1000;
let calCache: { at: number; payload: CalendarPayload } | null = null;

type RawChart = {
  candles: Candle[];
  meta: {
    price: number | null;
    previousClose: number | null;
    currency: string | null;
    marketTime: number | null;
  } | null;
};

function emptyMap(): CandleMap {
  return { M1: [], M5: [], M15: [], H1: [], H4: [], D1: [] };
}

export function aggregateCandles(candles: Candle[], bucket: number): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of candles) {
    const t = Math.floor(c.time / bucket) * bucket;
    const prev = map.get(t);
    if (!prev) map.set(t, { ...c, time: t });
    else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return [...map.values()].sort((a, b) => a.time - b.time);
}

async function fetchChart(symbol: string, interval: string, range: string): Promise<RawChart> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=true`;
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`${symbol} ${interval} HTTP ${res.status}`);
  const body = (await res.json()) as {
    chart?: {
      result?: {
        timestamp?: number[];
        meta?: {
          regularMarketPrice?: number;
          chartPreviousClose?: number;
          previousClose?: number;
          currency?: string;
          regularMarketTime?: number;
        };
        indicators?: { quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[] };
      }[];
      error?: { description?: string } | null;
    };
  };
  if (body.chart?.error) throw new Error(body.chart.error.description || `${symbol} chart error`);
  const result = body.chart?.result?.[0];
  if (!result?.timestamp?.length) throw new Error(`${symbol} ${interval} returned no candles`);
  const q = result.indicators?.quote?.[0] ?? {};
  const candles: Candle[] = [];
  let skipped = 0;
  for (let i = 0; i < result.timestamp.length; i++) {
    const open = q.open?.[i];
    const high = q.high?.[i];
    const low = q.low?.[i];
    const close = q.close?.[i];
    if (open == null || high == null || low == null || close == null) {
      skipped += 1;
      continue;
    }
    if (![open, high, low, close].every((n) => Number.isFinite(n))) {
      skipped += 1;
      continue;
    }
    candles.push({
      time: result.timestamp[i]!,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(q.volume?.[i] ?? NaN) ? Number(q.volume?.[i]) : 0,
    });
  }
  if (!candles.length) throw new Error(`${symbol} ${interval} candles were empty (${skipped} gaps)`);
  const meta = result.meta;
  return {
    candles,
    meta: meta
      ? {
          price: num(meta.regularMarketPrice),
          previousClose: num(meta.previousClose),
          currency: meta.currency ?? null,
          marketTime: num(meta.regularMarketTime),
        }
      : null,
  };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function tail(candles: Candle[], n: number): Candle[] {
  return candles.length > n ? candles.slice(candles.length - n) : candles;
}

const PLAN: { tf: Timeframe; interval: string; range: string; keep: number }[] = [
  { tf: "M1", interval: "1m", range: "1d", keep: 500 },
  { tf: "M5", interval: "5m", range: "5d", keep: 900 },
  { tf: "M15", interval: "15m", range: "1mo", keep: 1200 },
  { tf: "H1", interval: "60m", range: "3mo", keep: 900 },
  { tf: "D1", interval: "1d", range: "2y", keep: 420 },
];

export async function loadInstrument(instrumentId: InstrumentId, symbol: string): Promise<MarketBundle> {
  const key = `${instrumentId}:${symbol}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < MKT_TTL) return hit.bundle;

  const candles = emptyMap();
  const warnings: string[] = [];
  const metaBox: { current: RawChart["meta"] } = { current: null };
  let okCount = 0;
  await Promise.all(
    PLAN.map(async (plan) => {
      try {
        const chart = await fetchChart(symbol, plan.interval, plan.range);
        candles[plan.tf] = tail(chart.candles, plan.keep);
        if (!metaBox.current && chart.meta) metaBox.current = chart.meta;
        okCount += 1;
        const gaps = gapCount(candles[plan.tf], TF_SEC[plan.tf]);
        if (gaps > 6) warnings.push(`${plan.tf} has ${gaps} session or data gaps.`);
      } catch (err) {
        warnings.push(`${plan.tf}: ${err instanceof Error ? err.message : "fetch failed"}`);
      }
    }),
  );
  if (candles.H1.length) candles.H4 = tail(aggregateCandles(candles.H1, TF_SEC.H4), 400);

  const meta = metaBox.current;
  const fetchedAt = Date.now();
  const bundle: MarketBundle =
    okCount === 0
      ? {
          ok: false,
          instrumentId,
          symbol,
          error: warnings[0] ?? "Market data request failed",
          fetchedAt,
          vendor: VENDOR,
        }
      : {
          ok: true,
          instrumentId,
          symbol,
          price: meta?.price ?? candles.M1.at(-1)?.close ?? candles.M5.at(-1)?.close ?? null,
          previousClose: meta?.previousClose ?? null,
          currency: meta?.currency ?? null,
          marketTime: meta?.marketTime ?? null,
          fetchedAt,
          candles,
          warnings,
          vendor: VENDOR,
        };
  cache.set(key, { at: fetchedAt, bundle });
  return bundle;
}

function gapCount(candles: Candle[], tfSec: number): number {
  let gaps = 0;
  for (let i = 1; i < candles.length; i++) {
    const d = candles[i]!.time - candles[i - 1]!.time;
    if (d > tfSec * 3 && d < 36 * 3600) gaps += 1;
  }
  return gaps;
}

export async function loadMarkets(pairs: { instrumentId: InstrumentId; symbol: string }[]): Promise<MarketBundle[]> {
  return Promise.all(pairs.map((p) => loadInstrument(p.instrumentId, p.symbol)));
}

export async function loadBacktestHistory(symbol: string, style: "scalping" | "intraday"): Promise<{
  ok: true;
  candles: Pick<CandleMap, "M5" | "M15" | "H1" | "H4" | "D1">;
  warnings: string[];
} | { ok: false; error: string }> {
  const warnings: string[] = [];
  const want =
    style === "scalping"
      ? [
          { tf: "M5" as const, interval: "5m", range: "1mo", keep: 2500 },
          { tf: "M15" as const, interval: "15m", range: "1mo", keep: 2000 },
          { tf: "H1" as const, interval: "60m", range: "6mo", keep: 2000 },
          { tf: "D1" as const, interval: "1d", range: "2y", keep: 420 },
        ]
      : [
          { tf: "M15" as const, interval: "15m", range: "1mo", keep: 2000 },
          { tf: "H1" as const, interval: "60m", range: "6mo", keep: 2000 },
          { tf: "D1" as const, interval: "1d", range: "5y", keep: 800 },
        ];
  const candles = { M5: [] as Candle[], M15: [] as Candle[], H1: [] as Candle[], H4: [] as Candle[], D1: [] as Candle[] };
  let ok = 0;
  await Promise.all(
    want.map(async (plan) => {
      try {
        const chart = await fetchChart(symbol, plan.interval, plan.range);
        candles[plan.tf] = tail(chart.candles, plan.keep);
        ok += 1;
      } catch (err) {
        warnings.push(`${plan.tf}: ${err instanceof Error ? err.message : "fetch failed"}`);
      }
    }),
  );
  if (candles.H1.length) candles.H4 = aggregateCandles(candles.H1, TF_SEC.H4);
  if (!ok) return { ok: false, error: warnings.join(" ") || "History request failed" };
  return { ok: true, candles, warnings };
}

type RawEvent = {
  title?: string;
  country?: string;
  date?: string;
  impact?: string;
  forecast?: string;
  previous?: string;
};

export async function loadCalendar(): Promise<CalendarPayload> {
  if (calCache && Date.now() - calCache.at < CAL_TTL) return calCache.payload;
  const source = "Forex Factory calendar via nfs.faireconomy.media";
  try {
    const urls = [
      "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
      "https://nfs.faireconomy.media/ff_calendar_nextweek.json",
    ];
    const batches = await Promise.all(
      urls.map(async (url) => {
        const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
        if (!res.ok) throw new Error(`Calendar HTTP ${res.status}`);
        return (await res.json()) as RawEvent[];
      }),
    );
    const events = batches
      .flat()
      .map((e) => {
        const time = e.date ? Date.parse(e.date) : NaN;
        if (!e.title || !e.country || !Number.isFinite(time)) return null;
        return {
          title: e.title,
          country: e.country.toUpperCase(),
          time,
          impact: e.impact || "Low",
          forecast: e.forecast ?? "",
          previous: e.previous ?? "",
        };
      })
      .filter((e): e is NonNullable<typeof e> => e != null)
      .sort((a, b) => a.time - b.time);
    const payload: CalendarPayload = { ok: true, source, fetchedAt: Date.now(), events };
    calCache = { at: Date.now(), payload };
    return payload;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Economic calendar disconnected",
      fetchedAt: Date.now(),
      source,
    };
  }
}
