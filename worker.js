import { angelReady, angelQuotes, angelHistory, angelSearch } from "./angel.js";

import { rooms } from "./rooms.js";
export { Room } from "./rooms.js";
export { Collab } from "./collab.js";

// open-tab counter, kept so the Durable Object setup matches wrangler.jsonc
export class Online {
  async fetch() { return Response.json({ online: 1 }); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), p = url.searchParams;
    if (url.pathname.startsWith("/api/rooms")) return rooms(request, env);
    if (url.pathname.startsWith("/api/collab/"))
      return env.COLLAB.get(env.COLLAB.idFromName("site")).fetch(request);
    if (!angelReady(env)) return Response.json({ error: "Add the four Angel One secrets" }, { status: 501 });
    try {
      if (url.pathname === "/api/quotes")
        return Response.json([...(await angelQuotes(env, (p.get("s") || "").split(",").slice(0, 20))).values()]);
      if (url.pathname === "/api/search")
        return Response.json(await angelSearch(env, (p.get("q") || "").slice(0, 20)));
      if (url.pathname === "/api/history") {
        const i = ["1m", "5m", "15m", "30m", "60m", "1d"].includes(p.get("i")) ? p.get("i") : "1d";
        return Response.json(await angelHistory(env, p.get("s") || "", i));
      }
      return new Response("Not found", { status: 404 });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 502 });
    }
  }
};
