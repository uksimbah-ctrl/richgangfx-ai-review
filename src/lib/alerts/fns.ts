import { createServerFn } from "@tanstack/react-start";
import { clampSettings } from "../desk/instruments.ts";
import type { Settings } from "../desk/types.ts";

export const getAlertKey = createServerFn({ method: "GET" }).handler(async () => {
  const { alertPublicKey, armWatcher } = await import("./scan.server.ts");
  armWatcher();
  return alertPublicKey();
});

export const saveAlertDevice = createServerFn({ method: "POST" })
  .validator((input: { endpoint: string; p256dh: string; auth: string; settings: Settings; journal: unknown }) => {
    if (!input || typeof input.endpoint !== "string" || typeof input.p256dh !== "string" || typeof input.auth !== "string") {
      throw new Error("Missing push subscription");
    }
    return {
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      settings: clampSettings(input.settings),
      journal: input.journal,
    };
  })
  .handler(async ({ data }) => {
    const { saveDevice } = await import("./scan.server.ts");
    return saveDevice(data);
  });

export const syncAlertDevice = createServerFn({ method: "POST" })
  .validator((input: { endpoint: string; settings: Settings; journal: unknown }) => {
    if (!input || typeof input.endpoint !== "string") throw new Error("Missing device");
    return { endpoint: input.endpoint, settings: clampSettings(input.settings), journal: input.journal };
  })
  .handler(async ({ data }) => {
    const { touchDevice } = await import("./scan.server.ts");
    return touchDevice(data);
  });

export const removeAlertDevice = createServerFn({ method: "POST" })
  .validator((input: { endpoint: string }) => {
    if (!input || typeof input.endpoint !== "string") throw new Error("Missing device");
    return { endpoint: input.endpoint };
  })
  .handler(async ({ data }) => {
    const { dropDevice } = await import("./scan.server.ts");
    return dropDevice(data.endpoint);
  });
