export type PositionSize = {
  units: number | null;
  riskMoney: number;
  stopDistance: number;
  ticks: number | null;
  potential: { tp: number; profit: number; rr: number }[];
  rr: number | null;
  estimate: true;
  note: string;
};

export function positionSize(input: {
  balance: number;
  riskPct: number;
  entry: number;
  stop: number;
  targets: number[];
  tickSize: number;
  tickValue: number;
  currency: string;
}): PositionSize {
  const riskMoney = input.balance * (input.riskPct / 100);
  const stopDistance = Math.abs(input.entry - input.stop);
  const note =
    "Estimate. Tick value is per 1 unit per 1 tick in your account currency — copy it from your broker's contract spec. This desk does not know your broker's lot size.";
  if (!(input.tickSize > 0) || !(input.tickValue > 0) || !(stopDistance > 0) || !(riskMoney > 0)) {
    return {
      units: null,
      riskMoney,
      stopDistance,
      ticks: null,
      potential: [],
      rr: null,
      estimate: true,
      note,
    };
  }
  const ticks = stopDistance / input.tickSize;
  const riskPerUnit = ticks * input.tickValue;
  const units = riskPerUnit > 0 ? riskMoney / riskPerUnit : null;
  const potential = input.targets.map((tp) => {
    const dist = Math.abs(tp - input.entry);
    const tpTicks = dist / input.tickSize;
    const profit = units == null ? 0 : units * tpTicks * input.tickValue;
    const rr = stopDistance > 0 ? dist / stopDistance : 0;
    return { tp, profit, rr };
  });
  const rr = potential[1]?.rr ?? potential[0]?.rr ?? null;
  return {
    units,
    riskMoney,
    stopDistance,
    ticks,
    potential,
    rr,
    estimate: true,
    note: `${note} Figures in ${input.currency}.`,
  };
}

export type DisciplineState = {
  blocked: boolean;
  reasons: string[];
  tradesToday: number;
  consecutiveLosses: number;
};

export function disciplineCheck(input: {
  enforce: boolean;
  day: string;
  timezoneNote?: string;
  maxTrades: number;
  maxLosses: number;
  cooldownMin: number;
  dailyLossLimitPct: number;
  riskPct: number;
  issuedDays: string[];
  journal: { day: string; result: "win" | "loss" | "be" | "open"; markedAt: number }[];
  now: number;
}): DisciplineState {
  if (!input.enforce) {
    return { blocked: false, reasons: [], tradesToday: 0, consecutiveLosses: 0 };
  }
  const reasons: string[] = [];
  const tradesToday = input.issuedDays.filter((d) => d === input.day).length;
  if (tradesToday >= input.maxTrades) {
    reasons.push(`Daily signal cap reached (${tradesToday}/${input.maxTrades}).`);
  }
  const todayJournal = input.journal.filter((j) => j.day === input.day);
  const lossesToday = todayJournal.filter((j) => j.result === "loss").length;
  const lossPct = lossesToday * input.riskPct;
  if (lossPct >= input.dailyLossLimitPct - 1e-9) {
    reasons.push(
      `Daily loss limit: ${lossesToday} marked loss(es) × ${input.riskPct}% risk ≈ ${lossPct.toFixed(2)}% vs ${input.dailyLossLimitPct}% cap.`,
    );
  }
  let consecutive = 0;
  const ordered = [...input.journal].sort((a, b) => a.markedAt - b.markedAt);
  for (let i = ordered.length - 1; i >= 0; i--) {
    if (ordered[i]!.result === "loss") consecutive += 1;
    else if (ordered[i]!.result === "win" || ordered[i]!.result === "be") break;
  }
  if (consecutive >= input.maxLosses) {
    reasons.push(`${consecutive} consecutive marked losses (limit ${input.maxLosses}).`);
  }
  const lastLoss = [...ordered].reverse().find((j) => j.result === "loss");
  if (lastLoss && input.cooldownMin > 0) {
    const until = lastLoss.markedAt + input.cooldownMin * 60 * 1000;
    if (input.now < until) {
      const mins = Math.ceil((until - input.now) / 60000);
      reasons.push(`Cooldown after a marked loss — ${mins} min left.`);
    }
  }
  return { blocked: reasons.length > 0, reasons, tradesToday, consecutiveLosses: consecutive };
}
