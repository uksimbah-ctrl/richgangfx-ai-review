import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Calendar,
  Calculator,
  CandlestickChart,
  Crosshair,
  FlaskConical,
  History,
  LayoutDashboard,
  LineChart,
  Menu,
  Radar,
  Settings,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { advanceSignal, toSignal } from "@/lib/desk/engine";
import { explainSignal } from "@/lib/desk/explain";
import { runDesk } from "@/lib/desk/desk-run";
import { clampSettings, DEFAULT_SETTINGS, formatPrice, INSTRUMENTS } from "@/lib/desk/instruments";
import { clockInZone, dayKey } from "@/lib/desk/sessions";
import { INSTRUMENT_IDS, type InstrumentId, type JournalMark, type Settings as DeskSettings, type Signal } from "@/lib/desk/types";
import { getCalendar, getMarkets } from "@/lib/market/fns";
import { alertCopy } from "@/lib/alerts/copy";
import { getAlertKey } from "@/lib/alerts/fns";
import { syncAlertDesk } from "@/lib/alerts/client";
import type { BacktestReport } from "@/lib/desk/backtest";
import type { DeskView } from "./model";
import {
  BacktestScreen,
  CalendarScreen,
  HistoryScreen,
  InstrumentScreen,
  OverviewScreen,
  PerformanceScreen,
  RiskScreen,
  ScannerScreen,
  SettingsScreen,
  SignalsScreen,
  StructureScreen,
} from "./screens";

const STORAGE = "richgangfx-terminal-v1";

const NAV: { id: DeskView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "scanner", label: "Scanner", icon: Radar },
  { id: "XAUUSD", label: "XAUUSD", icon: Crosshair },
  { id: "US30", label: "US30", icon: CandlestickChart },
  { id: "GBPJPY", label: "GBPJPY", icon: CandlestickChart },
  { id: "NAS100", label: "NAS100", icon: CandlestickChart },
  { id: "signals", label: "Signals", icon: Radar },
  { id: "structure", label: "Structure", icon: CandlestickChart },
  { id: "calendar", label: "Calendar", icon: Calendar },
  { id: "risk", label: "Risk", icon: Calculator },
  { id: "backtest", label: "Backtest", icon: FlaskConical },
  { id: "performance", label: "Performance", icon: LineChart },
  { id: "history", label: "History", icon: History },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Terminal() {
  const [settings, setSettings] = useState<DeskSettings>(DEFAULT_SETTINGS);
  const [view, setView] = useState<DeskView>("overview");
  const [menu, setMenu] = useState(false);
  const [history, setHistory] = useState<Signal[]>([]);
  const [journal, setJournal] = useState<JournalMark[]>([]);
  const [backtests, setBacktests] = useState<BacktestReport[]>([]);
  const [ready, setReady] = useState(false);
  const [now, setNow] = useState<Date | null>(null);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          settings?: DeskSettings;
          history?: Signal[];
          journal?: JournalMark[];
          ruleset?: number;
        };
        const next = clampSettings(parsed.settings);
        setSettings(parsed.ruleset === 2 || next.minScore >= 85 ? next : { ...next, minScore: 85 });
        if (Array.isArray(parsed.history)) setHistory(parsed.history);
        if (Array.isArray(parsed.journal)) setJournal(parsed.journal);
      }
    } catch {
      /* keep defaults */
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    localStorage.setItem(STORAGE, JSON.stringify({ settings, history, journal, ruleset: 2 }));
  }, [ready, settings, history, journal]);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  const pairs = INSTRUMENT_IDS.filter((id) => settings.enabled[id]).map((id) => ({
    instrumentId: id,
    symbol: settings.symbols[id],
  }));

  const markets = useQuery({
    queryKey: ["markets", pairs.map((p) => `${p.instrumentId}:${p.symbol}`).join("|")],
    enabled: ready && pairs.length > 0,
    queryFn: () => getMarkets({ data: { pairs } }),
    refetchInterval: 60_000,
    staleTime: 15_000,
  });

  const calendar = useQuery({
    queryKey: ["calendar"],
    enabled: ready,
    queryFn: () => getCalendar(),
    refetchInterval: 15 * 60_000,
    staleTime: 5 * 60_000,
  });

  const minute = now ? Math.floor(now.getTime() / 60_000) : null;
  const desk = useMemo(() => {
    if (minute == null) return null;
    return runDesk({
      bundles: markets.data ?? [],
      settings,
      events: calendar.data && calendar.data.ok ? calendar.data.events : null,
      calendarOk: calendar.data?.ok === true,
      calendarError: calendar.data && !calendar.data.ok ? calendar.data.error : null,
      now: new Date(minute * 60_000),
      journal,
      issuedDays: history.map((s) => dayKey(new Date(s.createdAt), settings.timezone)),
    });
  }, [minute, markets.data, settings, calendar.data, journal, history]);

  useEffect(() => {
    if (!desk || !markets.data) return;
    setHistory((prev) => {
      let changed = false;
      const next = prev.map((sig) => {
        const bundle = markets.data?.find((b) => b.instrumentId === sig.instrumentId && b.ok);
        const candles = bundle && bundle.ok ? bundle.candles.M5 : [];
        const updated = advanceSignal(sig, candles, Date.now());
        if (updated.status !== sig.status || updated.entryAssumed !== sig.entryAssumed || updated.actionable !== sig.actionable) {
          changed = true;
        }
        return updated;
      });
      for (const row of desk.rows) {
        if (!row.confirmed) continue;
        const id = `${row.instrumentId}|${row.confirmed.setupId}|${row.confirmed.direction}|${row.confirmed.anchorTime}`;
        if (next.some((s) => s.id === id)) continue;
        const inside = row.confirmed.entry >= row.confirmed.entryZone[0] && row.confirmed.entry <= row.confirmed.entryZone[1];
        const sig = toSignal(row.instrumentId, row.confirmed, inside ? "ENTRY ZONE REACHED" : "CONFIRMED", Date.now());
        sig.explanation = explainSignal(sig);
        next.unshift(sig);
        changed = true;
      }
      return changed ? next.slice(0, 200) : prev;
    });
  }, [desk, markets.data]);

  useEffect(() => {
    if (!ready) return;
    if (!seen.current) {
      seen.current = new Set(history.map((s) => s.id));
      return;
    }
    for (const sig of history) {
      if (seen.current.has(sig.id)) continue;
      seen.current.add(sig.id);
      if (sig.status !== "CONFIRMED" && sig.status !== "ENTRY ZONE REACHED") continue;
      if (settings.sound) beep();
      if (settings.notifications && typeof Notification !== "undefined" && Notification.permission === "granted") {
        const copy = alertCopy({
          instrumentId: sig.instrumentId,
          direction: sig.direction,
          setupName: sig.setupName,
          score: sig.score,
          entryText: formatPrice(sig.instrumentId, sig.entry),
          inZone: sig.status === "ENTRY ZONE REACHED",
        });
        new Notification(copy.title, { body: copy.body, tag: sig.id });
      }
    }
  }, [history, ready, settings.notifications, settings.sound]);

  useEffect(() => {
    void getAlertKey().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const id = window.setTimeout(() => {
      void syncAlertDesk(settings, journal);
    }, 800);
    return () => window.clearTimeout(id);
  }, [ready, settings, journal]);

  const props = {
    settings,
    setSettings,
    rows: desk?.rows ?? [],
    bundles: markets.data ?? [],
    sessions: desk?.sessions ?? null,
    now,
    history,
    journal,
    setJournal,
    view,
    setView: (next: DeskView) => {
      setView(next);
      setMenu(false);
    },
    calendar: calendar.data ?? null,
    loading: markets.isFetching || calendar.isFetching,
    error: markets.error instanceof Error ? markets.error.message : null,
    refresh: () => {
      void markets.refetch();
      void calendar.refetch();
    },
    backtests,
    setBacktests,
  };

  const title = NAV.find((n) => n.id === view)?.label ?? "Desk";

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-bg">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs tracking-wide text-gold">RICHGANGFX AI</p>
            <h1 className="truncate text-base font-medium">Hybrid sniper desk</h1>
          </div>
          <div className="text-right">
            <p className="font-mono text-sm tabular-nums">{now ? clockInZone(now, settings.timezone) : "—"}</p>
            <p className="text-xs text-muted">{settings.timezone}</p>
          </div>
        </div>
        <div className="flex gap-2 px-4 pb-3">
          {(["scalping", "intraday", "hybrid"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setSettings({ ...settings, mode })}
              className={cn(
                "h-11 flex-1 rounded-full border text-sm capitalize",
                settings.mode === mode ? "border-gold bg-gold text-ink" : "border-line bg-elevated text-fg",
              )}
            >
              {mode}
            </button>
          ))}
        </div>
        <p className="px-4 pb-3 text-xs text-faint">
          Analysis only. No orders are sent. Quotes are delayed vendor prices ({INSTRUMENTS.XAUUSD.yahoo}, {INSTRUMENTS.US30.yahoo}, {INSTRUMENTS.GBPJPY.yahoo}, {INSTRUMENTS.NAS100.yahoo}), not your broker bid/ask.
        </p>
      </header>
      <div className="md:grid md:grid-cols-[220px_minmax(0,1fr)]">
        <nav className="sticky top-36 z-20 hidden max-h-[calc(100dvh-9rem)] self-start overflow-y-auto border-r border-line md:block">
          <ul className="flex flex-col gap-1 p-3">
            {NAV.map((item) => (
              <li key={item.id}>
                <NavButton item={item} active={view === item.id} onClick={() => setView(item.id)} />
              </li>
            ))}
          </ul>
        </nav>
        <main className="px-4 py-4 pb-28 md:pb-10">
          <h2 className="mb-4 text-2xl font-medium tracking-tight">{title}</h2>
          {view === "overview" ? <OverviewScreen {...props} /> : null}
          {view === "scanner" ? <ScannerScreen {...props} /> : null}
          {view === "signals" ? <SignalsScreen {...props} /> : null}
          {view === "structure" ? <StructureScreen {...props} /> : null}
          {view === "calendar" ? <CalendarScreen {...props} /> : null}
          {view === "risk" ? <RiskScreen {...props} /> : null}
          {view === "backtest" ? <BacktestScreen {...props} /> : null}
          {view === "performance" ? <PerformanceScreen {...props} /> : null}
          {view === "history" ? <HistoryScreen {...props} /> : null}
          {view === "settings" ? <SettingsScreen {...props} /> : null}
          {isInstrument(view) ? <InstrumentScreen id={view} {...props} /> : null}
        </main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface md:hidden">
        <ul className="grid grid-cols-4">
          <li>
            <BottomItem label="Desk" active={view === "overview"} onClick={() => setView("overview")} icon={LayoutDashboard} />
          </li>
          <li>
            <BottomItem label="Scan" active={view === "scanner"} onClick={() => setView("scanner")} icon={Radar} />
          </li>
          <li>
            <BottomItem label="Signals" active={view === "signals"} onClick={() => setView("signals")} icon={Crosshair} />
          </li>
          <li>
            <BottomItem label="More" active={menu} onClick={() => setMenu(true)} icon={Menu} />
          </li>
        </ul>
      </nav>
      {menu ? (
        <div className="fixed inset-0 z-40 bg-bg md:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <p className="text-sm font-medium">Sections</p>
            <button type="button" className="inline-flex size-11 items-center justify-center" onClick={() => setMenu(false)} aria-label="Close menu">
              <X className="size-5" />
            </button>
          </div>
          <ul className="flex flex-col gap-1 px-3">
            {NAV.map((item) => (
              <li key={item.id}>
                <NavButton item={item} active={view === item.id} onClick={() => props.setView(item.id)} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function NavButton({
  item,
  active,
  onClick,
}: {
  item: (typeof NAV)[number];
  active: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm",
        active ? "bg-elevated text-gold" : "text-fg",
      )}
    >
      <Icon className="size-4 shrink-0" />
      {item.label}
    </button>
  );
}

function BottomItem({
  label,
  active,
  onClick,
  icon: Icon,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  icon: typeof LayoutDashboard;
}) {
  return (
    <button type="button" onClick={onClick} className={cn("flex h-16 w-full flex-col items-center justify-center gap-1 text-xs", active ? "text-gold" : "text-muted")}>
      <Icon className="size-5" />
      {label}
    </button>
  );
}

function isInstrument(view: DeskView): view is InstrumentId {
  return view === "XAUUSD" || view === "US30" || view === "GBPJPY" || view === "NAS100";
}

function beep() {
  const ctx = new AudioContext();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = 740;
  gain.gain.value = 0.04;
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.12);
  osc.onended = () => void ctx.close();
}
