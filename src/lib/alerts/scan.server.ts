import { getSql, type Sql } from "@/lib/db";
import { ALERTS_ARMED, alertCopy, freshIds, signalKey } from "./copy.ts";
import { runDesk } from "../desk/desk-run.ts";
import { clampSettings, formatPrice } from "../desk/instruments.ts";
import { dayKey } from "../desk/sessions.ts";
import { INSTRUMENT_IDS, SETUP_NAMES, type Direction, type InstrumentId, type JournalMark, type Settings } from "../desk/types.ts";
import { loadCalendar, loadMarkets } from "../market/yahoo.server.ts";

const SUBJECT = "mailto:desk@richgangfx.ai";
const SCAN_GAP_MS = 45_000;

type WebPush = {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  generateVAPIDKeys(): { publicKey: string; privateKey: string };
  sendNotification(
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
  ): Promise<unknown>;
};

type DeviceRow = {
  endpoint: string;
  p256dh: string;
  auth_secret: string;
  settings_json: string;
  journal_json: string;
  welcomed: boolean | string | number;
};

type SentRow = { endpoint: string; signal_id: string; sent_at: string | Date };

export type AlertMark = {
  signalId: string;
  instrumentId: InstrumentId;
  direction: Direction;
  result: "win" | "loss" | "be" | "open";
  markedAt: number;
};

type ScanResult = { devices: number; sent: number; note: string };

const g = globalThis as typeof globalThis & {
  __rgxWatch?: ReturnType<typeof setInterval>;
  __rgxScanning?: boolean;
  __rgxLastScan?: number;
  __rgxLastResult?: ScanResult;
};

const RESULTS = new Set(["win", "loss", "be", "open"]);

export function watchAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  const auth = request.headers.get("authorization");
  if (secret && auth === `Bearer ${secret}`) return true;
  return request.headers.get("x-vercel-cron") === "1";
}

export function armWatcher(): void {
  if (process.env.VERCEL) return;
  if (g.__rgxWatch) return;
  const timer = setInterval(() => {
    void scanAndNotify().catch((err) => {
      console.error("[alerts]", err instanceof Error ? err.message : "scan failed");
    });
  }, 60_000);
  timer.unref?.();
  g.__rgxWatch = timer;
}

export function cleanEndpoint(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Push endpoint is not a URL");
  }
  if (url.protocol !== "https:") throw new Error("Push endpoint must be https");
  if (url.href.length > 2000) throw new Error("Push endpoint is too long");
  return url.href;
}

function cleanKey(raw: string, label: string): string {
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(raw)) throw new Error(`${label} is not a push key`);
  return raw;
}

export function cleanMarks(raw: unknown): AlertMark[] {
  if (!Array.isArray(raw)) return [];
  const out: AlertMark[] = [];
  for (const item of raw.slice(0, 40)) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (!(INSTRUMENT_IDS as string[]).includes(String(m.instrumentId))) continue;
    if (m.direction !== "BUY" && m.direction !== "SELL") continue;
    if (typeof m.result !== "string" || !RESULTS.has(m.result)) continue;
    if (typeof m.markedAt !== "number" || !Number.isFinite(m.markedAt)) continue;
    out.push({
      signalId: typeof m.signalId === "string" ? m.signalId.slice(0, 120) : "",
      instrumentId: m.instrumentId as InstrumentId,
      direction: m.direction,
      result: m.result as AlertMark["result"],
      markedAt: m.markedAt,
    });
  }
  return out;
}

function asMarks(json: string): JournalMark[] {
  try {
    return cleanMarks(JSON.parse(json)).map((m) => ({ ...m, note: "" }));
  } catch {
    return [];
  }
}

function asSettings(json: string): Settings {
  try {
    return clampSettings(JSON.parse(json) as Settings);
  } catch {
    return clampSettings(null);
  }
}

function isWelcomed(v: DeviceRow["welcomed"]): boolean {
  return v === true || v === "t" || v === "true" || v === 1;
}

async function webPush(): Promise<WebPush> {
  const mod = (await import("web-push")) as { default?: WebPush } & WebPush;
  return mod.default ?? mod;
}

async function keys(sql: Sql): Promise<{ publicKey: string; privateKey: string }> {
  const rows = await sql<{ public_key: string; private_key: string }>`select public_key, private_key from alert_keys where id = 1`;
  if (rows[0]?.public_key && rows[0]?.private_key) {
    return { publicKey: rows[0].public_key, privateKey: rows[0].private_key };
  }
  const wp = await webPush();
  const made = wp.generateVAPIDKeys();
  await sql`
    insert into alert_keys (id, public_key, private_key)
    values (1, ${made.publicKey}, ${made.privateKey})
    on conflict (id) do nothing
  `;
  const again = await sql<{ public_key: string; private_key: string }>`select public_key, private_key from alert_keys where id = 1`;
  const row = again[0];
  if (!row) throw new Error("Could not store the alert key");
  return { publicKey: row.public_key, privateKey: row.private_key };
}

export async function alertPublicKey(): Promise<{ publicKey: string }> {
  const sql = await getSql();
  const pair = await keys(sql);
  return { publicKey: pair.publicKey };
}

async function deliver(
  wp: WebPush,
  pair: { publicKey: string; privateKey: string },
  device: { endpoint: string; p256dh: string; auth_secret: string },
  payload: { title: string; body: string; tag: string },
): Promise<"ok" | "gone" | "fail"> {
  wp.setVapidDetails(SUBJECT, pair.publicKey, pair.privateKey);
  try {
    await wp.sendNotification(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth_secret } },
      JSON.stringify(payload),
    );
    return "ok";
  } catch (err) {
    const status = typeof err === "object" && err && "statusCode" in err ? Number((err as { statusCode?: number }).statusCode) : 0;
    if (status === 404 || status === 410) return "gone";
    return "fail";
  }
}

export async function saveDevice(input: {
  endpoint: string;
  p256dh: string;
  auth: string;
  settings: Settings;
  journal: unknown;
}): Promise<{ ok: true; note: string } | { ok: false; error: string }> {
  const endpoint = cleanEndpoint(input.endpoint);
  const p256dh = cleanKey(input.p256dh, "p256dh");
  const auth = cleanKey(input.auth, "auth");
  const settings = clampSettings(input.settings);
  const marks = cleanMarks(input.journal);
  const sql = await getSql();
  const existing = await sql<{ welcomed: DeviceRow["welcomed"] }>`select welcomed from alert_devices where endpoint = ${endpoint}`;
  const welcomed = existing[0] ? isWelcomed(existing[0].welcomed) : false;
  await sql`
    insert into alert_devices (endpoint, p256dh, auth_secret, settings_json, journal_json, welcomed, updated_at)
    values (${endpoint}, ${p256dh}, ${auth}, ${JSON.stringify(settings)}, ${JSON.stringify(marks)}, ${welcomed}, now())
    on conflict (endpoint) do update set
      p256dh = excluded.p256dh,
      auth_secret = excluded.auth_secret,
      settings_json = excluded.settings_json,
      journal_json = excluded.journal_json,
      updated_at = now()
  `;
  armWatcher();
  if (welcomed) {
    void scanAndNotify({ force: true });
    return { ok: true, note: "This device is already registered. The desk keeps scanning after you leave." };
  }
  const pair = await keys(sql);
  const wp = await webPush();
  const sent = await deliver(wp, pair, { endpoint, p256dh, auth_secret: auth }, ALERTS_ARMED);
  if (sent === "gone") {
    await sql`delete from alert_devices where endpoint = ${endpoint}`;
    return { ok: false, error: "This browser rejected the alert subscription. On iPhone, add the app to your Home Screen and allow notifications there." };
  }
  if (sent === "ok") {
    await sql`update alert_devices set welcomed = true where endpoint = ${endpoint}`;
  }
  void scanAndNotify({ force: true });
  return {
    ok: true,
    note:
      sent === "ok"
        ? "Alerts are on. You can leave — a message is sent only when a setup confirms."
        : "This device is registered. The first confirmation message could not be delivered yet. The desk will try again when a setup confirms.",
  };
}

export async function touchDevice(input: { endpoint: string; settings: Settings; journal: unknown }): Promise<{ ok: true } | { ok: false; error: string }> {
  const endpoint = cleanEndpoint(input.endpoint);
  const settings = clampSettings(input.settings);
  const marks = cleanMarks(input.journal);
  const sql = await getSql();
  const rows = await sql<{ endpoint: string }>`
    update alert_devices
    set settings_json = ${JSON.stringify(settings)}, journal_json = ${JSON.stringify(marks)}, updated_at = now()
    where endpoint = ${endpoint}
    returning endpoint
  `;
  if (!rows.length) return { ok: false, error: "This device is not registered." };
  return { ok: true };
}

export async function dropDevice(endpointRaw: string): Promise<{ ok: true }> {
  const endpoint = cleanEndpoint(endpointRaw);
  const sql = await getSql();
  await sql`delete from alert_sent where endpoint = ${endpoint}`;
  await sql`delete from alert_devices where endpoint = ${endpoint}`;
  return { ok: true };
}

export async function scanAndNotify(opts?: { force?: boolean }): Promise<ScanResult> {
  if (g.__rgxScanning) return g.__rgxLastResult ?? { devices: 0, sent: 0, note: "Scan already running." };
  const nowMs = Date.now();
  if (!opts?.force && g.__rgxLastScan && nowMs - g.__rgxLastScan < SCAN_GAP_MS) {
    return g.__rgxLastResult ?? { devices: 0, sent: 0, note: "Scan skipped — too soon." };
  }
  g.__rgxScanning = true;
  g.__rgxLastScan = nowMs;
  try {
    const result = await scanBody();
    g.__rgxLastResult = result;
    return result;
  } catch (err) {
    const result = { devices: 0, sent: 0, note: err instanceof Error ? err.message : "Scan failed." };
    g.__rgxLastResult = result;
    return result;
  } finally {
    g.__rgxScanning = false;
  }
}

async function scanBody(): Promise<ScanResult> {
  const sql = await getSql();
  const devices = await sql<DeviceRow>`
    select endpoint, p256dh, auth_secret, settings_json, journal_json, welcomed from alert_devices
  `;
  if (!devices.length) return { devices: 0, sent: 0, note: "No devices registered." };
  await sql`delete from alert_sent where sent_at < now() - interval '14 days'`;
  const sentRows = await sql<SentRow>`
    select endpoint, signal_id, sent_at from alert_sent where sent_at > now() - interval '3 days'
  `;
  const sentByDevice = new Map<string, Set<string>>();
  const recentByDevice = new Map<string, SentRow[]>();
  for (const row of sentRows) {
    const set = sentByDevice.get(row.endpoint) ?? new Set<string>();
    set.add(row.signal_id);
    sentByDevice.set(row.endpoint, set);
    const list = recentByDevice.get(row.endpoint) ?? [];
    list.push(row);
    recentByDevice.set(row.endpoint, list);
  }

  const parsed = devices.map((device) => ({ device, settings: asSettings(device.settings_json), journal: asMarks(device.journal_json) }));
  const pairs = new Map<string, { instrumentId: InstrumentId; symbol: string }>();
  for (const item of parsed) {
    for (const id of INSTRUMENT_IDS) {
      if (!item.settings.enabled[id]) continue;
      const symbol = item.settings.symbols[id];
      pairs.set(`${id}:${symbol}`, { instrumentId: id, symbol });
    }
  }
  if (!pairs.size) return { devices: devices.length, sent: 0, note: "Every registered desk has its instruments turned off." };

  const [bundles, calendar] = await Promise.all([loadMarkets([...pairs.values()]), loadCalendar()]);
  const events = calendar.ok ? calendar.events : null;
  const pair = await keys(sql);
  const wp = await webPush();
  let sent = 0;
  const now = new Date();

  for (const item of parsed) {
    const mine = bundles.filter((b) => item.settings.enabled[b.instrumentId] && b.symbol === item.settings.symbols[b.instrumentId]);
    const issuedDays = (recentByDevice.get(item.device.endpoint) ?? []).map((row) =>
      dayKey(new Date(row.sent_at), item.settings.timezone),
    );
    const desk = runDesk({
      bundles: mine,
      settings: item.settings,
      events,
      calendarOk: calendar.ok,
      calendarError: calendar.ok ? null : calendar.error,
      now,
      journal: item.journal,
      issuedDays,
    });
    const found = desk.rows.flatMap((row) => {
      if (!row.confirmed) return [];
      const id = signalKey(row.instrumentId, row.confirmed.setupId, row.confirmed.direction, row.confirmed.anchorTime);
      const inZone = row.confirmed.entry >= row.confirmed.entryZone[0] && row.confirmed.entry <= row.confirmed.entryZone[1];
      const copy = alertCopy({
        instrumentId: row.instrumentId,
        direction: row.confirmed.direction,
        setupName: SETUP_NAMES[row.confirmed.setupId],
        score: row.confirmed.breakdown.total,
        entryText: formatPrice(row.instrumentId, row.confirmed.entry),
        inZone,
      });
      return [{ id, copy }];
    });
    const due = freshIds(
      found.map((f) => f.id),
      sentByDevice.get(item.device.endpoint) ?? new Set(),
    );
    for (const id of due) {
      const hit = found.find((f) => f.id === id);
      if (!hit) continue;
      const status = await deliver(wp, pair, item.device, { ...hit.copy, tag: id });
      if (status === "gone") {
        await sql`delete from alert_sent where endpoint = ${item.device.endpoint}`;
        await sql`delete from alert_devices where endpoint = ${item.device.endpoint}`;
        break;
      }
      if (status !== "ok") continue;
      await sql`
        insert into alert_sent (endpoint, signal_id) values (${item.device.endpoint}, ${id})
        on conflict (endpoint, signal_id) do nothing
      `;
      sent += 1;
    }
  }
  return { devices: devices.length, sent, note: sent ? `Sent ${sent} alert${sent === 1 ? "" : "s"}.` : "No new confirmed setup." };
}
