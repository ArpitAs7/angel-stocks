# angel-stocks
NSE watchlist and candle chart using Angel One SmartAPI, on Cloudflare Workers.

Local: create `.dev.vars` with ANGEL_API_KEY, ANGEL_CLIENT_ID, ANGEL_PIN, ANGEL_TOTP_SECRET, then `npx wrangler dev`.
Live: `npx wrangler deploy`, then `npx wrangler secret put NAME` for each of the four.
update
