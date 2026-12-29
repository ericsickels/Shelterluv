// Everything under /planner: sign-in, the app (behind Google login) and its API.
import { BASE, configured, sessionUser, login, callback, logout, page, calendarConnect } from "./auth.js";
import { handleApi, runWeekly } from "./api.js";
import { handleGpt, openapi } from "./gpt.js";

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
  if (path === BASE + "/privacy") return privacy();
  // ChatGPT (custom GPT Action): public schema, and key-protected endpoints (functions/_lib/planner/gpt.js)
  if (path === BASE + "/gpt/openapi.json") return new Response(JSON.stringify(openapi(url.origin), null, 2), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
  if (path.startsWith(BASE + "/gpt/")) return handleGpt(request, env, ctx, path.slice((BASE + "/gpt").length));
  if (!configured(env)) return page("Almost ready", "The planner's Google sign-in hasn't been set up yet.", false, 503);
  if (path === BASE + "/auth/login") return login(request, env);
  if (path === BASE + "/auth/callback") return callback(request, env);
  if (path === BASE + "/auth/logout") return logout();
  // Monday nudge, called by the small scheduled worker (worker/cron.js) with the shared CRON_KEY.
  if (path === BASE + "/cron/weekly" && request.method === "POST") {
    if (!env.CRON_KEY || request.headers.get("x-cron-key") !== env.CRON_KEY) return new Response("Forbidden", { status: 403 });
    try { return new Response(JSON.stringify(await runWeekly(env, ctx, "https://animals.redemptionrescueinc.com")), { headers: { "Content-Type": "application/json" } }); }
    catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: { "Content-Type": "application/json" } }); }
  }
  if (path === BASE + "/signed-out") return page("Signed out", "See you next time!", true);

  const user = await sessionUser(request, env);
  if (path.startsWith(BASE + "/api/")) {
    if (!user) return new Response(JSON.stringify({ error: "Please sign in again." }), { status: 401, headers: { "Content-Type": "application/json" } });
    try { return await handleApi(request, env, ctx, path.slice((BASE + "/api").length), user); }
    catch (e) { return new Response(JSON.stringify({ error: "Something went wrong: " + (e && e.message || e) }), { status: 500, headers: { "Content-Type": "application/json" } }); }
  }
  if (path === BASE + "/auth/calendar") return user ? calendarConnect(request, env) : Response.redirect(url.origin + BASE + "/auth/login?next=" + encodeURIComponent(BASE + "/settings"), 302);
  if (!user) return page("RR Social Planner", "Plan and track posts for our animals. Sign in with your Redemption Rescue or personal Google account.", true);
  // The app itself: one page; the browser handles views like /planner/posts/123 (all served the same shell).
  const shell = serveStatic("planner/app/index.html");
  return new Response(shell.body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

// Public privacy notice (Google requires one to publish the sign-in screen).
function privacy() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy · RR Social Planner</title><style>body{margin:0;background:#faf7f2;color:#2a2622;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
main{max-width:680px;margin:0 auto;padding:40px 22px}h1{line-height:1.2}h2{font-size:1.1em;margin-top:28px}</style></head><body><main>
<h1>RR Social Planner: privacy</h1>
<p>RR Social Planner is an internal tool used by Redemption Rescue Inc. staff to plan social media posts about animals in our care. It is not offered to the public.</p>
<h2>What we collect</h2>
<p>When an approved staff member signs in with Google, we receive only their name and email address, to confirm they are allowed to use the tool. We keep a sign-in cookie on their device so they stay signed in. We store the posts, notes and photos that staff add to the planner.</p>
<h2>How we use it</h2>
<p>This information is used only to run the planner. We do not sell or share it, and we do not use it for advertising.</p>
<h2>Where it is kept</h2>
<p>Data is stored with Cloudflare, which hosts the planner. Animal information comes from our Shelterluv account.</p>
<h2>Removing your data</h2>
<p>To have your information removed, email <a href="mailto:admin@redemptionrescueinc.com">admin@redemptionrescueinc.com</a>.</p>
</main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
