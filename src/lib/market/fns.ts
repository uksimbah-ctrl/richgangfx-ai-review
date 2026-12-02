import { createServerFn } from "@tanstack/react-start";
import type { InstrumentId } from "../desk/types.ts";

const IDS = new Set<InstrumentId>(["XAUUSD", "US30", "GBPJPY", "NAS100"]);

function cleanSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (!/^[A-Z0-9^=.\-]{1,16}$/.test(s)) throw new Error("Symbol is not a valid vendor ticker");
  return s;
}

export const getMarkets = createServerFn({ method: "POST" })
  .validator((input: { pairs: { instrumentId: InstrumentId; symbol: string }[] }) => {
    if (!input || !Array.isArray(input.pairs) || input.pairs.length < 1 || input.pairs.length > 4) {
      throw new Error("Choose between 1 and 4 instruments");
    }
    return {
      pairs: input.pairs.map((p) => {
        if (!IDS.has(p.instrumentId)) throw new Error("Unknown instrument");
        return { instrumentId: p.instrumentId, symbol: cleanSymbol(p.symbol) };
      }),
    };
  })
  .handler(async ({ data }) => {
    const { loadMarkets } = await import("./yahoo.server.ts");
    return loadMarkets(data.pairs);
  });

export const getBacktestHistory = createServerFn({ method: "POST" })
  .validator((input: { symbol: string; style: "scalping" | "intraday" }) => {
    if (!input || (input.style !== "scalping" && input.style !== "intraday")) throw new Error("Bad backtest request");
    return { symbol: cleanSymbol(input.symbol), style: input.style };
  })
  .handler(async ({ data }) => {
    const { loadBacktestHistory } = await import("./yahoo.server.ts");
    return loadBacktestHistory(data.symbol, data.style);
  });

export const getCalendar = createServerFn({ method: "GET" }).handler(async () => {
  const { loadCalendar } = await import("./yahoo.server.ts");
  return loadCalendar();
});

export const explainWithGrok = createServerFn({ method: "POST" })
  .validator((input: { facts: string }) => {
    if (!input || typeof input.facts !== "string") throw new Error("Missing facts");
    const facts = input.facts.trim().slice(0, 5000);
    if (facts.length < 40) throw new Error("Not enough evidence to explain");
    return { facts };
  })
  .handler(async ({ data }) => {
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false as const, error: "AI narration is unavailable in this environment. The evidence list above is the analysis." };
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "grok-4.5",
        max_tokens: 420,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "You explain a trading desk's already-computed evidence. Use only the facts given. Do not invent prices, patterns, news, or probabilities. Do not promise profit. Three short paragraphs: why it qualified, the risk, and what invalidates it. If a fact is missing, say it is not confirmed.",
          },
          { role: "user", content: data.facts },
        ],
      }),
    });
    if (!res.ok) return { ok: false as const, error: `AI narration failed (${res.status}). The evidence list still stands.` };
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = body.choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) return { ok: false as const, error: "AI narration returned nothing. Use the evidence list." };
    return { ok: true as const, text };
  });
