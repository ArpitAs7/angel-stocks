import { angelReady, angelQuotes, angelHistory, angelSearch } from "./angel.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url), p = url.searchParams;
    if (!angelReady(env)) return Response.json({ error: "Add the four Angel One secrets" }, { status: 501 });
    try {
      if (url.pathname === "/api/quotes")
        return Response.json([...(await angelQuotes(env, (p.get("s") || "").split(",").slice(0, 20))).values()]);
      if (url.pathname === "/api/search")
        return Response.json(await angelSearch(env, (p.get("q") || "").slice(0, 20)));
      if (url.pathname === "/api/history") {
        const i = ["5m", "15m", "60m", "1d"].includes(p.get("i")) ? p.get("i") : "1d";
        return Response.json(await angelHistory(env, p.get("s") || "", i));
      }
      return new Response("Not found", { status: 404 });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 502 });
    }
  }
};
