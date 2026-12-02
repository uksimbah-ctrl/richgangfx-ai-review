export type InstrumentId = "XAUUSD" | "US30" | "GBPJPY" | "NAS100";

export type Timeframe = "M1" | "M5" | "M15" | "H1" | "H4" | "D1";

export type Direction = "BUY" | "SELL";

export type TradeStyle = "scalping" | "intraday";

export type DeskMode = TradeStyle | "hybrid";

export type SetupId =
  | "liquidity-sweep"
  | "bos-continuation"
  | "choch-reversal"
  | "order-block"
  | "fvg-retest"
  | "breakout-retest"
  | "trend-pullback"
  | "vwap-reclaim"
  | "ema-continuation"
  | "momentum-reversal";

export type SignalStatus =
  | "SCANNING"
  | "DEVELOPING"
  | "WAITING FOR CONFIRMATION"
  | "CONFIRMED"
  | "ENTRY ZONE REACHED"
  | "INVALIDATED"
  | "EXPIRED"
  | "TARGET 1 HIT"
  | "TARGET 2 HIT"
  | "TARGET 3 HIT"
  | "STOP LOSS HIT";

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ScoreBreakdown = {
  htf: number;
  structure: number;
  liquidity: number;
  smc: number;
  indicators: number;
  momentum: number;
  entry: number;
  rr: number;
  total: number;
  notes: {
    htf: string;
    structure: string;
    liquidity: string;
    smc: string;
    indicators: string;
    momentum: string;
    entry: string;
    rr: string;
  };
};

export type Signal = {
  id: string;
  instrumentId: InstrumentId;
  direction: Direction;
  style: TradeStyle;
  setupId: SetupId;
  setupName: string;
  status: SignalStatus;
  entry: number;
  entryZone: [number, number];
  stop: number;
  tp1: number;
  tp2: number;
  tp3: number;
  rr: number;
  score: number;
  grade: string;
  breakdown: ScoreBreakdown;
  htf: string;
  m15: string;
  m5: string;
  m1: string;
  structure: string;
  liquidity: string;
  indicators: string;
  condition: string;
  explanation: string[];
  invalidation: string;
  createdAt: number;
  expiresAt: number;
  anchorTime: number;
  entryAssumed: boolean;
  actionable: boolean;
  atr: number;
};

export type ContractSpec = {
  tickSize: number;
  tickValue: number;
};

export type Settings = {
  timezone: string;
  mode: DeskMode;
  enabled: Record<InstrumentId, boolean>;
  symbols: Record<InstrumentId, string>;
  balance: number;
  accountCurrency: string;
  riskPct: number;
  minScore: number;
  minRr: number;
  maxSpread: Record<InstrumentId, number>;
  slippage: Record<InstrumentId, number>;
  contracts: Record<InstrumentId, ContractSpec>;
  newsBlackoutMin: number;
  useNewsFilter: boolean;
  dailyLossLimitPct: number;
  maxTradesPerDay: number;
  maxConsecutiveLosses: number;
  cooldownMinutes: number;
  enforceDiscipline: boolean;
  preferredSessionsOnly: boolean;
  sound: boolean;
  notifications: boolean;
};

export type JournalMark = {
  signalId: string;
  instrumentId: InstrumentId;
  direction: Direction;
  result: "win" | "loss" | "be" | "open";
  note: string;
  markedAt: number;
};

export const TF_SEC: Record<Timeframe, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14400,
  D1: 86400,
};

export const INSTRUMENT_IDS: InstrumentId[] = ["XAUUSD", "US30", "GBPJPY", "NAS100"];

export const SETUP_NAMES: Record<SetupId, string> = {
  "liquidity-sweep": "Liquidity Sweep Reversal",
  "bos-continuation": "BOS Continuation",
  "choch-reversal": "CHOCH Reversal",
  "order-block": "Order Block Retest",
  "fvg-retest": "Fair Value Gap Retest",
  "breakout-retest": "Breakout and Retest",
  "trend-pullback": "Trend Pullback",
  "vwap-reclaim": "VWAP Reclaim or Rejection",
  "ema-continuation": "EMA Trend Continuation",
  "momentum-reversal": "Momentum Reversal",
};
