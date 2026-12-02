import assert from "node:assert/strict";
import test from "node:test";
import { ema, rsi } from "./indicators.ts";
import { buildModel, findSwings, visibleSwings } from "./market-structure.ts";
import { advanceSignal } from "./engine.ts";
import { positionSize } from "./risk.ts";
import { newsBlackout } from "./sessions.ts";
import { gradeFor } from "./score.ts";
import { priorDailyClose } from "./desk-run.ts";
import type { Candle, Signal } from "./types.ts";

function bar(i: number, o: number, h: number, l: number, c: number, volume = 1): Candle {
  return { time: 1_700_000_000 + i * 900, open: o, high: h, low: l, close: c, volume };
}

test("ema seeds with SMA then smooths", () => {
  const values = [1, 2, 3, 4, 5];
  const out = ema(values, 3);
  assert.equal(out[1], null);
  assert.equal(out[2], 2);
  assert.equal(out[3], 3);
  assert.equal(out[4], 4);
});

test("rsi rises toward 100 on a monotone series", () => {
  const closes = Array.from({ length: 40 }, (_, i) => i + 1);
  const out = rsi(closes, 14);
  const last = out[out.length - 1];
  assert.ok(last != null && last > 90);
});

test("bullish fair value gap is detected only from the three-bar rule", () => {
  const candles: Candle[] = [
    bar(0, 10, 11, 9, 10),
    bar(1, 10, 12, 10, 11),
    bar(2, 12, 14, 12.5, 13),
    bar(3, 13, 14, 12.8, 13.2),
    bar(4, 13, 13.5, 12.9, 13.1),
  ];
  const model = buildModel(candles);
  const fvg = model.zones.find((z) => z.kind === "fvg" && z.direction === "bull");
  assert.ok(fvg);
  assert.equal(fvg!.bottom, 11);
  assert.equal(fvg!.top, 12.5);
});

test("swing is invisible until it is confirmed", () => {
  const candles: Candle[] = [];
  const highs = [1, 1, 1, 1, 5, 1, 1, 1, 1];
  highs.forEach((h, i) => candles.push(bar(i, 1, h, 0.5, 1)));
  const swings = findSwings(candles, 2);
  const high = swings.find((s) => s.kind === "high" && s.price === 5);
  assert.ok(high);
  assert.equal(high!.confirmedAt, high!.index + 2);
  assert.equal(visibleSwings(swings, high!.confirmedAt - 1).some((s) => s.price === 5), false);
  assert.equal(visibleSwings(swings, high!.confirmedAt).some((s) => s.price === 5), true);
});

test("position size uses tick value and labels the result an estimate", () => {
  const sized = positionSize({
    balance: 10_000,
    riskPct: 1,
    entry: 100,
    stop: 99,
    targets: [101, 102, 103],
    tickSize: 0.1,
    tickValue: 1,
    currency: "USD",
  });
  assert.equal(sized.riskMoney, 100);
  assert.equal(sized.units, 10);
  assert.equal(sized.estimate, true);
  assert.ok(sized.potential[1] && Math.abs(sized.potential[1].rr - 2) < 1e-9);
});

test("high-impact USD event inside the window blocks; a low-impact event does not", () => {
  const now = Date.UTC(2026, 11, 1, 15, 0, 0);
  const blocked = newsBlackout(
    [{ title: "CPI", country: "USD", time: now + 5 * 60 * 1000, impact: "High", forecast: "", previous: "" }],
    ["USD"],
    now,
    15,
  );
  assert.equal(blocked.blocked, true);
  const quiet = newsBlackout(
    [{ title: "Speech", country: "USD", time: now + 5 * 60 * 1000, impact: "Low", forecast: "", previous: "" }],
    ["USD"],
    now,
    15,
  );
  assert.equal(quiet.blocked, false);
});

test("same candle through stop and target counts as a stop", () => {
  const sig: Signal = {
    id: "t",
    instrumentId: "XAUUSD",
    direction: "BUY",
    style: "intraday",
    setupId: "order-block",
    setupName: "Order Block Retest",
    status: "ENTRY ZONE REACHED",
    entry: 100,
    entryZone: [99.5, 100.5],
    stop: 99,
    tp1: 102,
    tp2: 104,
    tp3: 106,
    rr: 2,
    score: 88,
    grade: "Excellent setup",
    breakdown: {
      htf: 15,
      structure: 20,
      liquidity: 15,
      smc: 15,
      indicators: 8,
      momentum: 6,
      entry: 8,
      rr: 5,
      total: 92,
      notes: {
        htf: "",
        structure: "",
        liquidity: "",
        smc: "",
        indicators: "",
        momentum: "",
        entry: "",
        rr: "",
      },
    },
    htf: "",
    m15: "",
    m5: "",
    m1: "",
    structure: "",
    liquidity: "",
    indicators: "",
    condition: "",
    explanation: [],
    invalidation: "stop",
    createdAt: 1_700_000_000_000,
    expiresAt: 1_700_000_000_000 + 86_400_000,
    anchorTime: 1_700_000_000,
    entryAssumed: true,
    actionable: true,
    atr: 1,
  };
  const next = advanceSignal(sig, [bar(0, 100, 107, 98, 101)], sig.createdAt + 1000);
  assert.equal(next.status, "STOP LOSS HIT");
});

test("prior daily close is the session before the latest bar, not the range start", () => {
  assert.equal(priorDailyClose([{ close: 190 }, { close: 208.96 }, { close: 209.15 }]), 208.96);
  assert.equal(priorDailyClose([{ close: 100 }]), null);
});

test("score bands", () => {
  assert.equal(gradeFor(91), "Premium setup");
  assert.equal(gradeFor(86), "Excellent setup");
  assert.equal(gradeFor(80), "High-quality setup");
  assert.equal(gradeFor(74), "Developing");
  assert.equal(gradeFor(60), "No trade");
});
