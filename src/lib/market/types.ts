import type { Candle, InstrumentId, Timeframe } from "../desk/types.ts";

export type CandleMap = Record<Timeframe, Candle[]>;

export type MarketBundle =
  | {
      ok: true;
      instrumentId: InstrumentId;
      symbol: string;
      price: number | null;
      previousClose: number | null;
      currency: string | null;
      marketTime: number | null;
      fetchedAt: number;
      candles: CandleMap;
      warnings: string[];
      vendor: string;
    }
  | {
      ok: false;
      instrumentId: InstrumentId;
      symbol: string;
      error: string;
      fetchedAt: number;
      vendor: string;
    };

export type CalendarPayload =
  | {
      ok: true;
      source: string;
      fetchedAt: number;
      events: {
        title: string;
        country: string;
        time: number;
        impact: string;
        forecast: string;
        previous: string;
      }[];
    }
  | { ok: false; error: string; fetchedAt: number; source: string };
