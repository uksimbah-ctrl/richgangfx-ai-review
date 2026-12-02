export type Grade = "Premium setup" | "Excellent setup" | "High-quality setup" | "Developing" | "No trade";

export function gradeFor(score: number): Grade {
  if (score >= 90) return "Premium setup";
  if (score >= 85) return "Excellent setup";
  if (score >= 80) return "High-quality setup";
  if (score >= 70) return "Developing";
  return "No trade";
}

export const SCORE_WEIGHTS = [
  { key: "htf", label: "Higher-timeframe context", max: 15 },
  { key: "structure", label: "Market structure", max: 20 },
  { key: "liquidity", label: "Liquidity", max: 15 },
  { key: "smc", label: "SMC zone", max: 15 },
  { key: "indicators", label: "Indicators", max: 10 },
  { key: "momentum", label: "Momentum and volatility", max: 10 },
  { key: "entry", label: "Entry timeframe", max: 10 },
  { key: "rr", label: "Reward / risk", max: 5 },
] as const;
