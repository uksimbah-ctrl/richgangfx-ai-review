import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { SCORE_WEIGHTS } from "@/lib/desk/score";
import type { ScoreBreakdown, Signal } from "@/lib/desk/types";
import { formatPrice } from "@/lib/desk/instruments";

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-3xl border border-line bg-surface p-4", className)}>
      {title ? (
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium tracking-tight text-fg">{title}</h2>
          {action}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export function Pill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "bull" | "bear" | "gold";
}) {
  const toneClass =
    tone === "bull"
      ? "text-bull border-bull/30 bg-bull/10"
      : tone === "bear"
        ? "text-bear border-bear/30 bg-bear/10"
        : tone === "gold"
          ? "text-gold border-gold/30 bg-gold/10"
          : "text-muted border-line bg-elevated";
  return (
    <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", toneClass)}>
      {children}
    </span>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      {children}
    </label>
  );
}

export const inputClass =
  "h-11 rounded-lg border border-line bg-elevated px-3 text-sm text-fg outline-none focus-visible:border-gold";

export function ScoreBars({ breakdown }: { breakdown: ScoreBreakdown }) {
  return (
    <ul className="flex flex-col gap-2">
      {SCORE_WEIGHTS.map((row) => {
        const value = breakdown[row.key];
        return (
          <li key={row.key} className="grid grid-cols-[1fr_auto] items-center gap-3 text-xs">
            <div>
              <div className="mb-1 flex justify-between text-muted">
                <span>{row.label}</span>
                <span className="font-mono tabular-nums text-fg">
                  {value}/{row.max}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
                <div
                  className="h-full rounded-full bg-gold"
                  style={{ width: `${Math.max(0, Math.min(100, (value / row.max) * 100))}%` }}
                />
              </div>
              <p className="mt-1 text-faint">{breakdown.notes[row.key]}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function signalText(sig: Signal): string {
  const p = (n: number) => formatPrice(sig.instrumentId, n);
  return [
    `${sig.instrumentId} ${sig.direction} — ${sig.grade}`,
    `Setup: ${sig.setupName}`,
    `Style: ${sig.style}`,
    `Entry: ${p(sig.entry)}`,
    `Zone: ${p(sig.entryZone[0])} – ${p(sig.entryZone[1])}`,
    `Stop: ${p(sig.stop)}`,
    `TP1: ${p(sig.tp1)}  TP2: ${p(sig.tp2)}  TP3: ${p(sig.tp3)}`,
    `Reward/risk to TP2: ${sig.rr.toFixed(2)}`,
    `Confluence: ${sig.score}/100 (not a win probability)`,
    `Status: ${sig.status}`,
    sig.invalidation,
    "Analysis only. No order was sent.",
  ].join("\n");
}
