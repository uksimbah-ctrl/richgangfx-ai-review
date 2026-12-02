import assert from "node:assert/strict";
import test from "node:test";
import { alertCopy, freshIds } from "./copy.ts";

test("alert copy states confluence and refuses to call it an order", () => {
  const copy = alertCopy({
    instrumentId: "XAUUSD",
    direction: "SELL",
    setupName: "Liquidity Sweep Reversal",
    score: 86,
    entryText: "3,624.30",
    inZone: true,
  });
  assert.equal(copy.title, "XAUUSD SELL");
  assert.match(copy.body, /86\/100 confluence/);
  assert.match(copy.body, /not an order/);
  assert.doesNotMatch(copy.body, /profit|guaranteed|win rate/i);
});

test("fresh ids skip ones already sent", () => {
  assert.deepEqual(freshIds(["a", "b", "a", "c"], new Set(["b"])), ["a", "c"]);
});
