// Angel One SmartAPI: live quotes and candles. Secrets stay in Cloudflare.
// Everything here throws or returns nothing on failure, so worker.js can fall back to Yahoo.
const BASE = "https://apiconnect.angelone.in/rest";
let session, busyUntil = 0, lastError, retryAt = 0, nextSearch = 0;
const tokens = new Map(); // "RELIANCE.NS" -> {exchange, token}

export const angelReady = (env) =>
  !!(env?.ANGEL_API_KEY && env.ANGEL_CLIENT_ID && env.ANGEL_PIN && env.ANGEL_TOTP_SECRET);

export async function totp(secret, now = Date.now()) {
  let bits = "";
  for (const c of secret.toUpperCase().replace(/[^A-Z2-7]/g, ""))
    bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  const bytes = new Uint8Array(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(4, Math.floor(now / 30000));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg.buffer));
  const o = h[19] & 15;
  const n = (((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000;
  return String(n).padStart(6, "0");
}

async function post(env, path, body, jwt) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", Accept: "application/json",
      "X-UserType": "USER", "X-SourceID": "WEB", "X-PrivateKey": env.ANGEL_API_KEY,
      "X-ClientLocalIP": "127.0.0.1", "X-ClientPublicIP": "127.0.0.1", "X-MACAddress": "00:00:00:00:00:00",
      ...(jwt && { Authorization: "Bearer " + jwt })
    },
    body: JSON.stringify(body)
  });
  const j = await res.json();
  if (!j.status) {
    if (res.status === 401 || /AG800[123]|AB1010/.test(j.errorcode || j.errorCode)) session = null;
    throw new Error("Angel One: " + (j.message || res.status));
  }
  return j.data;
}

// Workers can't await a promise started by another request, so only plain values are shared here.
async function login(env) {
  while (true) {
    if (session && Date.now() < session.until) return session.jwt;
    if (Date.now() < retryAt) throw new Error(lastError);
    if (Date.now() >= busyUntil) break;
    await new Promise((r) => setTimeout(r, 300)); // this request's own timer
  }
  busyUntil = Date.now() + 8000; // expires by itself if that request is cancelled
  try {
    const d = await post(env, "/auth/angelbroking/user/v1/loginByPassword",
      { clientcode: env.ANGEL_CLIENT_ID, password: env.ANGEL_PIN, totp: await totp(env.ANGEL_TOTP_SECRET) });
    session = { jwt: d.jwtToken.replace(/^Bearer /, ""), until: Date.now() + 6 * 3600000 };
    return session.jwt;
  } catch (e) {
    retryAt = Date.now() + 60000; // never hammer a failing login
    lastError = e.message;
    throw e;
  } finally { busyUntil = 0; }
}

async function lookup(env, symbol) {
  if (tokens.has(symbol)) return tokens.get(symbol);
  const m = symbol.match(/^(.+)\.(NS|BO)$/);
  // symbol search allows about 1 call a second: skip for now, try on a later refresh
  if (!m || Date.now() < nextSearch) return null;
  nextSearch = Date.now() + 1100;
  const exchange = m[2] === "NS" ? "NSE" : "BSE";
  const list = await post(env, "/secure/angelbroking/order/v1/searchScrip",
    { exchange, searchscrip: m[1] }, await login(env));
  const hit = list?.find((x) => x.tradingsymbol === m[1] + "-EQ") || list?.find((x) => x.tradingsymbol === m[1]);
  const found = hit ? { exchange, token: hit.symboltoken } : null;
  tokens.set(symbol, found);
  return found;
}

// returns a Map of symbol -> quote, holding only the symbols Angel One answered
export async function angelQuotes(env, symbols) {
  const out = new Map(), want = [], exchangeTokens = {};
  try {
    for (const s of symbols) {
      const t = await lookup(env, s);
      if (!t) continue;
      want.push([s, t]);
      (exchangeTokens[t.exchange] ||= []).push(t.token);
    }
    if (!want.length) return out;
    const d = await post(env, "/secure/angelbroking/market/v1/quote/",
      { mode: "FULL", exchangeTokens }, await login(env));
    for (const [s, t] of want) {
      const q = d.fetched.find((x) => x.exchange === t.exchange && x.symbolToken === t.token);
      if (q) out.set(s, { s, price: q.ltp, prev: q.close,
        time: Math.floor(Date.parse(q.exchFeedTime + " GMT+0530") / 1000) });
    }
  } catch (e) { console.log(e.message); }
  return out;
}

export async function angelHistory(env, symbol, i) {
  const [interval, days] = { "1m": ["ONE_MINUTE", 7], "5m": ["FIVE_MINUTE", 30], "15m": ["FIFTEEN_MINUTE", 30],
    "30m": ["THIRTY_MINUTE", 30], "60m": ["ONE_HOUR", 180], "1d": ["ONE_DAY", 1825] }[i];
  while (!tokens.has(symbol) && Date.now() < nextSearch) await new Promise((r) => setTimeout(r, 300));
  const t = await lookup(env, symbol);
  if (!t) throw new Error("No Angel One token");
  const ist = (ms) => new Date(ms + 19800000).toISOString().slice(0, 16).replace("T", " ");
  const rows = await post(env, "/secure/angelbroking/historical/v1/getCandleData",
    { exchange: t.exchange, symboltoken: t.token, interval,
      fromdate: ist(Date.now() - days * 86400000), todate: ist(Date.now()) }, await login(env));
  if (!rows?.length) throw new Error("No candles");
  return Object.fromEntries(rows.map(([time, ...v]) =>
    [i === "1d" ? time.slice(0, 10) : time.slice(0, 16) + "Z", v]));
}

export async function angelSearch(env, q) {
  const wait = nextSearch - Date.now();
  nextSearch = Math.max(Date.now(), nextSearch) + 1100;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const list = await post(env, "/secure/angelbroking/order/v1/searchScrip",
    { exchange: "NSE", searchscrip: q.toUpperCase() }, await login(env));
  return (list || []).filter((x) => x.tradingsymbol.endsWith("-EQ")).slice(0, 10).map((x) => {
    const s = x.tradingsymbol.slice(0, -3) + ".NS";
    tokens.set(s, { exchange: "NSE", token: x.symboltoken });
    return s;
  });
}
