// The planner as an MCP server (ChatGPT "Plugins → Add custom MCP server", or a Claude connector), protected by
// OAuth 2.1: the planner is its own authorization server, and signing in uses the planner's Google login.
//   /planner/mcp                    MCP endpoint (streamable HTTP, JSON responses)
//   /.well-known/oauth-protected-resource[/planner/mcp]   resource metadata (RFC 9728)
//   /.well-known/oauth-authorization-server                authorization server metadata (RFC 8414)
//   /planner/oauth/register | authorize | token            DCR (RFC 7591), consent, tokens (PKCE S256 required)
// Client ids can also be Client ID Metadata Document URLs. Only hashes of codes and tokens are stored.
import { BASE, sessionUser } from "./auth.js";
import { gptRoute } from "./gpt.js";

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const rand = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id" };
const json = (d, status = 200, extra = {}) => new Response(JSON.stringify(d), { status, headers: Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, CORS, extra) });
const oauthErr = (error, desc, status = 400) => json({ error, error_description: desc }, status);
const ACCESS_TTL = 3600, REFRESH_TTL = 90 * 86400, CODE_TTL = 600;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, name TEXT, redirect_uris TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS oauth_codes (hash TEXT PRIMARY KEY, client_id TEXT, client_name TEXT, redirect_uri TEXT, challenge TEXT, user TEXT, scope TEXT, expires INTEGER)`,
  `CREATE TABLE IF NOT EXISTS oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT, client_id TEXT, client_name TEXT, user TEXT, scope TEXT, expires INTEGER, created_at TEXT, last_used TEXT)`,
];
let ready = null;
const ensure = (db) => (ready = ready || db.batch(SCHEMA.map((q) => db.prepare(q))).catch((e) => { ready = null; throw e; }));

// ---------- discovery ----------
export function wellKnown(path, origin) {
  if (path === "/.well-known/oauth-protected-resource" || path === "/.well-known/oauth-protected-resource" + BASE + "/mcp")
    return json({ resource: origin + BASE + "/mcp", authorization_servers: [origin], scopes_supported: ["planner"], bearer_methods_supported: ["header"], resource_name: "RR Social Planner" });
  if (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/openid-configuration")
    return json({
      issuer: origin, authorization_endpoint: origin + BASE + "/oauth/authorize", token_endpoint: origin + BASE + "/oauth/token",
      registration_endpoint: origin + BASE + "/oauth/register", scopes_supported: ["planner"], response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"], client_id_metadata_document_supported: true,
    });
  return null;
}

// ---------- clients ----------
const okRedirect = (u) => { try { const x = new URL(u); return x.protocol === "https:" || x.hostname === "localhost" || x.hostname === "127.0.0.1"; } catch (e) { return false; } };
async function findClient(db, clientId) {
  if (/^https:\/\//.test(clientId)) {   // Client ID Metadata Document
    try {
      const r = await fetch(clientId, { headers: { Accept: "application/json" } });
      const d = await r.json();
      if (d.client_id && d.client_id !== clientId) return null;
      return { id: clientId, name: d.client_name || new URL(clientId).hostname, redirect_uris: d.redirect_uris || [] };
    } catch (e) { return null; }
  }
  const row = await db.prepare("SELECT * FROM oauth_clients WHERE id = ?").bind(clientId).first();
  return row ? { id: row.id, name: row.name, redirect_uris: JSON.parse(row.redirect_uris || "[]") } : null;
}
async function register(request, db) {
  const b = await request.json().catch(() => ({}));
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter(okRedirect).slice(0, 10) : [];
  if (!uris.length) return oauthErr("invalid_redirect_uri", "redirect_uris (https) are required");
  const id = "rrpc_" + rand(12), name = String(b.client_name || "Assistant").slice(0, 80), now = Math.floor(Date.now() / 1000);
  await db.prepare("INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)").bind(id, name, JSON.stringify(uris), new Date().toISOString()).run();
  return json({ client_id: id, client_id_issued_at: now, client_name: name, redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }, 201);
}

// ---------- authorize (consent screen) ----------
async function signForm(env, fields) { return hex(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", enc.encode("oauth:" + env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), enc.encode(JSON.stringify(fields)))); }
const escH = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function htmlPage(title, body) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escH(title)} · RR Planner</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#faf7f2;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#2a2622}
.box{max-width:420px;margin:24px;padding:28px 26px;border-radius:18px;background:#fff;box-shadow:0 6px 30px rgba(60,40,20,.12)}img{width:64px;height:64px;border-radius:16px}h1{font-size:1.35em;margin:12px 0 8px}
ul{padding-left:20px;color:#4a433c}li{margin:4px 0}.muted{color:#7a716a;font-size:.9em}.row{display:flex;gap:10px;margin-top:18px}
button{flex:1;padding:12px;border-radius:999px;border:1px solid #e8e1d7;background:#fff;font:inherit;font-weight:700;cursor:pointer}button.go{background:#222;color:#fff;border-color:#222}</style></head>
<body><div class="box"><img src="/fieldguide-icon-180.png" alt="">${body}</div></body></html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" } });
}
const backTo = (redirect, params) => { const u = new URL(redirect); Object.entries(params).forEach(([k, v]) => v != null && u.searchParams.set(k, v)); return Response.redirect(u.toString(), 302); };

async function authorize(request, env, db) {
  const url = new URL(request.url);
  const P = request.method === "POST" ? Object.fromEntries(await request.formData()) : Object.fromEntries(url.searchParams);
  const fields = { client_id: P.client_id || "", redirect_uri: P.redirect_uri || "", state: P.state || "", code_challenge: P.code_challenge || "", scope: P.scope || "planner" };
  const client = fields.client_id && (await findClient(db, fields.client_id));
  if (!client) return htmlPage("Unknown app", "<h1>Unknown app</h1><p>This connection request isn't from a registered app. Start the connection again from ChatGPT.</p>");
  if (!client.redirect_uris.includes(fields.redirect_uri)) return htmlPage("Bad request", "<h1>Something's off</h1><p>The app's return address doesn't match. Start the connection again from ChatGPT.</p>");
  if (P.response_type && P.response_type !== "code") return backTo(fields.redirect_uri, { error: "unsupported_response_type", state: fields.state });
  if (!fields.code_challenge || (P.code_challenge_method && P.code_challenge_method !== "S256")) return backTo(fields.redirect_uri, { error: "invalid_request", error_description: "PKCE S256 required", state: fields.state });

  const user = await sessionUser(request, env);
  if (!user) return Response.redirect(url.origin + BASE + "/auth/login?next=" + encodeURIComponent(url.pathname + url.search), 302);

  if (request.method === "POST") {
    if (P.sig !== (await signForm(env, Object.assign({ user }, fields)))) return htmlPage("Expired", "<h1>That took too long</h1><p>Start the connection again from ChatGPT.</p>");
    if (P.decision !== "allow") return backTo(fields.redirect_uri, { error: "access_denied", state: fields.state });
    const code = rand(24);
    await db.prepare("INSERT INTO oauth_codes (hash, client_id, client_name, redirect_uri, challenge, user, scope, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(await sha(code), client.id, client.name, fields.redirect_uri, fields.code_challenge, user, "planner", Date.now() + CODE_TTL * 1000).run();
    return backTo(fields.redirect_uri, { code, state: fields.state, iss: url.origin });
  }
  const sig = await signForm(env, Object.assign({ user }, fields));
  const hidden = Object.entries(Object.assign({}, fields, { sig })).map(([k, v]) => `<input type="hidden" name="${k}" value="${escH(v)}">`).join("");
  return htmlPage("Allow access", `<h1>Connect ${escH(client.name)} to RR Social Planner?</h1>
<p>${escH(client.name)} will be able to:</p><ul><li>See your animals, events and posts</li><li>Create planned posts and change their text, photos, song and time</li></ul>
<p class="muted">It can't delete posts or mark them as posted. You can disconnect it any time in the planner's Settings. Signed in as ${escH(user)}.</p>
<form method="post">${hidden}<div class="row"><button name="decision" value="deny">Cancel</button><button class="go" name="decision" value="allow">Allow</button></div></form>`);
}

// ---------- token ----------
async function issue(db, client_id, client_name, user, scope) {
  const access = "rrpa_" + rand(24), refresh = "rrpr_" + rand(24), now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO oauth_tokens (hash, kind, client_id, client_name, user, scope, expires, created_at) VALUES (?, 'access', ?, ?, ?, ?, ?, ?)").bind(await sha(access), client_id, client_name, user, scope, Date.now() + ACCESS_TTL * 1000, now),
    db.prepare("INSERT INTO oauth_tokens (hash, kind, client_id, client_name, user, scope, expires, created_at) VALUES (?, 'refresh', ?, ?, ?, ?, ?, ?)").bind(await sha(refresh), client_id, client_name, user, scope, Date.now() + REFRESH_TTL * 1000, now),
    db.prepare("DELETE FROM oauth_tokens WHERE expires < ?").bind(Date.now()),
  ]);
  return json({ access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token: refresh, scope });
}
async function token(request, db) {
  let P = {};
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) P = await request.json().catch(() => ({}));
  else P = Object.fromEntries(await request.formData().catch(() => new FormData()));
  const basic = /^Basic\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (basic && !P.client_id) { try { P.client_id = decodeURIComponent(atob(basic[1]).split(":")[0]); } catch (e) {} }
  if (P.grant_type === "authorization_code") {
    const row = await db.prepare("SELECT * FROM oauth_codes WHERE hash = ?").bind(await sha(P.code || "")).first();
    if (row) await db.prepare("DELETE FROM oauth_codes WHERE hash = ?").bind(row.hash).run();   // one use only
    if (!row || row.expires < Date.now()) return oauthErr("invalid_grant", "Code expired or already used");
    if (P.client_id && P.client_id !== row.client_id) return oauthErr("invalid_grant", "Wrong client");
    if (P.redirect_uri && P.redirect_uri !== row.redirect_uri) return oauthErr("invalid_grant", "Wrong redirect_uri");
    const challenge = b64url(await crypto.subtle.digest("SHA-256", enc.encode(P.code_verifier || "")));
    if (challenge !== row.challenge) return oauthErr("invalid_grant", "PKCE check failed");
    return issue(db, row.client_id, row.client_name, row.user, row.scope);
  }
  if (P.grant_type === "refresh_token") {
    const row = await db.prepare("SELECT * FROM oauth_tokens WHERE hash = ? AND kind = 'refresh'").bind(await sha(P.refresh_token || "")).first();
    if (!row || row.expires < Date.now()) return oauthErr("invalid_grant", "Refresh token expired or revoked");
    if (P.client_id && P.client_id !== row.client_id) return oauthErr("invalid_grant", "Wrong client");
    await db.prepare("DELETE FROM oauth_tokens WHERE hash = ?").bind(row.hash).run();   // rotate
    return issue(db, row.client_id, row.client_name, row.user, row.scope);
  }
  return oauthErr("unsupported_grant_type", "Use authorization_code or refresh_token");
}

// ---------- connected apps (Settings) ----------
export async function connections(env) {
  await ensure(env.PLANNER_DB);
  const { results } = await env.PLANNER_DB.prepare(`SELECT client_id, client_name, MIN(created_at) AS since, MAX(last_used) AS last_used FROM oauth_tokens
    WHERE kind = 'refresh' AND expires > ? GROUP BY client_id, client_name ORDER BY since`).bind(Date.now()).all();
  return results.map((r) => ({ clientId: r.client_id, name: r.client_name, since: r.since, lastUsed: r.last_used }));
}
export async function disconnect(env, clientId) {
  await ensure(env.PLANNER_DB);
  await env.PLANNER_DB.prepare("DELETE FROM oauth_tokens WHERE client_id = ?").bind(clientId).run();
}

// ---------- MCP ----------
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const str = { type: "string" };
const postProps = {
  animalIds: { type: "array", items: str, description: "Shelterluv ids (from list_animals) of the animal(s) the post is about. Leave out for event or general posts." },
  eventTitle: { type: "string", description: "For a post about an event: the event's name." },
  title: { type: "string", description: "Short internal title for Eric's lists (needed for general posts with no animal or event)." },
  channels: { type: "string", enum: ["fb", "ig", "both"], description: "Where it will be posted." },
  scheduledAt: { type: "string", description: "When to post, Indiana time, like 2027-01-07T09:00. Applies to both channels." },
  fbScheduledAt: { type: "string", description: "Optional different time for Facebook only." },
  igScheduledAt: { type: "string", description: "Optional different time for Instagram only." },
  facebookText: { type: "string", description: "The full Facebook post." },
  instagramText: { type: "string", description: "The full Instagram caption with hashtags (30 max)." },
  song: { type: "object", properties: { title: str, artist: str }, description: "Instagram song." },
  photoIds: { type: "array", items: str, description: "photoId values from get_animal, in posting order. Leave out on a new animal post to use the first three photos." },
  usesVideo: { type: "boolean" }, videoNote: { type: "string" }, notes: { type: "string", description: "Private notes for Eric." },
};
const TOOLS = [
  { name: "who_needs_a_post", title: "Who needs a post", description: "Available animals, those with nothing planned and the longest since their last post first. Start here to decide who to feature.", inputSchema: { type: "object", properties: {} }, annotations: RO, route: () => ["GET", "/needs"] },
  { name: "list_animals", title: "List animals", description: "All current animals (or a group) with days since their last post and a short bio preview.", inputSchema: { type: "object", properties: { group: { type: "string", enum: ["current", "available", "coming_soon", "adopted", "all"] } } }, annotations: RO, route: (a) => ["GET", "/animals" + (a.group ? "?group=" + encodeURIComponent(a.group) : "")] },
  { name: "get_animal", title: "Get animal", description: "One animal's full bio, details, photos (with photoId values for posts) and their posts. Read this before writing about an animal.", inputSchema: { type: "object", properties: { id: str }, required: ["id"] }, annotations: RO, route: (a) => ["GET", "/animals/" + encodeURIComponent(a.id)] },
  { name: "list_events", title: "List events", description: "Upcoming Redemption Rescue events from the website.", inputSchema: { type: "object", properties: {} }, annotations: RO, route: () => ["GET", "/events"] },
  { name: "list_posts", title: "List posts", description: "Planned and recent posts (last 14 days through the next N days).", inputSchema: { type: "object", properties: { days: { type: "integer", description: "Days ahead, default 30." } } }, annotations: RO, route: (a) => ["GET", "/posts" + (a.days ? "?days=" + a.days : "")] },
  { name: "get_post", title: "Get post", description: "One post with its full Facebook and Instagram text.", inputSchema: { type: "object", properties: { id: str }, required: ["id"] }, annotations: RO, route: (a) => ["GET", "/posts/" + encodeURIComponent(a.id)] },
  { name: "create_post", title: "Schedule a post", description: "Create a planned Facebook and/or Instagram post in the planner. Only call after Eric has agreed to the text and time.", inputSchema: { type: "object", properties: postProps, required: ["channels"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }, route: (a) => ["POST", "/posts", a] },
  { name: "update_post", title: "Update a post", description: "Change a planned post: only the fields you send change (text, time, photos, song, channels).", inputSchema: { type: "object", properties: Object.assign({ id: { type: "string", description: "The post id." } }, postProps), required: ["id"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, route: (a) => { const b = Object.assign({}, a); delete b.id; return ["PATCH", "/posts/" + encodeURIComponent(a.id), b]; } },
];
const INSTRUCTIONS = `RR Social Planner for Redemption Rescue, a dog and cat rescue in Indiana. Use who_needs_a_post to pick animals and get_animal for real bios and photos; never invent facts about an animal. Each post has separate Facebook text (longer, conversational) and Instagram caption (shorter, hashtags, optional song); they usually share photos and time. Times are Indiana time (America/Indiana/Indianapolis), e.g. 2027-01-07T09:00; use the "now" value in results for relative dates. Posts you create are tagged with your app's name in the planner. Only call create_post or update_post after the user agrees to the text and time, then confirm what was scheduled with the planner link. You can't delete posts or mark them posted. A channel with status "queued" (scheduledInMeta) is already scheduled in Meta's own scheduler and will go out by itself: count it as handled, and if you change its time, remind the user to change it in Meta Business Suite too. Voice: warm, upbeat, a little playful, never guilt-tripping. Adoption info: https://redemptionrescueinc.com/adopt (each animal's adoptPage).`;

async function bearerUser(request, db) {
  const m = /^Bearer\s+(\S+)/i.exec(request.headers.get("authorization") || "");
  if (!m) return null;
  const h = await sha(m[1]);
  const row = await db.prepare("SELECT * FROM oauth_tokens WHERE hash = ? AND kind = 'access'").bind(h).first();
  if (!row || row.expires < Date.now()) return null;
  if (!row.last_used || Date.now() - new Date(row.last_used).getTime() > 600000) {
    const now = new Date().toISOString();
    await db.prepare("UPDATE oauth_tokens SET last_used = ? WHERE client_id = ? AND kind = 'refresh'").bind(now, row.client_id).run();
    await db.prepare("UPDATE oauth_tokens SET last_used = ? WHERE hash = ?").bind(now, h).run();
  }
  return row;
}

async function mcp(request, env, workerCtx) {
  const url = new URL(request.url), db = env.PLANNER_DB;
  const challenge = { "WWW-Authenticate": `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource${BASE}/mcp", scope="planner"` };
  if (request.method === "GET") return new Response("Method not allowed", { status: 405, headers: Object.assign({ Allow: "POST" }, CORS) });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: CORS });
  const who = await bearerUser(request, db);
  if (!who) return json({ jsonrpc: "2.0", error: { code: -32001, message: "Sign in required" }, id: null }, 401, challenge);
  let msg;
  try { msg = await request.json(); } catch (e) { return json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }, 400); }
  const handle = async (m) => {
    const reply = (result) => ({ jsonrpc: "2.0", id: m.id, result });
    const fail = (code, message) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
    if (m.id === undefined || m.id === null) return null;   // notification (e.g. notifications/initialized)
    switch (m.method) {
      case "initialize":
        return reply({ protocolVersion: (m.params && m.params.protocolVersion) || "2025-06-18", capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "rr-social-planner", title: "RR Social Planner", version: "1.0.0" }, instructions: INSTRUCTIONS });
      case "ping": return reply({});
      case "tools/list": return reply({ tools: TOOLS.map(({ route, ...t }) => t) });
      case "tools/call": {
        const tool = TOOLS.find((t) => t.name === (m.params && m.params.name));
        if (!tool) return fail(-32602, "Unknown tool");
        const [method, path, body] = tool.route((m.params && m.params.arguments) || {});
        const inner = new Request(url.origin + BASE + "/gpt" + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
        const res = await gptRoute(inner, env, workerCtx, path.split("?")[0], who.client_name);
        const data = await res.json();
        return reply({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data, isError: !res.ok });
      }
      case "resources/list": return reply({ resources: [] });
      case "prompts/list": return reply({ prompts: [] });
      default: return fail(-32601, "Method not found: " + m.method);
    }
  };
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map(handle))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await handle(msg);
  return out ? json(out) : new Response(null, { status: 202, headers: CORS });
}

// Router for /planner/mcp and /planner/oauth/*
export async function handleMcp(request, env, workerCtx, path) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!env.PLANNER_DB) return json({ error: "Planner database not connected." }, 503);
  await ensure(env.PLANNER_DB);
  if (path === BASE + "/mcp") return mcp(request, env, workerCtx);
  if (path === BASE + "/oauth/register" && request.method === "POST") return register(request, env.PLANNER_DB);
  if (path === BASE + "/oauth/authorize") return authorize(request, env, env.PLANNER_DB);
  if (path === BASE + "/oauth/token" && request.method === "POST") return token(request, env.PLANNER_DB);
  return json({ error: "Not found" }, 404);
}
