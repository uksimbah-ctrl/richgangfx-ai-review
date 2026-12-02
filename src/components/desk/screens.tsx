import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Line, LineChart, ResponsiveContainer, YAxis } from "recharts";
import { CandleChart } from "./chart";
import { CHART } from "./palette";
import { toChart } from "./chart-data";
import { Field, inputClass, Panel, Pill } from "./bits";
import { SignalCard, WaitBanner, chip, toLiveSignal } from "./ui-shared";
import type { DeskProps } from "./model";
import { buildModel, type SeriesModel } from "@/lib/desk/market-structure";
import { formatPrice, INSTRUMENTS } from "@/lib/desk/instruments";
import { positionSize } from "@/lib/desk/risk";
import { runBacktest, type BacktestReport } from "@/lib/desk/backtest";
import { formatInZone } from "@/lib/desk/sessions";
import { getBacktestHistory } from "@/lib/market/fns";
import { AlertSwitch } from "./alerts-ui";
import type { DeskRow } from "@/lib/desk/desk-run";
import type { InstrumentId, Timeframe } from "@/lib/desk/types";
import { INSTRUMENT_IDS, SETUP_NAMES } from "@/lib/desk/types";

const TFS: Timeframe[] = ["M1", "M5", "M15", "H1", "H4", "D1"];

export function OverviewScreen(props: DeskProps) {
  const ranked = props.rows
    .filter((r) => r.confirmed)
    .sort((a, b) => (b.confirmed?.breakdown.total ?? 0) - (a.confirmed?.breakdown.total ?? 0));
  return (
    <div className="flex flex-col gap-4">
      <StatusRow {...props} />
      {ranked[0]?.confirmed ? <SignalCard sig={toLiveSignal(ranked[0])} onOpen={() => props.setView("signals")} /> : <WaitBanner />}
      <div className="grid gap-3 md:grid-cols-2">
        {props.rows.map((row) => (
          <button
            key={row.instrumentId}
            type="button"
            onClick={() => props.setView(row.instrumentId)}
            className="rounded-3xl border border-line bg-surface p-4 text-left"
          >
            <InstrumentSummary row={row} />
          </button>
        ))}
      </div>
      <SessionStrip {...props} />
    </div>
  );
}

export function ScannerScreen(props: DeskProps) {
  const ranked = props.rows
    .filter((r) => r.confirmed)
    .sort((a, b) => (b.confirmed?.breakdown.total ?? 0) - (a.confirmed?.breakdown.total ?? 0));
  const developing = props.rows.flatMap((r) => r.developing.map((c) => ({ id: r.instrumentId, c }))).slice(0, 6);
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Ranked opportunities">{ranked.length === 0 ? <WaitBanner /> : ranked.map((row, index) => (
        <div key={row.instrumentId} className="mb-3">
          <p className="mb-2 text-xs text-muted">{["Best", "Second", "Third"][index] ?? "Also"}</p>
          <SignalCard sig={toLiveSignal(row)} onOpen={() => props.setView(row.instrumentId)} />
        </div>
      ))}</Panel>
      <Panel title="Developing — not confirmed">
        {developing.length === 0 ? (
          <p className="text-sm text-muted">No setup is partially qualified.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {developing.map(({ id, c }, i) => (
              <li key={`${id}-${c.style}-${c.setupId}-${c.direction}-${i}`} className="rounded-2xl border border-line bg-elevated p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-fg">{id} {c.direction}</p>
                  <Pill tone="gold">{c.breakdown.total}/100</Pill>
                </div>
                <p className="mt-1 text-sm text-muted">{SETUP_NAMES[c.setupId]} · {c.style}</p>
                {c.gates[0] ? <p className="mt-2 text-xs text-bear">{c.gates[0]}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="All four markets">
        <ul className="flex flex-col gap-3">
          {props.rows.map((row) => (
            <li key={row.instrumentId} className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium text-fg">{row.instrumentId}</p>
                <p className="text-sm text-muted">{row.disabled ? "Disabled" : row.condition}</p>
              </div>
              <Pill tone={row.confirmed ? "bull" : "neutral"}>{row.confirmed ? "Confirmed" : row.developing.length ? "Developing" : "No setup"}</Pill>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

export function InstrumentScreen({ id, ...props }: DeskProps & { id: InstrumentId }) {
  const row = props.rows.find((r) => r.instrumentId === id);
  const bundle = props.bundles.find((b) => b.instrumentId === id);
  const [tf, setTf] = useState<Timeframe>("M15");
  const [flags, setFlags] = useState({ ema: true, vwap: true, structure: true, zones: false, levels: true, trade: true });
  const candles = bundle && bundle.ok ? bundle.candles[tf] : [];
  const daily = bundle && bundle.ok ? bundle.candles.D1 : [];
  const built = useMemo(() => (candles.length > 30 ? buildModel(candles, daily) : null), [candles, daily]);
  if (!row) return null;
  const chart = built ? toChart(built, { ...flags, signal: row.confirmed ? toLiveSignal(row) : null }) : null;
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <InstrumentSummary row={row} />
        <p className="mt-3 text-xs text-faint">{INSTRUMENTS[id].proxyNote}</p>
        <p className="mt-1 text-xs text-faint">{row.quality.sourceLabel}</p>
      </Panel>
      <div className="flex flex-wrap gap-2">
        {TFS.map((item) => (
          <button key={item} type="button" className={chip(tf === item)} onClick={() => setTf(item)}>{item}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(flags) as (keyof typeof flags)[]).map((key) => (
          <button key={key} type="button" className={chip(flags[key])} onClick={() => setFlags({ ...flags, [key]: !flags[key] })}>
            {key}
          </button>
        ))}
      </div>
      {chart ? <CandleChart {...chart} /> : <Panel><p className="text-sm text-muted">{props.loading ? "Loading candles…" : "No candles for this timeframe."}</p></Panel>}
      {built ? <Reads model={built} /> : null}
      {row.confirmed ? <SignalCard sig={toLiveSignal(row)} onOpen={() => props.setView("signals")} /> : <WaitBanner />}
      {row.blocked.length ? (
        <Panel title="Why confirmation is held">
          <ul className="flex flex-col gap-1 text-sm text-muted">{row.blocked.map((b) => <li key={b}>{b}</li>)}</ul>
        </Panel>
      ) : null}
      <p className="text-xs text-faint">{row.newsNote}</p>
    </div>
  );
}

export function SignalsScreen(props: DeskProps) {
  const [instrument, setInstrument] = useState<string>("all");
  const [setup, setSetup] = useState("all");
  const [style, setStyle] = useState("all");
  const live = props.rows.filter((r) => r.confirmed).map(toLiveSignal);
  const merged = [...live, ...props.history.filter((h) => !live.some((s) => s.id === h.id))];
  const filtered = merged.filter((s) => (instrument === "all" || s.instrumentId === instrument) && (setup === "all" || s.setupId === setup) && (style === "all" || s.style === style));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2 md:grid-cols-3">
        <select className={inputClass} value={instrument} onChange={(e) => setInstrument(e.target.value)}>
          <option value="all">All instruments</option>
          {INSTRUMENT_IDS.map((id) => <option key={id}>{id}</option>)}
        </select>
        <select className={inputClass} value={setup} onChange={(e) => setSetup(e.target.value)}>
          <option value="all">All setups</option>
          {Object.entries(SETUP_NAMES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
        <select className={inputClass} value={style} onChange={(e) => setStyle(e.target.value)}>
          <option value="all">Both styles</option>
          <option value="scalping">Scalping</option>
          <option value="intraday">Intraday</option>
        </select>
      </div>
      {filtered.length === 0 ? <WaitBanner /> : filtered.map((sig) => <SignalCard key={sig.id} sig={sig} />)}
    </div>
  );
}

export function StructureScreen(props: DeskProps) {
  const [id, setId] = useState<InstrumentId>("XAUUSD");
  const [tf, setTf] = useState<Timeframe>("M15");
  const bundle = props.bundles.find((b) => b.instrumentId === id);
  const candles = bundle && bundle.ok ? bundle.candles[tf] : [];
  const daily = bundle && bundle.ok ? bundle.candles.D1 : [];
  const model = useMemo(() => (candles.length > 30 ? buildModel(candles, daily) : null), [candles, daily]);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {INSTRUMENT_IDS.map((item) => <button key={item} type="button" className={chip(item === id)} onClick={() => setId(item)}>{item}</button>)}
      </div>
      <div className="flex flex-wrap gap-2">
        {TFS.map((item) => <button key={item} type="button" className={chip(item === tf)} onClick={() => setTf(item)}>{item}</button>)}
      </div>
      {model ? (
        <>
          <CandleChart {...toChart(model, { ema: true, vwap: false, structure: true, zones: true, levels: true, trade: false, signal: null })} />
          <div className="grid gap-3 md:grid-cols-2">
            <Panel title="Recent structure">
              <ul className="flex flex-col gap-2 text-sm">
                {model.events.slice(-8).reverse().map((e) => (
                  <li key={`${e.type}${e.time}${e.direction}`} className="text-muted">
                    <span className={e.direction === "bull" ? "text-bull" : "text-bear"}>{e.type} {e.direction}</span> {formatInZone(new Date(e.time * 1000), props.settings.timezone)}
                  </li>
                ))}
                {model.events.length === 0 ? <li className="text-muted">No BOS, CHOCH, or MSS in this window.</li> : null}
              </ul>
            </Panel>
            <Panel title="Levels">
              <p className="text-sm text-muted">PDH {fmt(id, model.levels.pdh)} · PDL {fmt(id, model.levels.pdl)}</p>
              <p className="mt-1 text-sm text-muted">PWH {fmt(id, model.levels.pwh)} · PWL {fmt(id, model.levels.pwl)}</p>
              <p className="mt-2 text-xs text-faint">Unmitigated zones: {model.zones.filter((z) => z.mitigatedIndex == null).length}. Causal sweeps: {model.sweeps.length}.</p>
            </Panel>
          </div>
        </>
      ) : <Panel><p className="text-sm text-muted">Structure needs a loaded candle series.</p></Panel>}
    </div>
  );
}

export function CalendarScreen(props: DeskProps) {
  const cal = props.calendar;
  if (!cal) return <Panel title="Economic calendar">{props.loading ? "Loading…" : "Calendar not requested yet."}</Panel>;
  if (!cal.ok) return <Panel title="Economic calendar"><p className="text-sm text-bear">News filter unavailable. {cal.error}</p><p className="mt-2 text-xs text-faint">No events were invented.</p></Panel>;
  const now = props.now?.getTime() ?? Date.now();
  const rows = cal.events.filter((e) => ["USD", "GBP", "JPY"].includes(e.country) && (e.impact === "High" || e.impact === "Medium"));
  return (
    <Panel title="USD, GBP, JPY" action={<span className="text-xs text-faint">{cal.source}</span>}>
      <ul className="flex flex-col gap-3">
        {rows.map((e) => {
          const mins = Math.round((e.time - now) / 60000);
          return (
            <li key={`${e.time}${e.title}${e.country}`} className="flex items-start justify-between gap-3 border-b border-line pb-3 last:border-0">
              <div>
                <p className="text-sm text-fg">{e.country} · {e.title}</p>
                <p className="text-xs text-muted">{formatInZone(new Date(e.time), props.settings.timezone)} · {mins >= 0 ? `in ${mins} min` : `${Math.abs(mins)} min ago`}</p>
                <p className="text-xs text-faint">Forecast {e.forecast || "—"} · Previous {e.previous || "—"}</p>
              </div>
              <Pill tone={e.impact === "High" ? "bear" : "gold"}>{e.impact}</Pill>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function RiskScreen(props: DeskProps) {
  const seed = props.rows.find((r) => r.confirmed);
  const [id, setId] = useState<InstrumentId>(seed?.instrumentId ?? "XAUUSD");
  const [entry, setEntry] = useState(seed?.confirmed?.entry ?? 0);
  const [stop, setStop] = useState(seed?.confirmed?.stop ?? 0);
  const [tp1, setTp1] = useState(seed?.confirmed?.tp1 ?? 0);
  const [tp2, setTp2] = useState(seed?.confirmed?.tp2 ?? 0);
  const [tp3, setTp3] = useState(seed?.confirmed?.tp3 ?? 0);
  const spec = props.settings.contracts[id];
  const sized = positionSize({
    balance: props.settings.balance,
    riskPct: props.settings.riskPct,
    entry, stop,
    targets: [tp1, tp2, tp3].filter((n) => n > 0),
    tickSize: spec.tickSize,
    tickValue: spec.tickValue,
    currency: props.settings.accountCurrency,
  });
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Position size">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Instrument">
            <select className={inputClass} value={id} onChange={(e) => setId(e.target.value as InstrumentId)}>
              {INSTRUMENT_IDS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </Field>
          <Num label="Entry" value={entry} set={setEntry} />
          <Num label="Stop" value={stop} set={setStop} />
          <Num label="TP1" value={tp1} set={setTp1} />
          <Num label="TP2" value={tp2} set={setTp2} />
          <Num label="TP3" value={tp3} set={setTp3} />
        </div>
        <button type="button" className="mt-3 h-11 rounded-lg border border-line px-3 text-sm" onClick={() => {
          const row = props.rows.find((r) => r.instrumentId === id && r.confirmed);
          if (!row?.confirmed) return;
          setEntry(row.confirmed.entry); setStop(row.confirmed.stop); setTp1(row.confirmed.tp1); setTp2(row.confirmed.tp2); setTp3(row.confirmed.tp3);
        }}>Fill from current confirmed setup</button>
      </Panel>
      <Panel title="Estimate">
        <p className="font-mono text-2xl tabular-nums">{sized.units == null ? "—" : sized.units.toFixed(2)} units</p>
        <p className="mt-2 text-sm text-muted">
          {sized.units == null
            ? `No size yet. A ${props.settings.riskPct}% budget on this balance is ${sized.riskMoney.toFixed(2)} ${props.settings.accountCurrency}. Enter an entry and a stop.`
            : `Risk ${sized.riskMoney.toFixed(2)} ${props.settings.accountCurrency}. Stop distance ${sized.stopDistance.toPrecision(6)}.`}
        </p>
        <ul className="mt-2 text-sm text-muted">{sized.potential.map((p, i) => <li key={i}>Target {i + 1}: {p.profit.toFixed(2)} · {p.rr.toFixed(2)}R</li>)}</ul>
        <p className="mt-3 text-xs text-faint">{sized.note}</p>
      </Panel>
    </div>
  );
}

export function BacktestScreen(props: DeskProps) {
  const [id, setId] = useState<InstrumentId>("XAUUSD");
  const [style, setStyle] = useState<"scalping" | "intraday">("intraday");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const report = props.backtests.find((b) => b.instrumentId === id && b.style === style) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Historical test">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Instrument">
            <select className={inputClass} value={id} onChange={(e) => setId(e.target.value as InstrumentId)}>{INSTRUMENT_IDS.map((item) => <option key={item}>{item}</option>)}</select>
          </Field>
          <Field label="Style">
            <select className={inputClass} value={style} onChange={(e) => setStyle(e.target.value as "scalping" | "intraday")}>
              <option value="intraday">Intraday</option>
              <option value="scalping">Scalping</option>
            </select>
          </Field>
        </div>
        <button type="button" disabled={busy} className="mt-3 h-11 rounded-lg bg-fg px-4 text-sm font-medium text-bg disabled:opacity-50" onClick={() => void run(props, id, style, setBusy, setError)}>
          {busy ? "Running…" : "Run backtest"}
        </button>
        {error ? <p className="mt-2 text-sm text-bear">{error}</p> : null}
      </Panel>
      {report ? <ReportView report={report} tz={props.settings.timezone} /> : <p className="text-sm text-muted">No test yet. Results are hypothetical R-multiples, not a brokerage statement.</p>}
    </div>
  );
}

async function run(
  props: DeskProps,
  id: InstrumentId,
  style: "scalping" | "intraday",
  setBusy: (v: boolean) => void,
  setError: (v: string | null) => void,
) {
  setBusy(true);
  setError(null);
  try {
    const res = await getBacktestHistory({ data: { symbol: props.settings.symbols[id], style } });
    if (!res.ok) { setError(res.error); return; }
    const next = runBacktest({
      instrumentId: id,
      style,
      setup: style === "scalping" ? res.candles.M5 : res.candles.M15,
      h1: res.candles.H1,
      h4: res.candles.H4,
      m15: res.candles.M15,
      daily: res.candles.D1,
      spread: INSTRUMENTS[id].estimatedSpread,
      slippage: props.settings.slippage[id],
      minRr: props.settings.minRr,
      minScore: props.settings.minScore,
      displayTz: props.settings.timezone,
    });
    props.setBacktests((prev) => [next, ...prev.filter((b) => !(b.instrumentId === id && b.style === style))]);
    if (res.warnings.length) setError(res.warnings.join(" "));
  } catch (err) {
    setError(err instanceof Error ? err.message : "Backtest failed");
  } finally {
    setBusy(false);
  }
}

export function PerformanceScreen(props: DeskProps) {
  const closed = props.history.filter((s) => ["STOP LOSS HIT", "TARGET 1 HIT", "TARGET 2 HIT", "TARGET 3 HIT"].includes(s.status));
  const wins = closed.filter((s) => s.status.startsWith("TARGET")).length;
  const jw = props.journal.filter((j) => j.result === "win").length;
  const jl = props.journal.filter((j) => j.result === "loss").length;
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Forward-tested signal path">
        <p className="text-sm text-muted">What price did after a card was issued. Not brokerage P&L. Assumes the published entry filled.</p>
        <p className="mt-3 font-mono text-2xl tabular-nums">{closed.length ? `${Math.round((wins / closed.length) * 100)}%` : "—"}</p>
        <p className="text-xs text-faint">{wins} targets · {closed.length - wins} stops · {props.history.length} cards</p>
      </Panel>
      <Panel title="Trades you marked">
        <p className="text-sm text-muted">Only History rows you marked. Unmarked signals are not your results.</p>
        <p className="mt-2 text-sm">{jw} wins · {jl} losses · {props.journal.length} marks</p>
      </Panel>
      <Panel title="Backtests this session">
        {props.backtests.length === 0 ? <p className="text-sm text-muted">None yet.</p> : props.backtests.map((b) => (
          <p key={`${b.instrumentId}${b.style}`} className="text-sm text-muted">{b.instrumentId} {b.style}: {b.overall.trades} hypothetical trades</p>
        ))}
      </Panel>
    </div>
  );
}

export function HistoryScreen(props: DeskProps) {
  if (!props.history.length) return <Panel title="Signal history"><p className="text-sm text-muted">Confirmed cards are stored on this device.</p></Panel>;
  return (
    <div className="flex flex-col gap-4">
      {props.history.map((sig) => (
        <div key={sig.id} className="flex flex-col gap-2">
          <SignalCard sig={sig} />
          <div className="flex flex-wrap gap-2">
            {(["win", "loss", "be", "open"] as const).map((result) => (
              <button key={result} type="button" className="h-11 rounded-lg border border-line px-3 text-sm" onClick={() => props.setJournal((prev) => [
                ...prev.filter((j) => j.signalId !== sig.id),
                { signalId: sig.id, instrumentId: sig.instrumentId, direction: sig.direction, result, note: "", markedAt: Date.now() },
              ])}>Mark {result}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SettingsScreen(props: DeskProps) {
  const s = props.settings;
  const patch = (partial: Partial<typeof s>) => props.setSettings({ ...s, ...partial });
  return (
    <div className="flex flex-col gap-4">
      <Panel title="Desk">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Timezone"><input className={inputClass} value={s.timezone} onChange={(e) => patch({ timezone: e.target.value })} /></Field>
          <Field label="Account currency"><input className={inputClass} value={s.accountCurrency} onChange={(e) => patch({ accountCurrency: e.target.value })} /></Field>
          <Num label="Balance" value={s.balance} set={(n) => patch({ balance: n })} />
          <Num label="Risk % per idea" value={s.riskPct} set={(n) => patch({ riskPct: n })} />
          <Num label="Minimum score" value={s.minScore} set={(n) => patch({ minScore: n })} />
          <Num label="Minimum reward/risk" value={s.minRr} set={(n) => patch({ minRr: n })} />
        </div>
        <p className="mt-3 text-xs text-faint">
          Confirmation starts at 85, and an intraday setup must close in the signal direction. On a 60-day vendor-history test, intraday scores of 80–84 were the weak band. Scalps are listed as Developing and are not confirmed or alerted — that 30-minute book did not clear estimated costs. Hypothetical R only, not a forecast. You can still lower the score.
        </p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <Num label="News blackout minutes" value={s.newsBlackoutMin} set={(n) => patch({ newsBlackoutMin: n })} />
          <Num label="Daily loss limit %" value={s.dailyLossLimitPct} set={(n) => patch({ dailyLossLimitPct: n })} />
          <Num label="Max signals / day" value={s.maxTradesPerDay} set={(n) => patch({ maxTradesPerDay: n })} />
          <Num label="Max consecutive marked losses" value={s.maxConsecutiveLosses} set={(n) => patch({ maxConsecutiveLosses: n })} />
          <Num label="Cooldown minutes" value={s.cooldownMinutes} set={(n) => patch({ cooldownMinutes: n })} />
        </div>
        <div className="mt-3 grid gap-2">
          <Toggle label="Enforce discipline gates" on={s.enforceDiscipline} set={(on) => patch({ enforceDiscipline: on })} />
          <Toggle label="Preferred sessions only" on={s.preferredSessionsOnly} set={(on) => patch({ preferredSessionsOnly: on })} />
          <Toggle label="News filter" on={s.useNewsFilter} set={(on) => patch({ useNewsFilter: on })} />
          <Toggle label="Sound on a new card" on={s.sound} set={(on) => patch({ sound: on })} />
          <AlertSwitch settings={s} journal={props.journal} on={s.notifications} set={(on) => patch({ notifications: on })} />
        </div>
      </Panel>
      {INSTRUMENT_IDS.map((id) => (
        <Panel key={id} title={id}>
          <Toggle label="Enabled" on={s.enabled[id]} set={(on) => patch({ enabled: { ...s.enabled, [id]: on } })} />
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Field label="Vendor symbol"><input className={inputClass} value={s.symbols[id]} onChange={(e) => patch({ symbols: { ...s.symbols, [id]: e.target.value.toUpperCase() } })} /></Field>
            <Num label="Max spread" value={s.maxSpread[id]} set={(n) => patch({ maxSpread: { ...s.maxSpread, [id]: n } })} />
            <Num label="Slippage" value={s.slippage[id]} set={(n) => patch({ slippage: { ...s.slippage, [id]: n } })} />
            <Num label="Tick size" value={s.contracts[id].tickSize} set={(n) => patch({ contracts: { ...s.contracts, [id]: { ...s.contracts[id], tickSize: n } } })} />
            <Num label="Tick value / unit" value={s.contracts[id].tickValue} set={(n) => patch({ contracts: { ...s.contracts, [id]: { ...s.contracts[id], tickValue: n } } })} />
          </div>
          <p className="mt-2 text-xs text-faint">Engine spread estimate {INSTRUMENTS[id].estimatedSpread}. {INSTRUMENTS[id].proxyNote}</p>
        </Panel>
      ))}
    </div>
  );
}

function StatusRow(props: DeskProps) {
  const open = props.rows.some((r) => r.quality.allowConfirm);
  const any = props.rows.some((r) => r.quality.connected);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Pill tone={open ? "bull" : any ? "gold" : "bear"}>{open ? "Confirmation on" : any ? "Data in, confirmation off" : "Disconnected"}</Pill>
      <button type="button" onClick={props.refresh} className="inline-flex h-11 items-center gap-2 rounded-full border border-line px-3 text-sm">
        <RefreshCw className="size-4" /> Refresh
      </button>
      {props.loading ? <span className="text-xs text-muted">Updating quotes…</span> : null}
      {props.error ? <span className="text-xs text-bear">{props.error}</span> : null}
    </div>
  );
}

function SessionStrip(props: DeskProps) {
  if (!props.sessions) return null;
  return (
    <Panel title={`Sessions · ${props.settings.timezone}`}>
      <p className="mb-3 text-sm">{props.sessions.label}</p>
      <ul className="grid gap-2 md:grid-cols-3">
        {props.sessions.windows.map((w) => (
          <li key={w.id} className="rounded-2xl border border-line bg-elevated p-3">
            <p className="text-sm">{w.label}</p>
            <p className="font-mono text-xs tabular-nums text-muted">{w.local}</p>
            <p className="text-xs text-faint">{w.active ? "Active" : "Closed"}</p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function InstrumentSummary({ row }: { row: DeskRow }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <p className="text-xs text-muted">{INSTRUMENTS[row.instrumentId].name}</p>
          <h3 className="text-lg font-medium">{row.instrumentId}</h3>
        </div>
        <p className="font-mono text-xl tabular-nums">{row.price == null ? "—" : formatPrice(row.instrumentId, row.price)}</p>
      </div>
      <p className="mt-1 text-sm text-muted">{row.condition}</p>
      <p className="text-xs text-faint">{row.changeNote}</p>
      <div className="mt-2">
        <Pill tone={row.confirmed ? (row.confirmed.direction === "BUY" ? "bull" : "bear") : "neutral"}>
          {row.confirmed ? `${row.confirmed.direction} ${row.confirmed.breakdown.total}` : "No confirmed setup"}
        </Pill>
      </div>
    </div>
  );
}

function Reads({ model }: { model: SeriesModel }) {
  const i = model.candles.length - 1;
  const cell = (label: string, value: number | null, d = 2) => (
    <div className="rounded-2xl border border-line bg-elevated p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="font-mono text-sm tabular-nums">{value == null ? "—" : value.toFixed(d)}</p>
    </div>
  );
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {cell("RSI 14", model.ind.rsi[i], 1)}
      {cell("ADX", model.ind.adx[i], 1)}
      {cell("ATR", model.ind.atr[i], 3)}
      {cell("MACD hist", model.ind.macdHist[i], 4)}
    </div>
  );
}

function ReportView({ report, tz }: { report: BacktestReport; tz: string }) {
  const stat = report.overall;
  const n = (v: number | null) => (v == null ? "—" : v.toFixed(2));
  return (
    <Panel title={`${report.instrumentId} ${report.style}`}>
      <p className="text-xs text-faint">{report.windowStart ? formatInZone(new Date(report.windowStart * 1000), tz) : "—"} → {report.windowEnd ? formatInZone(new Date(report.windowEnd * 1000), tz) : "—"}</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
        <Cell k="Trades" v={String(stat.trades)} />
        <Cell k="Positive R" v={stat.winRate == null ? "—" : `${(stat.winRate * 100).toFixed(0)}%`} />
        <Cell k="Profit factor" v={n(stat.profitFactor)} />
        <Cell k="Expectancy" v={n(stat.expectancy)} />
        <Cell k="Max DD R" v={n(stat.maxDrawdownR)} />
        <Cell k="Loss streak" v={String(stat.maxConsecutiveLosses)} />
      </dl>
      {report.equity.length > 1 ? (
        <div className="mt-3 h-40">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={report.equity.map((e) => ({ r: Number(e.r.toFixed(2)) }))}>
              <YAxis stroke={CHART.text} width={36} />
              <Line type="monotone" dataKey="r" stroke={CHART.gold} dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : null}
      <ul className="mt-3 flex list-disc flex-col gap-1 pl-4 text-xs text-faint">
        {report.assumptions.map((a) => <li key={a}>{a}</li>)}
      </ul>
    </Panel>
  );
}

function Cell({ k, v }: { k: string; v: string }) {
  return <div><dt className="text-xs text-muted">{k}</dt><dd className="font-mono tabular-nums">{v}</dd></div>;
}

function Num({ label, value, set }: { label: string; value: number; set: (n: number) => void }) {
  return (
    <Field label={label}>
      <input className={inputClass} type="number" value={Number.isFinite(value) ? value : 0} onChange={(e) => set(Number(e.target.value))} />
    </Field>
  );
}

function Toggle({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={() => set(!on)} className="flex h-11 items-center justify-between rounded-lg border border-line bg-elevated px-3 text-sm">
      <span>{label}</span>
      <span className={on ? "text-bull" : "text-muted"}>{on ? "On" : "Off"}</span>
    </button>
  );
}

function fmt(id: InstrumentId, n: number | null) {
  return n == null ? "—" : formatPrice(id, n);
}
