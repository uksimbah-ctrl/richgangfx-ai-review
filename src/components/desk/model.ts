import type { Dispatch, SetStateAction } from "react";
import type { DeskRow } from "@/lib/desk/desk-run";
import type { JournalMark, Settings, Signal, InstrumentId } from "@/lib/desk/types";
import type { SessionSnapshot } from "@/lib/desk/sessions";
import type { BacktestReport } from "@/lib/desk/backtest";
import type { CalendarPayload, MarketBundle } from "@/lib/market/types";

export type DeskView =
  | "overview"
  | "scanner"
  | "signals"
  | "structure"
  | "calendar"
  | "risk"
  | "backtest"
  | "performance"
  | "history"
  | "settings"
  | InstrumentId;

export type DeskProps = {
  settings: Settings;
  setSettings: Dispatch<SetStateAction<Settings>>;
  rows: DeskRow[];
  bundles: MarketBundle[];
  sessions: SessionSnapshot | null;
  now: Date | null;
  history: Signal[];
  journal: JournalMark[];
  setJournal: Dispatch<SetStateAction<JournalMark[]>>;
  view: DeskView;
  setView: (view: DeskView) => void;
  calendar: CalendarPayload | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  backtests: BacktestReport[];
  setBacktests: Dispatch<SetStateAction<BacktestReport[]>>;
};
