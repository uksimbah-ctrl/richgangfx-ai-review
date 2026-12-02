import type { Signal } from "./types.ts";

/** Twelve evidence lines. Every sentence is copied from computed fields — nothing is inferred beyond them. */
export function explainSignal(sig: Signal): string[] {
  const b = sig.breakdown;
  return [
    `Market condition: ${sig.condition}`,
    `Higher-timeframe read: ${sig.htf}`,
    `Structure: ${sig.structure}`,
    `Liquidity: ${sig.liquidity}`,
    `SMC: ${b.notes.smc}`,
    `Indicators: ${sig.indicators}`,
    `Momentum and volatility: ${b.notes.momentum}`,
    `Entry trigger: ${b.notes.entry} M15: ${sig.m15} M5: ${sig.m5} M1: ${sig.m1}`,
    `Stop: ${sig.invalidation}`,
    `Targets are measured from the filled entry and stop. Target 2 is the reward used for the ${sig.rr.toFixed(2)}R figure. Where a swing, session, or prior-day level sat inside the R-multiple band, that price was used instead of a raw multiple.`,
    `Reward/risk to target 2 is ${sig.rr.toFixed(2)}. The ${sig.score}/100 confluence score is not a probability of profit.`,
    `Invalidation: ${sig.invalidation} The card expires at the planned time even if price has not traded there.`,
  ];
}
