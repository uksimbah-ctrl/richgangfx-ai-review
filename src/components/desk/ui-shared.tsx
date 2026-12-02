import { useState } from "react";
import { Copy } from "lucide-react";
import { ScoreBars, signalText } from "./bits";
import { explainSignal } from "@/lib/desk/explain";
import { toSignal } from "@/lib/desk/engine";
import { formatPrice } from "@/lib/desk/instruments";
import { explainWithGrok } from "@/lib/market/fns";
import type { DeskRow } from "@/lib/desk/desk-run";
import type { Signal } from "@/lib/desk/types";
import { cn } from "@/lib/cn";

export function WaitBanner() {
  return (
    <div className="rounded-3xl border border-line bg-elevated px-4 py-8 text-center">
      <p className="text-lg font-medium tracking-tight text-fg">NO VALID SNIPER SETUP – WAIT FOR THE MARKET.</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        Nothing is forced. A card appears only after its own rules, the score minimum, and the hard gates.
      </p>
    </div>
  );
}

export function toLiveSignal(row: DeskRow): Signal {
  const c = row.confirmed!;
  const inside = c.entry >= c.entryZone[0] && c.entry <= c.entryZone[1];
  const sig = toSignal(row.instrumentId, c, inside ? "ENTRY ZONE REACHED" : "CONFIRMED", Date.now());
  sig.explanation = explainSignal(sig);
  return sig;
}

export function SignalCard({ sig, onOpen }: { sig: Signal; onOpen?: () => void }) {
  const [copied, setCopied] = useState(false);
  const [ai, setAi] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const tone = sig.direction === "BUY" ? "bull" : "bear";
  const p = (n: number) => formatPrice(sig.instrumentId, n);
  const lines = sig.explanation.length ? sig.explanation : explainSignal(sig);
  return (
    <article className="rounded-3xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted">{sig.instrumentId}</p>
          <h3 className="text-xl font-medium tracking-tight text-fg">
            {sig.direction} — {sig.grade}
          </h3>
        </div>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs", tone === "bull" ? "border-bull/40 text-bull" : "border-bear/40 text-bear")}>
          {sig.status}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-3">
        <Cell k="Style" v={sig.style} />
        <Cell k="Setup" v={sig.setupName} />
        <Cell k="Entry" v={p(sig.entry)} />
        <Cell k="Zone" v={`${p(sig.entryZone[0])} – ${p(sig.entryZone[1])}`} />
        <Cell k="Stop" v={p(sig.stop)} />
        <Cell k="TP1" v={p(sig.tp1)} />
        <Cell k="TP2" v={p(sig.tp2)} />
        <Cell k="TP3" v={p(sig.tp3)} />
        <Cell k="R to TP2" v={sig.rr.toFixed(2)} />
        <Cell k="Confluence" v={`${sig.score}/100`} />
      </dl>
      <p className="mt-3 text-xs text-muted">HTF {sig.htf}</p>
      <p className="text-xs text-muted">M15 {sig.m15}</p>
      <p className="text-xs text-muted">M5 {sig.m5}</p>
      <p className="text-xs text-muted">M1 {sig.m1}</p>
      <div className="mt-3">
        <ScoreBars breakdown={sig.breakdown} />
      </div>
      <ol className="mt-3 flex list-decimal flex-col gap-1 pl-4 text-sm text-muted">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="inline-flex h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm text-fg"
          onClick={async () => {
            await navigator.clipboard.writeText(signalText(sig));
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }}
        >
          <Copy className="size-4" />
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          disabled={aiBusy}
          className="h-11 rounded-lg border border-line px-3 text-sm text-fg disabled:opacity-50"
          onClick={async () => {
            setAiBusy(true);
            const res = await explainWithGrok({ data: { facts: lines.join("\n") } });
            setAi(res.ok ? res.text : res.error);
            setAiBusy(false);
          }}
        >
          {aiBusy ? "Asking…" : "Narrate with Grok"}
        </button>
        {onOpen ? (
          <button type="button" className="h-11 rounded-lg px-3 text-sm text-gold" onClick={onOpen}>
            Open
          </button>
        ) : null}
      </div>
      {ai ? <p className="mt-3 text-sm text-fg">{ai}</p> : null}
      <p className="mt-3 text-xs text-faint">Confluence is not a probability. You place every order yourself.</p>
    </article>
  );
}

function Cell({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="font-mono text-sm tabular-nums text-fg">{v}</dd>
    </div>
  );
}

export function chip(on: boolean) {
  return cn("h-11 rounded-full border px-3 text-sm", on ? "border-gold bg-gold text-ink" : "border-line bg-elevated text-fg");
}
