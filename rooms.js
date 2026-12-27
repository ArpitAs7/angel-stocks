// Collaborative Chart Room: D1 keeps everything, one Durable Object per room keeps people in sync.
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, name TEXT, symbol TEXT, tf TEXT, owner TEXT, archived INTEGER DEFAULT 0, created INTEGER)",
  "CREATE TABLE IF NOT EXISTS members(room TEXT, user TEXT, name TEXT, role TEXT, status TEXT, accessed INTEGER, PRIMARY KEY(room,user))",
  "CREATE TABLE IF NOT EXISTS links(token TEXT PRIMARY KEY, room TEXT, role TEXT, expires INTEGER)",
  "CREATE TABLE IF NOT EXISTS shapes(id TEXT, room TEXT, author TEXT, author_name TEXT, symbol TEXT, data TEXT, created INTEGER, version INTEGER, deleted INTEGER DEFAULT 0, PRIMARY KEY(room,id))",
  "CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT, user TEXT, shape TEXT, before TEXT, after TEXT, version INTEGER, state TEXT, at INTEGER)",
  "CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT, user TEXT, name TEXT, text TEXT, reply INTEGER, price REAL, symbol TEXT, at INTEGER)",
];
const TOOLS = ["trend","hline","vline","support","resistance","fib","fibext","rect","ellipse","triangle","arrow","brush","text","price","measure"];
const TF = ["1m","5m","15m","30m","60m","1d"];
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const validSymbol = s => /^(\^[A-Z0-9]{2,20}|[A-Z0-9&\-]{1,20}\.NS)$/.test(s);
let ready = false;
async function database(env) {
  if (!ready) { await env.DB.batch(SCHEMA.map(q => env.DB.prepare(q))); ready = true; }
  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  return { run: (s, ...a) => q(s, ...a).run(), one: (s, ...a) => q(s, ...a).first(), all: async (s, ...a) => (await q(s, ...a).all()).results };
}
// asks the existing account system who owns this session cookie
async function identify(env, request, lookup = "") {
  const url = new URL("/api/collab/whoami?id=" + encodeURIComponent(lookup), request.url);
  const res = await env.COLLAB.get(env.COLLAB.idFromName("site")).fetch(new Request(url, { headers: { Cookie: request.headers.get("Cookie") || "" } }));
  return res.ok ? res.json() : null;
}
const reply = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function rooms(request, env) {
  if (!env.DB || !env.ROOM || !env.COLLAB) return reply({ error: "Chart rooms are not set up on the server" }, 503);
  const url = new URL(request.url), path = url.pathname.replace("/api/rooms", "").slice(1);
  // same-origin only, for both changes and the live socket
  if ((request.method === "POST" || path === "socket") && request.headers.get("Origin") !== url.origin) return reply({ error: "Request refused" }, 403);
  const who = await identify(env, request);
  if (!who) return reply({ error: "Please log in on the Collaborate tab first" }, 401);
  const db = await database(env), me = who.me;

  if (path === "socket") {
    const room = url.searchParams.get("room") || "";
    if (!await db.one("SELECT 1 FROM members WHERE room=? AND user=? AND status='joined'", room, me.id)) return reply({ error: "No access" }, 403);
    const headers = new Headers(request.headers);
    headers.set("X-Room", room); headers.set("X-User", me.id);
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(new Request(request.url, { headers }));
  }
  if (request.method === "GET") return reply({ me, rooms: await db.all(
    "SELECT r.id, r.name, r.symbol, r.archived, m.role, m.status FROM members m JOIN rooms r ON r.id=m.room WHERE m.user=? ORDER BY m.accessed DESC LIMIT 50", me.id) });

  const body = await request.json().catch(() => ({}));
  const join = (room, role, status) => db.run("INSERT INTO members VALUES(?,?,?,?,?,?) ON CONFLICT(room,user) DO UPDATE SET status=excluded.status", room, me.id, me.name, role, status, Date.now());
  async function create(name, symbol, tf) {
    const owned = await db.one("SELECT COUNT(*) AS n FROM rooms WHERE owner=?", me.id);
    if (owned.n >= 20) return null;
    const id = "ROOM-" + random(5).toUpperCase();
    await db.run("INSERT INTO rooms(id,name,symbol,tf,owner,created) VALUES(?,?,?,?,?,?)", id, name, symbol, tf, me.id, Date.now());
    await join(id, "owner", "joined");
    return id;
  }
  if (path === "create") {
    const name = String(body.name || "").trim().slice(0, 50), symbol = String(body.symbol || "").toUpperCase();
    if (!name || !validSymbol(symbol)) return reply({ error: "Enter a name and an NSE symbol such as TCS.NS" }, 400);
    const id = await create(name, symbol, "1d");
    return id ? reply({ id }) : reply({ error: "You can own up to 20 rooms" }, 400);
  }
  if (path === "join") {
    const link = await db.one("SELECT * FROM links WHERE token=? AND expires>?", await sha(String(body.token)), Date.now());
    if (!link) return reply({ error: "This invitation link has expired or was replaced" }, 404);
    await join(link.room, link.role, "joined");
    return reply({ id: link.room });
  }
  const member = await db.one("SELECT * FROM members WHERE room=? AND user=?", body.room || "", me.id);
  if (!member) return reply({ error: "No access to that room" }, 403);
  if (path === "answer") {
    if (body.accept) await db.run("UPDATE members SET status='joined', accessed=? WHERE room=? AND user=?", Date.now(), body.room, me.id);
    else if (member.role !== "owner") await db.run("DELETE FROM members WHERE room=? AND user=?", body.room, me.id);
    return reply({});
  }
  if (member.status !== "joined") return reply({ error: "Accept the invitation first" }, 403);
  if (path === "duplicate") {
    const from = await db.one("SELECT * FROM rooms WHERE id=?", body.room);
    const id = await create((from.name + " (copy)").slice(0, 50), from.symbol, from.tf);
    if (!id) return reply({ error: "You can own up to 20 rooms" }, 400);
    await db.run("INSERT INTO shapes SELECT id, ?, author, author_name, symbol, data, created, version, deleted FROM shapes WHERE room=? AND deleted=0", id, body.room);
    return reply({ id });
  }
  if (member.role !== "owner") return reply({ error: "Only the room owner can do that" }, 403);
  if (path === "archive") await db.run("UPDATE rooms SET archived=1-archived WHERE id=?", body.room);
  else if (path === "delete") for (const t of ["members", "links", "shapes", "history", "chat"]) await db.run(`DELETE FROM ${t} WHERE room=?`, body.room);
  else return reply({ error: "Not found" }, 404);
  if (path === "delete") await db.run("DELETE FROM rooms WHERE id=?", body.room);
  // make everyone in the room reload its state
  await env.ROOM.get(env.ROOM.idFromName(body.room)).fetch(new Request(new URL("/refresh", url), { headers: { "X-Room": body.room } }));
  return reply({});
}

// accept only well-formed drawings
function clean(data) {
  if (!data || !TOOLS.includes(data.tool) || !Array.isArray(data.pts) || !data.pts.length || data.pts.length > 600) return null;
  if (!data.pts.every(p => Number.isFinite(p?.t) && Number.isFinite(p?.p))) return null;
  return { tool: data.tool, pts: data.pts.map(p => ({ t: p.t, p: p.p })), color: /^#[0-9a-f]{6}$/i.test(data.color) ? data.color : "#e6edf3",
    width: [1, 2, 4].includes(data.width) ? data.width : 2, text: String(data.text || "").slice(0, 200) };
}

export class Room {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.queue = Promise.resolve(); }
  async fetch(request) {
    const room = request.headers.get("X-Room");
    if (new URL(request.url).pathname === "/refresh") { await this.sync(room); return new Response("ok"); }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ room, user: request.headers.get("X-User"), cookie: request.headers.get("Cookie"), url: request.url });
    await this.sync(room);
    return new Response(null, { status: 101, webSocket: client });
  }
  sockets() { return this.ctx.getWebSockets().filter(s => s.readyState === 1); }
  send(socket, message) { try { socket.send(JSON.stringify(message)); } catch {} }
  cast(message, except) { for (const s of this.sockets()) if (s !== except) this.send(s, message); }
  // sends each person the full saved state, and drops anyone who lost access
  async sync(room, only) {
    const db = await database(this.env);
    const info = await db.one("SELECT * FROM rooms WHERE id=?", room);
    const members = await db.all("SELECT user, name, role, status FROM members WHERE room=?", room);
    const shapes = info ? await db.all("SELECT * FROM shapes WHERE room=? AND deleted=0 ORDER BY created", room) : [];
    const chat = info ? (await db.all("SELECT * FROM chat WHERE room=? ORDER BY id DESC LIMIT 200", room)).reverse() : [];
    const online = new Set(this.sockets().map(s => s.deserializeAttachment().user));
    for (const s of only ? [only] : this.sockets()) {
      const { user } = s.deserializeAttachment(), mine = members.find(m => m.user === user && m.status === "joined");
      if (!info || !mine) { this.send(s, { type: "gone" }); try { s.close(4003, "No access"); } catch {} continue; }
      this.send(s, { type: "state", room: info, you: user, role: mine.role, members: members.map(m => ({ ...m, online: online.has(m.user) })), shapes: shapes.map(x => this.shape(x)), chat });
    }
  }
  shape(row) { return { ...JSON.parse(row.data), id: row.id, author: row.author, authorName: row.author_name, symbol: row.symbol, created: row.created, version: row.version }; }
  // one message at a time, so simultaneous edits cannot overwrite each other
  webSocketMessage(socket, raw) {
    return this.queue = this.queue.then(() => this.handle(socket, raw)).catch(() => this.send(socket, { type: "error", text: "That change could not be saved" }));
  }
  async webSocketClose(socket) {
    const a = socket.deserializeAttachment();
    try { socket.close(); } catch {}
    this.cast({ type: "left", user: a.user }, socket);
    await this.sync(a.room);
  }
  async handle(socket, raw) {
    if (typeof raw !== "string" || raw.length > 40000) return;
    const m = JSON.parse(raw), a = socket.deserializeAttachment(), db = await database(this.env);
    // role is read on every message, so removal and demotion apply at once
    const me = await db.one("SELECT * FROM members WHERE room=? AND user=? AND status='joined'", a.room, a.user);
    const info = await db.one("SELECT * FROM rooms WHERE id=?", a.room);
    if (!me || !info) return this.sync(a.room, socket);
    const fail = text => this.send(socket, { type: "error", text });
    if (m.type === "ping") return this.send(socket, { type: "pong" });
    if (m.type === "cursor") return Number.isFinite(m.t) && Number.isFinite(m.p) ? this.cast({ type: "cursor", user: a.user, name: me.name, t: m.t, p: m.p }, socket) : null;
    if (m.type === "chat") {
      const text = String(m.text || "").trim().slice(0, 500);
      if (!text) return;
      await db.run("INSERT INTO chat(room,user,name,text,reply,price,symbol,at) VALUES(?,?,?,?,?,?,?,?)", a.room, a.user, me.name, text, Number.isInteger(m.reply) ? m.reply : null, Number.isFinite(m.price) ? m.price : null, info.symbol, Date.now());
      return this.cast({ type: "chat", message: await db.one("SELECT * FROM chat WHERE room=? ORDER BY id DESC LIMIT 1", a.room) });
    }
    if (m.type === "invite" || m.type === "role" || m.type === "remove" || m.type === "link") {
      if (me.role !== "owner") return fail("Only the owner can manage people");
      const role = m.role === "viewer" ? "viewer" : "editor";
      if (m.type === "invite") {
        const found = await identify(this.env, new Request(a.url, { headers: { Cookie: a.cookie } }), String(m.id || "").trim().toUpperCase());
        if (!found?.other) return fail("No user with that ID");
        await db.run("INSERT OR IGNORE INTO members VALUES(?,?,?,?,?,?)", a.room, found.other.id, found.other.name, role, "invited", Date.now());
      } else if (m.type === "link") {
        const token = random(24);
        await db.run("DELETE FROM links WHERE room=?", a.room);
        await db.run("INSERT INTO links VALUES(?,?,?,?)", await sha(token), a.room, role, Date.now() + 7 * 864e5);
        return this.send(socket, { type: "link", token });
      } else if (m.id === a.user) return;
      else if (m.type === "role") await db.run("UPDATE members SET role=? WHERE room=? AND user=?", role, a.room, m.id);
      else {
        await db.run("DELETE FROM members WHERE room=? AND user=?", a.room, m.id);
        await db.run("DELETE FROM links WHERE room=?", a.room);
      }
      return this.sync(a.room);
    }
    if (me.role === "viewer" || info.archived) return fail(info.archived ? "This room is archived (read only)" : "Viewers cannot change the chart");
    if (m.type === "view") {
      if (!validSymbol(m.symbol) || !TF.includes(m.tf)) return fail("Unsupported symbol or timeframe");
      await db.run("UPDATE rooms SET symbol=?, tf=? WHERE id=?", m.symbol, m.tf, a.room);
      return this.cast({ type: "view", symbol: m.symbol, tf: m.tf, by: me.name });
    }
    const current = id => db.one("SELECT * FROM shapes WHERE room=? AND id=?", a.room, id);
    const publish = async id => {
      const row = await current(id);
      this.cast(row.deleted ? { type: "removed", id } : { type: "shape", shape: this.shape(row) });
    };
    // writes one new version of a drawing; data === null means deleted
    const write = async (row, data) => {
      await db.run("UPDATE shapes SET data=?, deleted=?, version=? WHERE room=? AND id=?", data ?? row.data, data === null ? 1 : 0, row.version + 1, a.room, row.id);
      return row.version + 1;
    };
    const remember = async (id, before, after, version) => {
      await db.run("UPDATE history SET state='dead' WHERE room=? AND user=? AND state='undone'", a.room, a.user);
      await db.run("INSERT INTO history(room,user,shape,before,after,version,state,at) VALUES(?,?,?,?,?,?,?,?)", a.room, a.user, id, before, after, version, "done", Date.now());
    };
    if (m.type === "add") {
      const data = clean(m.shape), id = String(m.shape?.id || "");
      if (!data || !/^[a-z0-9]{8,32}$/.test(id)) return fail("Invalid drawing");
      // a resend after reconnecting must not create a copy
      if (await current(id)) return publish(id);
      const count = await db.one("SELECT COUNT(*) AS n FROM shapes WHERE room=? AND deleted=0", a.room);
      if (count.n >= 500) return fail("This room has 500 drawings. Delete some first.");
      const json = JSON.stringify(data);
      await db.run("INSERT INTO shapes VALUES(?,?,?,?,?,?,?,1,0)", id, a.room, a.user, me.name, info.symbol, json, Date.now());
      await remember(id, null, json, 1);
      return publish(id);
    }
    if (m.type === "update" || m.type === "delete") {
      const row = await current(m.id), data = m.type === "update" ? clean(m.shape) : null;
      if (!row || row.deleted || (m.type === "update" && !data)) return;
      // someone else changed it first: keep theirs and tell the sender
      if (row.version !== m.version) { fail("Someone else changed that drawing first"); return publish(row.id); }
      const json = data && JSON.stringify(data);
      await remember(row.id, row.data, json, await write(row, json));
      return publish(row.id);
    }
    if (m.type === "undo" || m.type === "redo") {
      const undo = m.type === "undo";
      const h = await db.one(`SELECT * FROM history WHERE room=? AND user=? AND state=? ORDER BY seq ${undo ? "DESC" : "ASC"} LIMIT 1`, a.room, a.user, undo ? "done" : "undone");
      if (!h) return;
      const row = await current(h.shape);
      if (!row || row.version !== h.version) {
        await db.run("UPDATE history SET state='dead' WHERE seq=?", h.seq);
        return fail("Skipped: someone else has changed that drawing since");
      }
      const version = await write(row, undo ? h.before : h.after);
      await db.run("UPDATE history SET state=?, version=? WHERE seq=?", undo ? "undone" : "done", version, h.seq);
      // the step before this one now points at the new version number
      const next = await db.one(`SELECT seq FROM history WHERE room=? AND user=? AND shape=? AND state=? AND seq<>? ORDER BY seq ${undo ? "DESC" : "ASC"} LIMIT 1`, a.room, a.user, h.shape, undo ? "done" : "undone", h.seq);
      if (next) await db.run("UPDATE history SET version=? WHERE seq=?", version, next.seq);
      return publish(h.shape);
    }
  }
}
