# RICHGANGFX AI — review snapshot

Analysis desk for XAUUSD, US30, GBPJPY, and NAS100. It scores setups and can send a phone alert when one confirms. It does not place orders and it does not promise a win rate.

This repository is a temporary copy for review. It is not the live deployment.

## Run

```bash
npm install
npm run dev
```

The dev server listens on port 8080. Market history comes from Yahoo Finance (gold and index futures proxies, GBPJPY spot). There is no broker bid/ask.

## Where the desk lives

- `src/lib/desk/engine.ts` — ten setup models, gates, scoring, live confirmation
- `src/lib/desk/market-structure.ts` — swings, BOS, CHOCH, MSS, zones, sweeps
- `src/lib/desk/backtest.ts` — next-bar fill; same-bar stop and target counts as a stop
- `src/lib/desk/instruments.ts` — symbols, default score 85, estimated spreads
- `src/components/desk/` — terminal UI
- `src/lib/alerts/` — background scan and web push
- `src/lib/market/yahoo.server.ts` — candle fetch
- `public/sw.js` — push handler only
- `migrations/0002_alerts.sql` — device rows for alerts (no user accounts)

## Current confirmation rules

- Intraday confirms at score 85 or higher, and the setup candle must close in the signal direction.
- Structure uses the latest BOS, CHOCH, or MSS in the lookback, not an older one.
- 30-minute scalps are shown as Developing. They are not confirmed and they are not alerted. The backtest can still replay them.
- A 60-day vendor-history test of those rules was a small positive hypothetical R for intraday and negative for scalps. One window, estimated costs, no news replay. Not a forecast.

## Not included

`node_modules`, the production build, and local environment files. Install dependencies yourself. Do not commit API keys.
