import { useEffect, useRef } from "react";
import { CHART } from "./palette";

export type ChartPoint = { time: number; value: number };

type Marker = {
  time: number;
  position: "aboveBar" | "belowBar";
  color: string;
  shape: "arrowUp" | "arrowDown" | "circle";
  text: string;
};

export function CandleChart({
  candles,
  lines,
  priceLines,
  markers,
}: {
  candles: { time: number; open: number; high: number; low: number; close: number }[];
  lines: { color: string; data: ChartPoint[] }[];
  priceLines: { price: number; color: string; title: string }[];
  markers: Marker[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const key = [
    candles.length,
    candles.at(-1)?.time ?? 0,
    lines.map((l) => `${l.color}:${l.data.length}:${l.data.at(-1)?.value ?? ""}`).join(","),
    priceLines.map((p) => `${p.title}:${p.price}`).join(","),
    markers.map((m) => `${m.time}:${m.text}`).join(","),
  ].join("|");

  useEffect(() => {
    const host = ref.current;
    if (!host || candles.length < 2) return;
    let chart: { remove: () => void } | null = null;
    let dead = false;
    (async () => {
      const lc = await import("lightweight-charts");
      if (dead || !ref.current) return;
      const next = lc.createChart(ref.current, {
        autoSize: true,
        layout: { background: { color: CHART.bg }, textColor: CHART.text, fontFamily: "IBM Plex Mono, ui-monospace, monospace" },
        grid: { vertLines: { color: CHART.grid }, horzLines: { color: CHART.grid } },
        rightPriceScale: { borderColor: CHART.border },
        timeScale: { borderColor: CHART.border, timeVisible: true, secondsVisible: false },
        crosshair: { mode: lc.CrosshairMode.Normal },
      });
      chart = next;
      const series = next.addCandlestickSeries({
        upColor: CHART.bull,
        downColor: CHART.bear,
        borderUpColor: CHART.bull,
        borderDownColor: CHART.bear,
        wickUpColor: CHART.bull,
        wickDownColor: CHART.bear,
      });
      const unique = candles.filter((c, i, arr) => i === 0 || c.time !== arr[i - 1]!.time);
      series.setData(unique as never);
      if (markers.length) {
        series.setMarkers(
          markers
            .filter((m) => unique.some((c) => c.time === m.time))
            .map((m) => ({
              time: m.time as never,
              position: m.position,
              color: m.color,
              shape: m.shape,
              text: m.text,
            })),
        );
      }
      for (const line of lines) {
        const s = next.addLineSeries({ color: line.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
        s.setData(line.data.filter((p, i, arr) => i === 0 || p.time !== arr[i - 1]!.time) as never);
      }
      for (const pl of priceLines) {
        series.createPriceLine({
          price: pl.price,
          color: pl.color,
          lineWidth: 1,
          lineStyle: lc.LineStyle.Dashed,
          axisLabelVisible: true,
          title: pl.title,
        });
      }
      next.timeScale().fitContent();
    })();
    return () => {
      dead = true;
      chart?.remove();
    };
    // key captures the data identity we care about
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (candles.length < 2) {
    return (
      <div className="flex h-72 items-center justify-center rounded-2xl border border-line bg-elevated text-sm text-muted md:h-96">
        No candles to plot.
      </div>
    );
  }
  return <div ref={ref} className="h-72 w-full rounded-2xl border border-line md:h-96" />;
}
