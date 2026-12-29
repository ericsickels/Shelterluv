// Planner login: "Sign in with Google" (OAuth 2.0 authorization code flow), allowed accounts only, and a signed
// session cookie. Needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET on the Pages project.
// PLANNER_USERS (optional) is a comma-separated list of allowed emails; otherwise DEFAULT_USERS.

import { CAL_SCOPES, saveConnection } from "./gcal.js";

const DEFAULT_USERS = ["eric.sickels@gmail.com", "eric.s@redemptionrescueinc.com"];
const COOKIE = "rrp_session";
const SESSION_DAYS = 30;
export const BASE = "/planner";

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
function cookies(request) {
  const out = {};
  (request.headers.get("cookie") || "").split(/;\s*/).forEach((c) => { const i = c.indexOf("="); if (i > 0) out[c.slice(0, i)] = decodeURIComponent(c.slice(i + 1)); });
  return out;
}
const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=${BASE}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export function allowedUsers(env) {
  return (env.PLANNER_USERS ? env.PLANNER_USERS.split(",") : DEFAULT_USERS).map((s) => s.trim().toLowerCase()).filter(Boolean);
}
export function configured(env) {
  return !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);
}

// The signed-in user's email, or null.
export async function sessionUser(request, env) {
  if (!env.SESSION_SECRET) return null;
  const raw = cookies(request)[COOKIE];
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig || !safeEqual(sig, await hmac(env.SESSION_SECRET, body))) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!s.email || !s.exp || s.exp < Date.now()) return null;
    return allowedUsers(env).includes(s.email) ? s.email : null;
  } catch (e) { return null; }
}
async function sessionCookie(env, email) {
  const body = b64url(enc.encode(JSON.stringify({ email, exp: Date.now() + SESSION_DAYS * 86400000 })));
  return cookie(COOKIE, body + "." + (await hmac(env.SESSION_SECRET, body)), SESSION_DAYS * 86400);
}

const redirectUri = (url) => url.origin + BASE + "/auth/callback";

export async function login(request, env) {
  const url = new URL(request.url);
  const state = b64url(crypto.getRandomValues(new Uint8Array(18)));
  const next = url.searchParams.get("next") || BASE + "/";
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(url), response_type: "code",
    scope: "openid email profile", prompt: "select_account", state,
  });
  return new Response(null, {
    status: 302,
    headers: [["Location", "https://accounts.google.com/o/oauth2/v2/auth?" + q], ["Set-Cookie", cookie("rrp_state", state + "|" + encodeURIComponent(next), 600)]],
  });
}

// Connect Google Calendar (for an already signed-in planner user): asks for calendar access and a refresh token.
export async function calendarConnect(request, env) {
  const url = new URL(request.url);
  const state = b64url(crypto.getRandomValues(new Uint8Array(18)));
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(url), response_type: "code", scope: CAL_SCOPES,
    access_type: "offline", prompt: "consent select_account", include_granted_scopes: "true", state,
  });
  return new Response(null, {
    status: 302,
    headers: [["Location", "https://accounts.google.com/o/oauth2/v2/auth?" + q], ["Set-Cookie", cookie("rrp_state", state + "|" + BASE + "/settings|cal", 600)]],
  });
}

async function calendarCallback(request, env, code) {
  const url = new URL(request.url);
  if (!(await sessionUser(request, env))) return page("Sign in first", "Sign in to the planner, then connect Google Calendar from Settings.", true);
  const tok = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(url), grant_type: "authorization_code" }),
  }).then((r) => r.json()).catch(() => ({}));
  const scopes = String(tok.scope || "");
  if (!tok.refresh_token || !scopes.includes("calendar.events")) {
    return new Response(null, { status: 302, headers: [["Location", BASE + "/settings?calendar=" + (tok.refresh_token ? "noaccess" : "failed")], ["Set-Cookie", cookie("rrp_state", "", 0)]] });
  }
  let email = "";
  try { email = String(JSON.parse(new TextDecoder().decode(fromB64url(tok.id_token.split(".")[1]))).email || "").toLowerCase(); } catch (e) {}
  await saveConnection(env, tok.refresh_token, email);
  return new Response(null, { status: 302, headers: [["Location", BASE + "/settings?calendar=connected"], ["Set-Cookie", cookie("rrp_state", "", 0)]] });
}

export async function callback(request, env) {
  const url = new URL(request.url);
  const [state, nextEnc, mode] = (cookies(request).rrp_state || "").split("|");
  const next = nextEnc ? decodeURIComponent(nextEnc) : "";
  if (!state || state !== url.searchParams.get("state")) return page("Sign-in expired", "Please try signing in again.", true);
  const code = url.searchParams.get("code");
  if (!code) return mode === "cal" ? new Response(null, { status: 302, headers: { Location: BASE + "/settings?calendar=cancelled" } }) : page("Sign-in cancelled", "No problem. You can try again any time.", true);
  if (mode === "cal") return calendarCallback(request, env, code);
  const tok = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(url), grant_type: "authorization_code" }),
  }).then((r) => r.json()).catch(() => ({}));
  if (!tok.id_token) return page("Sign-in failed", "Google didn't confirm the sign-in. Please try again.", true);
  // The ID token came straight from Google over TLS in exchange for our code, so its claims can be read directly.
  let claims = {};
  try { claims = JSON.parse(new TextDecoder().decode(fromB64url(tok.id_token.split(".")[1]))); } catch (e) {}
  const email = String(claims.email || "").toLowerCase();
  if (!claims.email_verified || claims.aud !== env.GOOGLE_CLIENT_ID || !allowedUsers(env).includes(email)) {
    return page("Not on the list", `${email || "That account"} isn't allowed to use the planner. Sign in with an approved Google account.`, true);
  }
  return new Response(null, {
    status: 302,
    headers: [["Location", next && next.startsWith(BASE) ? next : BASE + "/"], ["Set-Cookie", await sessionCookie(env, email)], ["Set-Cookie", cookie("rrp_state", "", 0)]],
  });
}

export function logout() {
  return new Response(null, { status: 302, headers: [["Location", BASE + "/signed-out"], ["Set-Cookie", cookie(COOKIE, "", 0)]] });
}

// A small standalone page (sign in, signed out, errors, setup not finished).
export function page(title, text, retry, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title} · RR Planner</title><link rel="manifest" href="${BASE}/manifest.webmanifest">
<link rel="apple-touch-icon" href="/fieldguide-icon-180.png"><meta name="theme-color" content="#faf7f2">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#faf7f2;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#2a2622}
.box{max-width:380px;margin:24px;padding:32px 28px;border-radius:18px;background:#fff;box-shadow:0 6px 30px rgba(60,40,20,.12);text-align:center}
img{width:88px;height:88px;border-radius:20px}h1{margin:14px 0 6px;font-size:1.5em}p{color:#6b625a;margin:0 0 20px}
a.btn{display:inline-flex;align-items:center;gap:10px;padding:12px 20px;border-radius:999px;background:#222;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><div class="box"><img src="/fieldguide-icon-180.png" alt=""><h1>${title}</h1><p>${text}</p>
${retry ? `<a class="btn" href="${BASE}/auth/login">Sign in with Google</a>` : ""}</div></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
