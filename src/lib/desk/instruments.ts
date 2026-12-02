import type { InstrumentId, Settings } from "./types.ts";

export type InstrumentSpec = {
  id: InstrumentId;
  name: string;
  yahoo: string;
  proxyNote: string;
  digits: number;
  currencies: string[];
  preferredSessions: Array<"asian" | "london" | "newyork">;
  pipLabel: string;
  estimatedSpread: number;
};

export const INSTRUMENTS: Record<InstrumentId, InstrumentSpec> = {
  XAUUSD: {
    id: "XAUUSD",
    name: "Gold",
    yahoo: "GC=F",
    proxyNote:
      "COMEX gold futures (GC=F). This is not a broker spot XAUUSD quote. Spot symbol XAUUSD=X is not provided by the vendor.",
    digits: 2,
    currencies: ["USD"],
    preferredSessions: ["london", "newyork"],
    pipLabel: "0.01 price",
    estimatedSpread: 0.3,
  },
  US30: {
    id: "US30",
    name: "Dow Jones",
    yahoo: "YM=F",
    proxyNote:
      "CME Dow futures (YM=F) as a proxy for US30 CFDs. Not the cash index and not your broker's bid/ask.",
    digits: 0,
    currencies: ["USD"],
    preferredSessions: ["newyork"],
    pipLabel: "1 point",
    estimatedSpread: 2,
  },
  GBPJPY: {
    id: "GBPJPY",
    name: "Pound / Yen",
    yahoo: "GBPJPY=X",
    proxyNote: "Yahoo GBPJPY spot mid. No live broker bid/ask. Spread below is your estimate.",
    digits: 3,
    currencies: ["GBP", "JPY"],
    preferredSessions: ["asian", "london"],
    pipLabel: "0.01 (1 pip)",
    estimatedSpread: 0.02,
  },
  NAS100: {
    id: "NAS100",
    name: "Nasdaq 100",
    yahoo: "NQ=F",
    proxyNote:
      "CME Nasdaq-100 futures (NQ=F) as a proxy for NAS100 CFDs. Not the cash index and not your broker's bid/ask.",
    digits: 1,
    currencies: ["USD"],
    preferredSessions: ["newyork"],
    pipLabel: "0.1 point",
    estimatedSpread: 1.5,
  },
};

export const DEFAULT_SETTINGS: Settings = {
  timezone: "America/Jamaica",
  mode: "hybrid",
  enabled: { XAUUSD: true, US30: true, GBPJPY: true, NAS100: true },
  symbols: {
    XAUUSD: "GC=F",
    US30: "YM=F",
    GBPJPY: "GBPJPY=X",
    NAS100: "NQ=F",
  },
  balance: 10000,
  accountCurrency: "USD",
  riskPct: 0.5,
  minScore: 85,
  minRr: 1.5,
  maxSpread: { XAUUSD: 0.5, US30: 4, GBPJPY: 0.03, NAS100: 2.5 },
  slippage: { XAUUSD: 0.1, US30: 1, GBPJPY: 0.01, NAS100: 0.5 },
  contracts: {
    XAUUSD: { tickSize: 0.01, tickValue: 1 },
    US30: { tickSize: 1, tickValue: 1 },
    GBPJPY: { tickSize: 0.01, tickValue: 1 },
    NAS100: { tickSize: 0.1, tickValue: 1 },
  },
  newsBlackoutMin: 15,
  useNewsFilter: true,
  dailyLossLimitPct: 2,
  maxTradesPerDay: 6,
  maxConsecutiveLosses: 3,
  cooldownMinutes: 20,
  enforceDiscipline: true,
  preferredSessionsOnly: false,
  sound: true,
  notifications: false,
};

export function formatPrice(id: InstrumentId, value: number): string {
  const digits = INSTRUMENTS[id].digits;
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function clampSettings(raw: Partial<Settings> | null | undefined): Settings {
  const base = DEFAULT_SETTINGS;
  if (!raw || typeof raw !== "object") return base;
  const enabled = { ...base.enabled, ...raw.enabled };
  const symbols = { ...base.symbols };
  for (const id of Object.keys(base.symbols) as InstrumentId[]) {
    const s = raw.symbols?.[id];
    if (typeof s === "string" && /^[A-Z0-9^=.\-]{1,16}$/i.test(s.trim())) {
      symbols[id] = s.trim().toUpperCase();
    }
  }
  const maxSpread = { ...base.maxSpread, ...numRecord(raw.maxSpread) };
  const slippage = { ...base.slippage, ...numRecord(raw.slippage) };
  const contracts = { ...base.contracts };
  for (const id of Object.keys(base.contracts) as InstrumentId[]) {
    const c = raw.contracts?.[id];
    if (c && Number.isFinite(c.tickSize) && c.tickSize > 0 && Number.isFinite(c.tickValue) && c.tickValue > 0) {
      contracts[id] = { tickSize: c.tickSize, tickValue: c.tickValue };
    }
  }
  return {
    timezone: typeof raw.timezone === "string" && raw.timezone.length < 64 ? raw.timezone : base.timezone,
    mode: raw.mode === "scalping" || raw.mode === "intraday" || raw.mode === "hybrid" ? raw.mode : base.mode,
    enabled,
    symbols,
    balance: pos(raw.balance, base.balance),
    accountCurrency:
      typeof raw.accountCurrency === "string" && raw.accountCurrency.trim()
        ? raw.accountCurrency.trim().toUpperCase().slice(0, 8)
        : base.accountCurrency,
    riskPct: between(raw.riskPct, 0.1, 5, base.riskPct),
    minScore: between(raw.minScore, 70, 95, base.minScore),
    minRr: between(raw.minRr, 1, 5, base.minRr),
    maxSpread,
    slippage,
    contracts,
    newsBlackoutMin: between(raw.newsBlackoutMin, 0, 120, base.newsBlackoutMin),
    useNewsFilter: raw.useNewsFilter !== false,
    dailyLossLimitPct: between(raw.dailyLossLimitPct, 0.5, 20, base.dailyLossLimitPct),
    maxTradesPerDay: Math.round(between(raw.maxTradesPerDay, 1, 20, base.maxTradesPerDay)),
    maxConsecutiveLosses: Math.round(between(raw.maxConsecutiveLosses, 1, 10, base.maxConsecutiveLosses)),
    cooldownMinutes: Math.round(between(raw.cooldownMinutes, 0, 240, base.cooldownMinutes)),
    enforceDiscipline: raw.enforceDiscipline !== false,
    preferredSessionsOnly: raw.preferredSessionsOnly === true,
    sound: raw.sound !== false,
    notifications: raw.notifications === true,
  };
}

function pos(n: unknown, fallback: number): number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : fallback;
}

function between(n: unknown, min: number, max: number, fallback: number): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function numRecord(raw: Partial<Record<InstrumentId, number>> | undefined): Partial<Record<InstrumentId, number>> {
  if (!raw) return {};
  const out: Partial<Record<InstrumentId, number>> = {};
  for (const id of Object.keys(INSTRUMENTS) as InstrumentId[]) {
    const n = raw[id];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[id] = n;
  }
  return out;
}
