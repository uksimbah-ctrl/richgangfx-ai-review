import { useEffect, useState } from "react";
import { deviceIsArmed, disableBackgroundAlerts, enableBackgroundAlerts } from "@/lib/alerts/client";
import type { JournalMark, Settings } from "@/lib/desk/types";

export function AlertSwitch({
  settings,
  journal,
  on,
  set,
}: {
  settings: Settings;
  journal: JournalMark[];
  on: boolean;
  set: (on: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    setArmed(deviceIsArmed());
  }, [on]);

  return (
    <div className="rounded-lg border border-line bg-elevated px-3 py-3">
      <button
        type="button"
        aria-pressed={on}
        disabled={busy}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          void (async () => {
            try {
              if (on) {
                await disableBackgroundAlerts();
                set(false);
                setArmed(false);
                setBad(false);
                setNote("Closed-app alerts are off.");
                return;
              }
              const result = await enableBackgroundAlerts(settings, journal);
              if (!result.ok) {
                set(false);
                setBad(true);
                setNote(result.error);
                return;
              }
              set(true);
              setArmed(true);
              setBad(false);
              setNote(result.note);
            } catch (err) {
              set(false);
              setBad(true);
              setNote(err instanceof Error ? err.message : "Could not turn alerts on.");
            } finally {
              setBusy(false);
            }
          })();
        }}
        className="flex h-11 w-full items-center justify-between text-left text-sm"
      >
        <span>Alert me when a setup confirms</span>
        <span className={on ? "text-bull" : "text-muted"}>{busy ? "…" : on ? "On" : "Off"}</span>
      </button>
      <p className="text-xs text-faint">
        The desk keeps scanning after you leave. A phone message is sent only for a confirmed setup, never for a developing idea.
        {on && !armed ? " This browser is not registered yet — turn alerts off and on once." : ""}
      </p>
      {note ? <p className={bad ? "mt-2 text-xs text-bear" : "mt-2 text-xs text-muted"}>{note}</p> : null}
    </div>
  );
}
