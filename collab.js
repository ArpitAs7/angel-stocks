// Optional collaboration accounts. All data lives in one Durable Object.
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
function code(groups) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return groups.map(n => [...crypto.getRandomValues(new Uint8Array(n))].map(x => abc[x % 32]).join("")).join("-");
}
class Fail extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const need = (ok, message, status) => { if (!ok) throw new Fail(message, status); };
const AVATARS = ["", "🦁", "🐯", "🦊", "🐼", "🦅", "🐘", "🚀", "📊"];
const without = (list, v) => list.filter(x => x !== v);

export class Collab {
  constructor(ctx) { this.db = ctx.storage; }

  async fetch(request) {
    try {
      const url = new URL(request.url), path = url.pathname.replace("/api/collab/", "");
      let body = {};
      if (request.method === "POST") {
        // blocks cross-site form posts
        need(request.headers.get("Origin") === url.origin && request.headers.get("Content-Type")?.startsWith("application/json"), "Request refused", 403);
        const raw = await request.text();
        need(raw.length < 40000, "Too large");
        body = JSON.parse(raw);
      } else need(path === "state" || path === "whoami", "Not found", 404);
      if (path === "register") return await this.register(body, request);
      if (path === "login") return await this.login(body);
      const token = request.headers.get("Cookie")?.match(/(?:^|; )sid=([a-f0-9]+)/)?.[1];
      const session = token && await this.db.get("s:" + await sha(token));
      need(session && session.exp > Date.now(), "Please log in", 401);
      const me = await this.db.get("u:" + session.id);
      if (path === "state") return this.state(me);
      // used by chart rooms on the server
      if (path === "whoami") {
        const other = await this.db.get("u:" + (url.searchParams.get("id") || "-"));
        const open = other && other.id !== me.id && !other.blocked.includes(me.id) && !me.blocked.includes(other.id);
        return Response.json({ me: { id: me.id, name: me.name }, other: open ? { id: other.id, name: other.name } : null });
      }
      if (path === "logout") {
        await this.db.delete("s:" + await sha(token));
        return Response.json({}, { headers: { "Set-Cookie": "sid=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict" } });
      }
      need(Object.hasOwn(this.actions, path), "Not found", 404);
      if (path === "key") return this.signIn(me, await this.actions.key.call(this, me));
      return Response.json(await this.actions[path].call(this, me, body) || {});
    } catch (e) {
      return Response.json({ error: e instanceof Fail ? e.message : "Something went wrong" }, { status: e.status || 500 });
    }
  }

  async freeName(name, ownId) {
    need(/^[A-Za-z0-9_]{3,20}$/.test(name || ""), "Username: 3–20 letters, numbers or _");
    const holder = await this.db.get("n:" + name.toLowerCase());
    need(!holder || holder === ownId, "That username is taken");
  }
  async signIn(user, extra = {}) {
    const token = random(32);
    for (const [k, s] of await this.db.list({ prefix: "s:" })) if (s.exp < Date.now()) await this.db.delete(k);
    await this.db.put("s:" + await sha(token), { id: user.id, exp: Date.now() + 365 * 864e5 });
    return Response.json(extra, { headers: { "Set-Cookie": `sid=${token}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Strict` } });
  }
  // the public ID finds you; this secret key is what signs you in
  async newKey(user) {
    const key = code([5, 5, 5, 5]);
    user.key = await sha(key);
    return key;
  }

  async register({ username, avatar }, request) {
    const ip = "ip:" + await sha(request.headers.get("CF-Connecting-IP") || ""), seen = await this.db.get(ip);
    const limit = seen && seen.until > Date.now() ? seen : { n: 0, until: Date.now() + 3600e3 };
    need(limit.n < 5, "Too many new accounts. Try again later.", 429);
    await this.freeName(username);
    let id;
    do id = "STK-" + code([4, 4]); while (await this.db.get("u:" + id));
    const user = { id, name: username, avatar: AVATARS.includes(avatar) ? avatar : "", created: Date.now(), seen: Date.now(), friends: [], in: [], out: [], blocked: [] };
    const key = await this.newKey(user);
    await this.db.put({ ["u:" + id]: user, ["n:" + username.toLowerCase()]: id, [ip]: { n: limit.n + 1, until: limit.until } });
    await this.newSpace(user, "My private space");
    return this.signIn(user, { key });
  }
  async byName(name) {
    const id = await this.db.get("n:" + String(name).toLowerCase());
    return id && this.db.get("u:" + id);
  }
  async login({ username, key }) {
    const user = await this.byName(username);
    need(user?.key && await sha(String(key).trim().toUpperCase()) === user.key, "Wrong username or login key", 401);
    return this.signIn(user);
  }
  async endSessions(id, keep) {
    for (const [k, s] of await this.db.list({ prefix: "s:" })) if (s.id === id && k !== keep) await this.db.delete(k);
  }

  async newSpace(owner, name) {
    const w = { id: random(8), name, owner: owner.id, members: [owner.id], items: [], log: [] };
    await this.db.put("w:" + w.id, w);
  }
  async spaces(id) { return [...(await this.db.list({ prefix: "w:" })).values()].filter(w => w.members.includes(id)); }
  async space(me, wid) {
    const w = await this.db.get("w:" + wid);
    need(w?.members.includes(me.id), "No access to that workspace", 403);
    return w;
  }
  async save(w, me, text) {
    w.log = [{ at: Date.now(), by: me.id, text }, ...w.log].slice(0, 30);
    await this.db.put("w:" + w.id, w);
  }
  async person(id) {
    const u = await this.db.get("u:" + id);
    return { id, name: u.name, avatar: u.avatar, created: u.created, online: Date.now() - u.seen < 45000 };
  }
  async state(me) {
    if (Date.now() - me.seen > 20000) { me.seen = Date.now(); await this.db.put("u:" + me.id, me); }
    const spaces = await this.spaces(me.id), people = {};
    const ids = new Set([me.id, ...me.friends, ...me.in, ...me.out, ...me.blocked]);
    for (const w of spaces) {
      w.items = w.items.filter(i => !me.blocked.includes(i.by));
      for (const x of [...w.members, ...w.items.map(i => i.by), ...w.log.map(l => l.by)]) ids.add(x);
    }
    for (const id of ids) people[id] = await this.person(id);
    return Response.json({ me: { ...people[me.id], online: true, friends: me.friends, in: me.in, out: me.out, blocked: me.blocked }, people, spaces },
      { headers: { "Cache-Control": "no-store" } });
  }
  // cuts every tie between two users, including shared access to each other's workspaces
  async unlink(me, other) {
    for (const [a, b] of [[me, other], [other, me]]) {
      for (const k of ["friends", "in", "out"]) a[k] = without(a[k], b.id);
      await this.db.put("u:" + a.id, a);
    }
    for (const w of await this.spaces(me.id)) {
      const gone = w.owner === me.id ? other.id : w.owner === other.id ? me.id : null;
      if (gone && w.members.includes(gone)) { w.members = without(w.members, gone); await this.db.put("w:" + w.id, w); }
    }
  }

  actions = {
    async link(me, { wid }) {
      const w = await this.space(me, wid);
      need(w.owner === me.id, "Only the owner can create a link", 403);
      const secret = random(32);
      w.link = { hash: await sha(secret), exp: Date.now() + 7 * 864e5 };
      await this.save(w, me, "created a private invite link");
      return { token: w.id + "." + secret };
    },
    async join(me, { token }) {
      const [wid, secret] = String(token || "").split(".");
      const w = await this.db.get("w:" + wid);
      need(w?.link && w.link.exp > Date.now() && w.link.hash === await sha(secret || ""), "This invite link is invalid or expired", 403);
      need(!me.blocked.includes(w.owner) && !(await this.db.get("u:" + w.owner)).blocked.includes(me.id), "Not allowed", 403);
      if (!w.members.includes(me.id)) { w.members.push(me.id); await this.save(w, me, "joined by private link"); }
      return { wid };
    },
    async profile(me, { username, avatar }) {
      await this.freeName(username, me.id);
      await this.db.delete("n:" + me.name.toLowerCase());
      me.name = username;
      me.avatar = AVATARS.includes(avatar) ? avatar : "";
      await this.db.put({ ["u:" + me.id]: me, ["n:" + username.toLowerCase()]: me.id });
    },
    async key(me) {
      const key = await this.newKey(me);
      await this.db.put("u:" + me.id, me);
      await this.endSessions(me.id);
      return { key };
    },
    async find(me, { id }) {
      const u = await this.db.get("u:" + String(id).trim().toUpperCase());
      need(u && !u.blocked.includes(me.id), "No user with that ID");
      return { user: await this.person(u.id) };
    },
    async friend(me, { id, action }) {
      const other = await this.db.get("u:" + id);
      need(other && other.id !== me.id, "No user with that ID");
      if (action === "request") {
        need(!other.blocked.includes(me.id) && !me.blocked.includes(id), "Request not possible");
        need(!me.friends.includes(id) && !me.out.includes(id) && !me.in.includes(id), "Already connected or pending");
        need(other.in.length < 50, "Request not possible");
        me.out.push(id); other.in.push(me.id);
      } else if (action === "accept") {
        need(me.in.includes(id), "No such request");
        me.in = without(me.in, id); other.out = without(other.out, me.id);
        me.friends.push(id); other.friends.push(me.id);
      } else if (action === "unblock") me.blocked = without(me.blocked, id);
      else {
        // reject, cancel, remove or block
        need(["reject", "remove", "block"].includes(action), "Unknown action");
        if (action === "block" && !me.blocked.includes(id)) me.blocked.push(id);
        return this.unlink(me, other);
      }
      await this.db.put({ ["u:" + me.id]: me, ["u:" + id]: other });
    },
    async space(me, { name }) {
      need(typeof name === "string" && name.trim() && name.length <= 40, "Give the workspace a name");
      need((await this.spaces(me.id)).filter(w => w.owner === me.id).length < 10, "Workspace limit reached");
      await this.newSpace(me, name.trim());
    },
    async member(me, { wid, id, action }) {
      const w = await this.space(me, wid);
      if (action === "add") {
        need(w.owner === me.id && me.friends.includes(id), "Only the owner can add a collaborator");
        need(!w.members.includes(id), "Already a member");
        w.members.push(id);
      } else {
        need((w.owner === me.id || id === me.id) && id !== w.owner, "Not allowed");
        w.members = without(w.members, id);
      }
      await this.save(w, me, `${action === "add" ? "added" : "removed"} ${(await this.person(id)).name}`);
    },
    async add(me, { wid, type, symbol, text, data }) {
      const w = await this.space(me, wid);
      symbol = String(symbol || "").trim().toUpperCase();
      if (symbol && !/\.(NS|BO)$|^\^/.test(symbol)) symbol += ".NS";
      need(["watch", "note", "comment", "drawing"].includes(type) && /^[A-Z0-9^&.\-]{1,24}$/.test(symbol), "Enter a valid stock symbol");
      text = String(text || "").trim();
      need(text.length <= 1000 && (text || !["note", "comment"].includes(type)), "Write up to 1,000 characters");
      if (type === "drawing") need(Array.isArray(data) && data.length && JSON.stringify(data).length <= 20000, "No drawings, or too many to share");
      need(w.items.length < 60, "Workspace is full. Delete something first.");
      w.items.unshift({ id: random(8), type, symbol, text, data: type === "drawing" ? data : undefined, by: me.id, at: Date.now() });
      await this.save(w, me, `shared a ${type === "watch" ? "watchlist stock" : type}: ${symbol}`);
    },
    async remove(me, { wid, item }) {
      const w = await this.space(me, wid), found = w.items.find(i => i.id === item);
      need(found && (found.by === me.id || w.owner === me.id), "Not allowed");
      w.items = w.items.filter(i => i !== found);
      await this.save(w, me, `deleted a ${found.type}: ${found.symbol}`);
    },
  };
}
