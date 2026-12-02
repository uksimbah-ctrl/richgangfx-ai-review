export type SessionId = "asian" | "london" | "newyork";

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
  ymd: string;
};

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(date)) map[p.type] = p.value;
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute,
    weekday: map.weekday ?? "",
    ymd: `${map.year}-${map.month}-${map.day}`,
  };
}

function tzOffsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
  return asUtc - (date.getTime() - date.getSeconds() * 1000 - date.getMilliseconds());
}

/** Wall-clock time in `timeZone` converted to a UTC Date. Handles DST. */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const offset1 = tzOffsetMs(guess, timeZone);
  const corrected = new Date(guess.getTime() - offset1);
  const offset2 = tzOffsetMs(corrected, timeZone);
  return new Date(guess.getTime() - offset2);
}

export function formatInZone(date: Date, timeZone: string, withSeconds = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hourCycle: "h23",
  }).format(date);
}

export function clockInZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

const WINDOWS: Record<SessionId, { zone: string; start: number; end: number; label: string }> = {
  asian: { zone: "Asia/Tokyo", start: 9 * 60, end: 18 * 60, label: "Asian" },
  london: { zone: "Europe/London", start: 8 * 60, end: 16 * 60 + 30, label: "London" },
  newyork: { zone: "America/New_York", start: 8 * 60, end: 17 * 60, label: "New York" },
};

export function sessionActive(now: Date, id: SessionId): boolean {
  const w = WINDOWS[id];
  const p = zonedParts(now, w.zone);
  if (p.weekday === "Sat" || p.weekday === "Sun") {
    if (id !== "newyork" && id !== "asian") return false;
  }
  const mins = p.hour * 60 + p.minute;
  return mins >= w.start && mins < w.end && p.weekday !== "Sat" && p.weekday !== "Sun";
}

export type SessionSnapshot = {
  active: SessionId[];
  overlap: boolean;
  label: string;
  windows: { id: SessionId; label: string; local: string; active: boolean }[];
};

function windowUtcLabel(now: Date, id: SessionId, displayTz: string): string {
  const w = WINDOWS[id];
  const today = zonedParts(now, w.zone);
  const start = zonedTimeToUtc(today.year, today.month, today.day, Math.floor(w.start / 60), w.start % 60, w.zone);
  const end = zonedTimeToUtc(today.year, today.month, today.day, Math.floor(w.end / 60), w.end % 60, w.zone);
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: displayTz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(d);
  return `${fmt(start)}–${fmt(end)}`;
}

export function sessionsNow(now: Date, displayTz: string): SessionSnapshot {
  const active = (Object.keys(WINDOWS) as SessionId[]).filter((id) => sessionActive(now, id));
  const overlap = active.includes("london") && active.includes("newyork");
  const label = overlap
    ? "London / New York overlap"
    : active.length
      ? active.map((id) => WINDOWS[id].label).join(" + ")
      : "Between main sessions";
  return {
    active,
    overlap,
    label,
    windows: (Object.keys(WINDOWS) as SessionId[]).map((id) => ({
      id,
      label: WINDOWS[id].label,
      local: windowUtcLabel(now, id, displayTz),
      active: active.includes(id),
    })),
  };
}

/** Futures-style week: closed Sat, Sun before 18:00 New York, and the 17:00–18:00 ET break. */
export function marketHours(now: Date): { open: boolean; reason: string } {
  const ny = zonedParts(now, "America/New_York");
  const mins = ny.hour * 60 + ny.minute;
  if (ny.weekday === "Sat") return { open: false, reason: "Weekend — futures closed" };
  if (ny.weekday === "Sun" && mins < 18 * 60) {
    return { open: false, reason: "Weekend — reopens Sunday 18:00 New York" };
  }
  if (ny.weekday === "Fri" && mins >= 17 * 60) return { open: false, reason: "Friday close 17:00 New York" };
  if (ny.weekday !== "Sun" && mins >= 17 * 60 && mins < 18 * 60) {
    return { open: false, reason: "Daily break 17:00–18:00 New York" };
  }
  return { open: true, reason: "Market hours open" };
}

export function dayKey(date: Date, timeZone: string): string {
  return zonedParts(date, timeZone).ymd;
}

export type NewsEvent = {
  title: string;
  country: string;
  time: number;
  impact: string;
  forecast: string;
  previous: string;
};

export function newsBlackout(
  events: NewsEvent[],
  currencies: string[],
  nowMs: number,
  minutes: number,
): { blocked: boolean; reason: string | null; next: NewsEvent | null } {
  const windowMs = minutes * 60 * 1000;
  const relevant = events.filter(
    (e) => currencies.includes(e.country) && e.impact.toLowerCase() === "high",
  );
  for (const e of relevant) {
    if (Math.abs(e.time - nowMs) <= windowMs) {
      const when = e.time >= nowMs ? "due" : "just released";
      return {
        blocked: true,
        reason: `${e.country} high-impact “${e.title}” ${when}. Blackout ±${minutes} min.`,
        next: e,
      };
    }
  }
  const next = relevant.filter((e) => e.time >= nowMs).sort((a, b) => a.time - b.time)[0] ?? null;
  return { blocked: false, reason: null, next };
}
