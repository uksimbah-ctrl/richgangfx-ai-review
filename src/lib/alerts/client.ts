import { previewPathPrefix } from "@/lib/preview-path-prefix";
import { getAlertKey, removeAlertDevice, saveAlertDevice, syncAlertDevice } from "@/lib/alerts/fns";
import type { JournalMark, Settings } from "@/lib/desk/types";

function marks(journal: JournalMark[]) {
  return journal.slice(0, 40).map(({ signalId, instrumentId, direction, result, markedAt }) => ({
    signalId,
    instrumentId,
    direction,
    result,
    markedAt,
  }));
}

export const ALERT_ENDPOINT_KEY = "richgangfx-alert-endpoint";

const IOS_HINT = " On iPhone, add RICHGANGFX AI to your Home Screen, open it from that icon, and allow notifications. A closed Safari tab cannot receive them.";

function scope() {
  const prefix = previewPathPrefix(window.location.hostname, window.location.pathname) ?? "";
  return { script: `${prefix}/sw.js`, scope: `${prefix}/` };
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function iosClosedHint(): string {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone ? IOS_HINT : "";
}

export async function enableBackgroundAlerts(
  settings: Settings,
  journal: JournalMark[],
): Promise<{ ok: true; note: string } | { ok: false; error: string }> {
  if (!window.isSecureContext) {
    return { ok: false, error: "Alerts after you leave need a secure connection." };
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
    return { ok: false, error: `This browser cannot deliver alerts after the app is closed.${IOS_HINT}` };
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, error: `Notification permission was not granted.${iosClosedHint()}` };
  }
  const { script, scope: swScope } = scope();
  const registration = await navigator.serviceWorker.register(script, { scope: swScope, updateViaCache: "none" });
  await navigator.serviceWorker.ready;
  const { publicKey } = await getAlertKey();
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    }));
  const json = subscription.toJSON();
  if (!subscription.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    return { ok: false, error: "The browser did not return a push subscription." };
  }
  localStorage.setItem(ALERT_ENDPOINT_KEY, subscription.endpoint);
  const saved = await saveAlertDevice({
    data: {
      endpoint: subscription.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      settings,
      journal: marks(journal),
    },
  });
  if (!saved.ok) {
    localStorage.removeItem(ALERT_ENDPOINT_KEY);
    return { ok: false, error: `${saved.error}${iosClosedHint()}` };
  }
  return { ok: true, note: `${saved.note}${iosClosedHint()}` };
}

export async function disableBackgroundAlerts(): Promise<void> {
  const { scope: swScope } = scope();
  let endpoint = localStorage.getItem(ALERT_ENDPOINT_KEY);
  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.getRegistration(swScope).catch(() => undefined);
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription?.endpoint) endpoint = subscription.endpoint;
    await subscription?.unsubscribe().catch(() => undefined);
  }
  if (endpoint) {
    await removeAlertDevice({ data: { endpoint } }).catch(() => undefined);
  }
  localStorage.removeItem(ALERT_ENDPOINT_KEY);
}

export async function syncAlertDesk(settings: Settings, journal: JournalMark[]): Promise<void> {
  const endpoint = localStorage.getItem(ALERT_ENDPOINT_KEY);
  if (!endpoint || !settings.notifications) return;
  await syncAlertDevice({ data: { endpoint, settings, journal: marks(journal) } }).catch(() => undefined);
}

export function deviceIsArmed(): boolean {
  return Boolean(localStorage.getItem(ALERT_ENDPOINT_KEY));
}
