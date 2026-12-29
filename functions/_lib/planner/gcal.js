// Google Calendar for the planner: one-way sync of planned posts to a chosen calendar, plus the weekly
// "needs a post" nudge. The calendar connection (a Google refresh token, encrypted with SESSION_SECRET) lives
// in the D1 settings table. Event ids are derived from post ids, so the same post always maps to the same event.

export const CAL_SCOPES = "openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly";
const API = "https://www.googleapis.com/calendar/v3";
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function aesKey(env) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode("gcal:" + env.SESSION_SECRET));
  return crypto.subtle.importKey("raw", h, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return b64(iv) + "." + b64(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), enc.encode(text)));
}
async function unseal(env, s) {
  const [iv, ct] = s.split(".");
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(env), unb64(ct)));
}

// ---------- stored connection ----------
async function readCal(env) {
  const row = await env.PLANNER_DB.prepare("SELECT v FROM settings WHERE k = 'gcal'").first();
  return row ? JSON.parse(row.v) : null;
}
async function writeCal(env, cal) {
  await env.PLANNER_DB.prepare("INSERT INTO settings (k, v) VALUES ('gcal', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(cal)).run();
}
async function noteError(env, message) {
  const cal = await readCal(env);
  if (cal) { cal.lastError = message ? { message: String(message).slice(0, 300), at: new Date().toISOString() } : null; await writeCal(env, cal); }
}

export async function saveConnection(env, refreshToken, email) {
  const old = (await readCal(env)) || {};
  // Same Google account: keep the chosen calendar. A different account starts over.
  const keep = old.email === email;
  await writeCal(env, { refresh: await seal(env, refreshToken), email, calendarId: keep ? old.calendarId || null : null, calendarName: keep ? old.calendarName || null : null, lastError: null });
  if (!keep) await env.PLANNER_DB.prepare("DELETE FROM cal_events").run();
}

let tokenCache = { key: null, token: null, exp: 0 };
async function accessToken(env, cal) {
  if (tokenCache.key === cal.refresh && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: await unseal(env, cal.refresh), grant_type: "refresh_token" }),
  });
  const d = await r.json().catch(() => ({}));
  if (!d.access_token) {
    const msg = d.error === "invalid_grant" ? "Google Calendar access was removed or expired. Please connect it again." : "Couldn't reach Google Calendar (" + (d.error || r.status) + ").";
    await noteError(env, msg);
    throw new Error(msg);
  }
  tokenCache = { key: cal.refresh, token: d.access_token, exp: Date.now() + (d.expires_in || 3000) * 1000 };
  return d.access_token;
}
async function gfetch(env, cal, path, opt = {}) {
  const token = await accessToken(env, cal);
  return fetch(API + path, Object.assign({}, opt, { headers: Object.assign({ Authorization: "Bearer " + token, "Content-Type": "application/json" }, opt.headers || {}) }));
}

// ---------- settings screen ----------
export async function status(env) {
  const cal = await readCal(env);
  if (!cal) return { connected: false };
  const n = await env.PLANNER_DB.prepare("SELECT COUNT(*) AS n FROM cal_events").first();
  return { connected: true, email: cal.email, calendarId: cal.calendarId, calendarName: cal.calendarName, lastError: cal.lastError || null, lastNudge: cal.lastNudge || null, events: n ? n.n : 0 };
}
export async function listCalendars(env) {
  const cal = await readCal(env);
  if (!cal) throw new Error("Google Calendar isn't connected.");
  const r = await gfetch(env, cal, "/users/me/calendarList?minAccessRole=writer&maxResults=250");
  const d = await r.json();
  if (!r.ok) throw new Error((d.error && d.error.message) || "Couldn't list calendars.");
  return (d.items || []).map((c) => ({ id: c.id, name: c.summaryOverride || c.summary, primary: !!c.primary, color: c.backgroundColor || null }));
}
export async function chooseCalendar(env, id, name) {
  const cal = await readCal(env);
  if (!cal) throw new Error("Google Calendar isn't connected.");
  if (cal.calendarId !== id) await env.PLANNER_DB.prepare("DELETE FROM cal_events").run();   // a new calendar gets a fresh copy
  cal.calendarId = id; cal.calendarName = name || id; cal.lastError = null;
  await writeCal(env, cal);
}
export async function disconnect(env) {
  const cal = await readCal(env);
  if (cal) {
    try { await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(await unseal(env, cal.refresh)), { method: "POST" }); } catch (e) {}
  }
  await env.PLANNER_DB.batch([env.PLANNER_DB.prepare("DELETE FROM settings WHERE k = 'gcal'"), env.PLANNER_DB.prepare("DELETE FROM cal_events")]);
  tokenCache = { key: null, token: null, exp: 0 };
}

// ---------- posts -> events ----------
const CH = { fb: "FB", ig: "IG" };
function subject(p) {
  if (p.subjectType === "animals" && p.animals.length) return "🐾 " + p.animals.map((a) => a.name).join(" & ");
  if (p.subjectType === "event") return "📅 " + (p.eventTitle || p.title || "Event");
  return "📣 " + (p.title || "General post");
}
const chanTime = (p, c) => p[c].at || p[c].postedAt;
// The events a post should have: one when both channels go out at the same time, else one per channel.
export function desiredEvents(p, origin) {
  const on = ["fb", "ig"].filter((c) => p[c].on && p[c].status !== "skipped" && chanTime(p, c));
  const groups = on.length === 2 && chanTime(p, "fb") === chanTime(p, "ig") ? [{ key: "bo", chans: on }] : on.map((c) => ({ key: c, chans: [c] }));
  return groups.map((g) => {
    const at = chanTime(p, g.chans[0]), done = g.chans.every((c) => p[c].postedAt);
    const queued = !done && g.chans.every((c) => p[c].postedAt || p[c].status === "queued");
    const link = origin + "/planner/posts/" + p.id;
    const lines = [done ? "✅ Posted" : queued ? "⏱ Scheduled in Meta — it'll go out on its own" : "Planned post", ""];
    g.chans.forEach((c) => {
      const t = (p[c].text || "").trim();
      lines.push((c === "fb" ? "Facebook" : "Instagram") + (p[c].postedAt ? " (posted)" : p[c].status === "queued" ? " (scheduled in Meta)" : "") + ":", t ? (t.length > 600 ? t.slice(0, 600) + "…" : t) : "(no text yet)", "");
    });
    if (g.chans.includes("ig") && p.ig.song && p.ig.song.title) lines.push("🎵 " + p.ig.song.title + (p.ig.song.artist ? " – " + p.ig.song.artist : ""), "");
    if (p.video) lines.push("🎬 Uses a video" + (p.videoNote ? ": " + p.videoNote : ""), "");
    lines.push("Ready to post: " + link + "/ready", "Edit: " + link);
    return {
      key: g.key,
      body: {
        summary: (done ? "✅ " : queued ? "⏱ " : "") + subject(p) + " · " + g.chans.map((c) => CH[c]).join(" + "),
        description: lines.join("\n"),
        start: { dateTime: at }, end: { dateTime: new Date(new Date(at).getTime() + 30 * 60000).toISOString() },
        transparency: "transparent", status: "confirmed",
        reminders: done ? { useDefault: false, overrides: [] } : { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] },
        extendedProperties: { private: { rrPost: p.id } },
      },
    };
  });
}
const eventId = (postId, key) => "rrp" + postId.replace(/[^0-9a-f]/gi, "").toLowerCase() + key;
async function hash(obj) {
  return b64(await crypto.subtle.digest("SHA-1", enc.encode(JSON.stringify(obj)))).slice(0, 20);
}
async function putEvent(env, cal, id, body) {
  const base = "/calendars/" + encodeURIComponent(cal.calendarId) + "/events";
  let r = await gfetch(env, cal, base + "/" + id, { method: "PUT", body: JSON.stringify(body) });
  let calls = 1;
  if (r.status === 404) { r = await gfetch(env, cal, base, { method: "POST", body: JSON.stringify(Object.assign({ id }, body)) }); calls++; }
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d.error && d.error.message) || "Calendar update failed (" + r.status + ")"); }
  return calls;
}
async function deleteEvent(env, cal, id) {
  const r = await gfetch(env, cal, "/calendars/" + encodeURIComponent(cal.calendarId) + "/events/" + id, { method: "DELETE" });
  if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error("Calendar delete failed (" + r.status + ")");
}

// Bring one post's events up to date. Returns the number of Google calls made (0 when nothing changed).
export async function syncPost(env, post, origin, cal) {
  cal = cal || (await readCal(env));
  if (!cal || !cal.calendarId) return 0;
  const db = env.PLANNER_DB;
  const { results: have } = await db.prepare("SELECT key, hash FROM cal_events WHERE post_id = ?").bind(post.id).all();
  const want = desiredEvents(post, origin);
  let calls = 0;
  for (const w of want) {
    const h = await hash([cal.calendarId, w.body]);
    if (have.some((x) => x.key === w.key && x.hash === h)) continue;
    calls += await putEvent(env, cal, eventId(post.id, w.key), w.body);
    await db.prepare("INSERT INTO cal_events (post_id, key, hash) VALUES (?, ?, ?) ON CONFLICT(post_id, key) DO UPDATE SET hash = excluded.hash").bind(post.id, w.key, h).run();
  }
  for (const x of have) {
    if (want.some((w) => w.key === x.key)) continue;
    await deleteEvent(env, cal, eventId(post.id, x.key)); calls++;
    await db.prepare("DELETE FROM cal_events WHERE post_id = ? AND key = ?").bind(post.id, x.key).run();
  }
  return calls;
}
export async function removePost(env, postId) {
  const cal = await readCal(env);
  const { results: have } = await env.PLANNER_DB.prepare("SELECT key FROM cal_events WHERE post_id = ?").bind(postId).all();
  if (cal && cal.calendarId) for (const x of have) await deleteEvent(env, cal, eventId(postId, x.key));
  await env.PLANNER_DB.prepare("DELETE FROM cal_events WHERE post_id = ?").bind(postId).run();
}
// Background sync after an edit: never throws, records a problem for the settings screen.
export async function syncQuietly(env, fn) {
  try { const cal = await readCal(env); if (cal && cal.calendarId) { await fn(); if (cal.lastError) await noteError(env, null); } }
  catch (e) { await noteError(env, e.message).catch(() => {}); }
}
// Sync many posts within one request's limit of outside calls; the app calls again until remaining is 0.
export async function syncMany(env, posts, origin, budget = 40) {
  const cal = await readCal(env);
  if (!cal || !cal.calendarId) throw new Error("Choose a calendar first.");
  const since = Date.now() - 14 * 86400000;
  const list = posts.filter((p) => ["fb", "ig"].some((c) => p[c].on && chanTime(p, c) && new Date(chanTime(p, c)).getTime() >= since));
  let calls = 0, i = 0;
  for (; i < list.length && calls < budget; i++) calls += await syncPost(env, list[i], origin, cal);
  if (cal.lastError) await noteError(env, null);
  return { checked: i, remaining: list.length - i };
}

// ---------- weekly nudge ----------
export async function weeklyNudge(env, animals, origin) {
  const cal = await readCal(env);
  if (!cal || !cal.calendarId) throw new Error("Choose a calendar first.");
  const days = (iso) => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  const need = animals.filter((a) => a.group === "available" && !a.nextPlanned).sort((a, b) => (a.lastPosted || "").localeCompare(b.lastPosted || ""));
  const names = need.map((a) => a.name);
  const summary = need.length ? "🐾 Needs a post: " + names.slice(0, 4).join(", ") + (names.length > 4 ? " +" + (names.length - 4) + " more" : "") : "🐾 Everyone has a post planned 🎉";
  const description = (need.length
    ? ["Available animals with no post planned, longest wait first:", ""].concat(need.map((a) => "• " + a.name + ": " + (a.lastPosted ? days(a.lastPosted) + " days since last post" : "never posted")))
    : ["Every available animal has a post planned this week. Nice work!"]).concat(["", "Plan posts: " + origin + "/planner/needs"]).join("\n");
  const start = new Date(); start.setUTCSeconds(0, 0);
  const id = "rrpnudge" + start.toISOString().slice(0, 10).replace(/-/g, "");
  await putEvent(env, cal, id, {
    summary, description, start: { dateTime: start.toISOString() }, end: { dateTime: new Date(start.getTime() + 30 * 60000).toISOString() },
    transparency: "transparent", status: "confirmed", reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] },
  });
  cal.lastNudge = start.toISOString();
  await writeCal(env, cal);
  return { summary, count: need.length };
}
