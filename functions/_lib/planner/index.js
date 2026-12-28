// Everything under /planner: sign-in, the app (behind Google login) and its API.
import { BASE, configured, sessionUser, login, callback, logout, page } from "./auth.js";
import { handleApi } from "./api.js";

const MANIFEST = {
  name: "RR Social Planner", short_name: "RR Planner", start_url: BASE + "/", scope: BASE + "/", id: BASE + "/",
  display: "standalone", background_color: "#faf7f2", theme_color: "#faf7f2",
  icons: [{ src: "/fieldguide-icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/fieldguide-icon-512.png", sizes: "512x512", type: "image/png" }],
};

// serveStatic(path) returns the embedded site file (or null). Static app files under /planner/app/ are public
// (they contain no data); the app page and the API need a signed-in, approved Google account.
export async function handlePlanner(request, env, ctx, serveStatic) {
  const url = new URL(request.url), path = url.pathname.replace(/\/+$/, "") || BASE;
  if (path === BASE + "/manifest.webmanifest") return new Response(JSON.stringify(MANIFEST), { headers: { "Content-Type": "application/manifest+json" } });
  if (path.startsWith(BASE + "/app/")) return serveStatic(path.slice(1)) || new Response("Not found", { status: 404 });
  if (!configured(env)) return page("Almost ready", "The planner's Google sign-in hasn't been set up yet.", false, 503);
  if (path === BASE + "/auth/login") return login(request, env);
  if (path === BASE + "/auth/callback") return callback(request, env);
  if (path === BASE + "/auth/logout") return logout();
  if (path === BASE + "/signed-out") return page("Signed out", "See you next time!", true);

  const user = await sessionUser(request, env);
  if (path.startsWith(BASE + "/api/")) {
    if (!user) return new Response(JSON.stringify({ error: "Please sign in again." }), { status: 401, headers: { "Content-Type": "application/json" } });
    try { return await handleApi(request, env, ctx, path.slice((BASE + "/api").length), user); }
    catch (e) { return new Response(JSON.stringify({ error: "Something went wrong: " + (e && e.message || e) }), { status: 500, headers: { "Content-Type": "application/json" } }); }
  }
  if (!user) return page("RR Social Planner", "Plan and track posts for our animals. Sign in with your Redemption Rescue or personal Google account.", true);
  // The app itself: one page; the browser handles views like /planner/posts/123 (all served the same shell).
  const shell = serveStatic("planner/app/index.html");
  return new Response(shell.body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
