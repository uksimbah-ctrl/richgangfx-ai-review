import { CHART } from "./palette";
import type { SeriesModel } from "@/lib/desk/market-structure";
import type { Signal } from "@/lib/desk/types";

export function toChart(
  model: SeriesModel,
  opts: {
    ema: boolean;
    vwap: boolean;
    structure: boolean;
    zones: boolean;
    levels: boolean;
    trade: boolean;
    signal: Signal | null;
  },
) {
  const line = (series: (number | null)[]) =>
    model.candles.flatMap((c, i) => (series[i] == null ? [] : [{ time: c.time, value: series[i]! }]));
  const lines: { color: string; data: { time: number; value: number }[] }[] = [];
  if (opts.ema) {
    lines.push({ color: CHART.paper, data: line(model.ind.ema9) });
    lines.push({ color: CHART.gold, data: line(model.ind.ema20) });
    lines.push({ color: CHART.muted, data: line(model.ind.ema50) });
  }
  if (opts.vwap) lines.push({ color: CHART.bull, data: line(model.ind.vwap) });
  const markers = opts.structure
    ? model.events.slice(-8).map((e) => ({
        time: e.time,
        position: e.direction === "bull" ? ("belowBar" as const) : ("aboveBar" as const),
        color: e.direction === "bull" ? CHART.bull : CHART.bear,
        shape: e.direction === "bull" ? ("arrowUp" as const) : ("arrowDown" as const),
        text: e.type,
      }))
    : [];
  const priceLines: { price: number; color: string; title: string }[] = [];
  if (opts.zones) {
    for (const zone of model.zones.filter((z) => z.mitigatedIndex == null).slice(-2)) {
      priceLines.push({ price: zone.top, color: CHART.gold, title: zone.kind === "ob" ? "OB" : "FVG" });
      priceLines.push({ price: zone.bottom, color: CHART.muted, title: "" });
    }
  }
  if (opts.levels) {
    if (model.levels.pdh != null) priceLines.push({ price: model.levels.pdh, color: CHART.paper, title: "PDH" });
    if (model.levels.pdl != null) priceLines.push({ price: model.levels.pdl, color: CHART.paper, title: "PDL" });
  }
  if (opts.trade && opts.signal) {
    priceLines.push({ price: opts.signal.entry, color: CHART.gold, title: "Entry" });
    priceLines.push({ price: opts.signal.stop, color: CHART.bear, title: "Stop" });
    priceLines.push({ price: opts.signal.tp1, color: CHART.bull, title: "TP1" });
    priceLines.push({ price: opts.signal.tp2, color: CHART.bull, title: "TP2" });
  }
  return { candles: model.candles, lines, priceLines, markers };
}
