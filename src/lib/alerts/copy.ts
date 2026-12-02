export function signalKey(instrumentId: string, setupId: string, direction: string, anchorTime: number): string {
  return `${instrumentId}|${setupId}|${direction}|${anchorTime}`;
}

export function freshIds(ids: string[], sent: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || sent.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function alertCopy(input: {
  instrumentId: string;
  direction: string;
  setupName: string;
  score: number;
  entryText: string;
  inZone: boolean;
}): { title: string; body: string } {
  const zone = input.inZone ? "Price is in the entry zone." : "Price is not in the entry zone yet.";
  return {
    title: `${input.instrumentId} ${input.direction}`,
    body: `${input.setupName}. Entry ${input.entryText}. ${input.score}/100 confluence. ${zone} Analysis only — not an order.`,
  };
}

export const ALERTS_ARMED = {
  title: "RICHGANGFX AI",
  body: "Alerts are on. A message is sent only when a setup confirms. This is not an order.",
  tag: "alerts-armed",
};
