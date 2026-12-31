// Planner API (/planner/api/...), for the signed-in planner app. Posts live in D1 (binding PLANNER_DB), uploaded
// photos in R2 (binding PHOTOS). Animals come from the same live Shelterluv data as the website.
import { getFile } from "../data.js";
import * as gcal from "./gcal.js";
import { connections, disconnect as disconnectApp } from "./mcp.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY, title TEXT, subject_type TEXT NOT NULL DEFAULT 'none', event_id TEXT, event_title TEXT,
    photos TEXT NOT NULL DEFAULT '[]', video INTEGER NOT NULL DEFAULT 0, video_note TEXT, notes TEXT,
    fb_on INTEGER NOT NULL DEFAULT 0, fb_text TEXT, fb_at TEXT, fb_posted_at TEXT, fb_status TEXT NOT NULL DEFAULT 'draft',
    ig_on INTEGER NOT NULL DEFAULT 0, ig_text TEXT, ig_at TEXT, ig_posted_at TEXT, ig_status TEXT NOT NULL DEFAULT 'draft', ig_song TEXT,
    source TEXT NOT NULL DEFAULT 'app', created_at TEXT, updated_at TEXT, created_by TEXT, updated_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS post_animals (post_id TEXT NOT NULL, animal_id TEXT NOT NULL, animal_name TEXT, PRIMARY KEY (post_id, animal_id))`,
  `CREATE INDEX IF NOT EXISTS post_animals_animal ON post_animals (animal_id)`,
  `CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, animal_id TEXT, r2_key TEXT NOT NULL, name TEXT, type TEXT, width INTEGER, height INTEGER, created_at TEXT, created_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS cal_events (post_id TEXT NOT NULL, key TEXT NOT NULL, hash TEXT, PRIMARY KEY (post_id, key))`,
  // Intake checklist: foster form sent, form back, bio written (dates). An animal with a bio counts as all done.
  `CREATE TABLE IF NOT EXISTS intake_tasks (animal_id TEXT PRIMARY KEY, form_sent_at TEXT, form_back_at TEXT, bio_at TEXT, updated_at TEXT, updated_by TEXT)`,
  // Foster phone numbers for the "text foster" button (Shelterluv's API doesn't share them or a person ID).
  // Keyed by the foster's full name, lowercased.
  `CREATE TABLE IF NOT EXISTS foster_phones (name_key TEXT PRIMARY KEY, name TEXT, phone TEXT, updated_at TEXT)`,
];
const DEFAULT_FOSTER_TEXT = "Hi {foster}! Thank you so much for fostering {animal} \ud83d\udc9b Now that you've had some time to get to know {animal}, could you fill out this quick form about them? Your answers help me write {animal}'s adoption bio and posts: https://redemptionrescueinc.com/foster-detail Thank you!";
const TASK_COLS = { sent: "form_sent_at", back: "form_back_at", bio: "bio_at" };
let schemaReady = null;
function ensureSchema(db) {
  if (!schemaReady) schemaReady = db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const bad = (msg, status = 400) => json({ error: msg }, status);
const nowIso = () => new Date().toISOString();
const newId = () => crypto.randomUUID();
const CHANNELS = ["fb", "ig"];
// Channel statuses. "queued" = scheduled in Meta's own scheduler: posted_at is kept equal to the planned time, and
// once that time passes the channel reads as posted (with viaScheduler: true).
const STATUSES = ["draft", "scheduled", "queued", "posted", "skipped"];

// ---------- animals (from the website's live data) ----------
function normalize(a, group, fosters) {
  return {
    id: String(a.id), name: a.name, type: a.type || "", sex: a.sex || "", ageMonths: a.ageMonths ?? null, breed: a.breed || "",
    status: group === "adopted" ? "Adopted" : a.status || "", group,
    size: a.size || null, weightLbs: a.weightLbs || null, color: [a.color, a.pattern].filter((x) => x && x !== "None").join(", "),
    altered: a.altered || null, adoptionFee: a.adoptionFee || null, attributes: a.attributes || [],
    description: a.description || "", intakeDate: a.intakeDate || null, adoptedDate: a.adoptedDate || null,
    photos: a.photos || (a.photo ? [a.photo] : []), videos: a.videos || [], foster: (fosters && fosters[String(a.id)]) || null,
  };
}
async function allAnimals(ctx) {
  const [avail, soon, care, adopted, fosters] = await Promise.all(["animals", "coming-soon", "unavailable", "adopted", "fosters"].map((f) => getFile(ctx, f).catch(() => null)));
  const f = fosters && fosters.fosters, list = [], seen = new Set();
  const add = (d, g) => ((d && d.animals) || []).forEach((a) => { if (!seen.has(String(a.id))) { seen.add(String(a.id)); list.push(normalize(a, g, f)); } });
  add(avail, "available"); add(soon, "coming_soon"); add(care, "coming_soon"); add(adopted, "adopted");
  return list;
}
// Per-animal post stats: last time actually posted (either channel), next planned, number of posts.
async function animalStats(db) {
  const { results } = await db.prepare(`SELECT pa.animal_id AS id, COUNT(*) AS posts,
      MAX(max(CASE WHEN p.fb_posted_at <= ?1 THEN p.fb_posted_at ELSE '' END, CASE WHEN p.ig_posted_at <= ?1 THEN p.ig_posted_at ELSE '' END)) AS last_posted
    FROM post_animals pa JOIN posts p ON p.id = pa.post_id GROUP BY pa.animal_id`).bind(nowIso()).all();
  const { results: next } = await db.prepare(`SELECT pa.animal_id AS id, MIN(t) AS next_planned FROM post_animals pa JOIN (
      SELECT id, fb_at AS t FROM posts WHERE fb_on = 1 AND fb_status IN ('scheduled', 'queued') AND fb_at >= ?1
      UNION ALL SELECT id, ig_at AS t FROM posts WHERE ig_on = 1 AND ig_status IN ('scheduled', 'queued') AND ig_at >= ?1) s ON s.id = pa.post_id
    GROUP BY pa.animal_id`).bind(nowIso()).all();
  const out = {};
  results.forEach((r) => { out[r.id] = { posts: r.posts, lastPosted: r.last_posted || null, nextPlanned: null }; });
  next.forEach((r) => { (out[r.id] = out[r.id] || { posts: 0, lastPosted: null }).nextPlanned = r.next_planned; });
  return out;
}

// ---------- posts ----------
function rowToPost(r, animals) {
  const now = nowIso();
  const ch = (c) => {
    const x = { on: !!r[c + "_on"], text: r[c + "_text"] || "", at: r[c + "_at"] || null, postedAt: r[c + "_posted_at"] || null, status: r[c + "_status"], viaScheduler: false };
    if (x.status === "queued") {
      x.viaScheduler = true;
      if (x.at && x.at <= now) { x.status = "posted"; x.postedAt = x.at; } else x.postedAt = null;   // not out yet
    }
    return x;
  };
  const p = {
    id: r.id, title: r.title || "", subjectType: r.subject_type, eventId: r.event_id || null, eventTitle: r.event_title || null,
    animals: animals || [], photos: JSON.parse(r.photos || "[]"), video: !!r.video, videoNote: r.video_note || "", notes: r.notes || "",
    fb: ch("fb"), ig: Object.assign(ch("ig"), { song: r.ig_song ? JSON.parse(r.ig_song) : null }),
    source: r.source, createdAt: r.created_at, updatedAt: r.updated_at, createdBy: r.created_by, updatedBy: r.updated_by,
  };
  p.status = overall(p);
  // The list date: the next channel still to go out, else when it went out.
  const on = [p.fb, p.ig].filter((c) => c.on);
  const pending = on.filter((c) => !c.postedAt && c.status !== "skipped" && c.at).map((c) => c.at).sort();
  p.when = pending[0] || on.map((c) => c.postedAt || c.at).filter(Boolean).sort()[0] || null;
  return p;
}
function overall(p) {
  const on = [p.fb, p.ig].filter((c) => c.on);
  if (!on.length) return "draft";
  if (on.every((c) => c.status === "skipped")) return "skipped";
  if (on.every((c) => c.status === "posted" || c.status === "skipped")) return "posted";
  if (on.every((c) => ["posted", "queued", "skipped"].includes(c.status))) return "queued";
  if (on.some((c) => c.status === "posted")) return "partly_posted";
  if (on.some((c) => c.status === "scheduled")) return "scheduled";
  return "draft";
}
async function loadPosts(db, where = "", binds = []) {
  const { results } = await db.prepare(`SELECT * FROM posts ${where}`).bind(...binds).all();
  if (!results.length) return [];
  const ids = results.map((r) => r.id), byPost = {};
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const { results: pa } = await db.prepare(`SELECT * FROM post_animals WHERE post_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk).all();
    pa.forEach((x) => (byPost[x.post_id] = byPost[x.post_id] || []).push({ id: x.animal_id, name: x.animal_name }));
  }
  return results.map((r) => rowToPost(r, byPost[r.id]));
}
// Validate and normalise a post from the app (or ChatGPT). Unknown fields are ignored.
function clean(body) {
  const s = (v, max = 5000) => (v == null ? null : String(v).slice(0, max));
  const iso = (v) => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d.toISOString(); };
  const p = {
    title: s(body.title, 200), subjectType: ["animals", "event", "none"].includes(body.subjectType) ? body.subjectType : "none",
    eventId: s(body.eventId, 100), eventTitle: s(body.eventTitle, 300),
    animals: Array.isArray(body.animals) ? body.animals.slice(0, 30).map((a) => ({ id: String(a.id).slice(0, 40), name: s(a.name, 100) || "" })).filter((a) => a.id) : [],
    photos: Array.isArray(body.photos) ? body.photos.slice(0, 20).map((x) => (x && x.src === "upload" ? { src: "upload", id: s(x.id, 60) } : { src: "shelterluv", url: s(x && x.url, 1000) })).filter((x) => x.id || /^https:\/\//.test(x.url || "")) : [],
    video: !!body.video, videoNote: s(body.videoNote, 1000), notes: s(body.notes, 5000),
  };
  for (const c of CHANNELS) {
    const b = body[c] || {};
    const ch = { on: !!b.on, text: s(b.text, 5000) || "", at: iso(b.at), postedAt: iso(b.postedAt), status: STATUSES.includes(b.status) ? b.status : null };
    if ((ch.status === "queued" || b.viaScheduler) && ch.status !== "skipped" && ch.at) { ch.status = "queued"; ch.postedAt = ch.at; }   // follows the planned time
    else if (ch.postedAt) ch.status = "posted";
    else if (ch.status !== "skipped") ch.status = ch.at ? "scheduled" : "draft";
    if (c === "ig") ch.song = b.song && (b.song.title || b.song.artist) ? { title: s(b.song.title, 200), artist: s(b.song.artist, 200), url: s(b.song.url, 500), artwork: s(b.song.artwork, 500), preview: s(b.song.preview, 500) } : null;
    p[c] = ch;
  }
  if (p.subjectType !== "animals") p.animals = [];
  if (p.subjectType !== "event") { p.eventId = null; p.eventTitle = null; }
  return p;
}
async function savePost(db, id, p, user, source, isNew) {
  const t = nowIso();
  const cols = {
    title: p.title, subject_type: p.subjectType, event_id: p.eventId, event_title: p.eventTitle, photos: JSON.stringify(p.photos),
    video: p.video ? 1 : 0, video_note: p.videoNote, notes: p.notes,
    fb_on: p.fb.on ? 1 : 0, fb_text: p.fb.text, fb_at: p.fb.at, fb_posted_at: p.fb.postedAt, fb_status: p.fb.status,
    ig_on: p.ig.on ? 1 : 0, ig_text: p.ig.text, ig_at: p.ig.at, ig_posted_at: p.ig.postedAt, ig_status: p.ig.status, ig_song: p.ig.song ? JSON.stringify(p.ig.song) : null,
    updated_at: t, updated_by: user,
  };
  const stmts = [];
  if (isNew) {
    Object.assign(cols, { id, created_at: t, created_by: user, source });
    const k = Object.keys(cols);
    stmts.push(db.prepare(`INSERT INTO posts (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).bind(...k.map((x) => cols[x])));
  } else {
    const k = Object.keys(cols);
    stmts.push(db.prepare(`UPDATE posts SET ${k.map((x) => x + " = ?").join(", ")} WHERE id = ?`).bind(...k.map((x) => cols[x]), id));
  }
  stmts.push(db.prepare(`DELETE FROM post_animals WHERE post_id = ?`).bind(id));
  p.animals.forEach((a) => stmts.push(db.prepare(`INSERT OR IGNORE INTO post_animals (post_id, animal_id, animal_name) VALUES (?, ?, ?)`).bind(id, a.id, a.name)));
  await db.batch(stmts);
}

// ---------- the router ----------
async function animalsWithStats(ctx, db) {
  const [list, stats] = await Promise.all([allAnimals(ctx), animalStats(db)]);
  list.forEach((a) => Object.assign(a, stats[a.id] || { posts: 0, lastPosted: null, nextPlanned: null }));
  return list;
}
// The Monday nudge (from the scheduled worker).
export async function runWeekly(env, workerCtx, origin) {
  const ctx = { env, waitUntil: (p) => workerCtx.waitUntil(p) };
  await ensureSchema(env.PLANNER_DB);
  return gcal.weeklyNudge(env, await animalsWithStats(ctx, env.PLANNER_DB), origin);
}

export async function handleApi(request, env, workerCtx, path, user, source = "app") {
  const ctx = { env, waitUntil: (p) => workerCtx.waitUntil(p) };   // what data.js expects
  const origin = new URL(request.url).origin;
  // Keep Google Calendar in step after an edit (in the background; problems show on the Settings screen).
  const calSync = (post) => workerCtx.waitUntil(gcal.syncQuietly(env, () => gcal.syncPost(env, post, origin)));
  const calRemove = (id) => workerCtx.waitUntil(gcal.syncQuietly(env, () => gcal.removePost(env, id)));
  const db = env.PLANNER_DB;
  if (!db) return bad("The planner database isn't connected yet.", 503);
  await ensureSchema(db);
  const m = request.method, seg = path.split("/").filter(Boolean);   // e.g. ["posts", "<id>", "posted"]

  if (seg[0] === "me") return json({ email: user, uploads: !!env.PHOTOS });

  // Connected assistants (ChatGPT / Claude via MCP). Only people signed in to the app reach this.
  if (seg[0] === "connections" && source === "app") {
    if (!seg[1] && m === "GET") return json({ connections: await connections(env) });
    if (seg[1] && m === "DELETE") { await disconnectApp(env, decodeURIComponent(seg[1])); return json({ connections: await connections(env) }); }
  }

  if (seg[0] === "calendar") {
    if (!seg[1] && m === "GET") return json(await gcal.status(env));
    if (seg[1] === "calendars" && m === "GET") return json({ calendars: await gcal.listCalendars(env) });
    if (!seg[1] && m === "POST") { const b = await request.json(); if (!b.calendarId) return bad("Choose a calendar"); await gcal.chooseCalendar(env, String(b.calendarId), b.calendarName); return json(await gcal.status(env)); }
    if (seg[1] === "sync" && m === "POST") return json(await gcal.syncMany(env, await loadPosts(db), origin));
    if (seg[1] === "nudge" && m === "POST") return json(await gcal.weeklyNudge(env, await animalsWithStats(ctx, db), origin));
    if (!seg[1] && m === "DELETE") { await gcal.disconnect(env); return json({ connected: false }); }
  }

  if (seg[0] === "animals" && m === "GET") {
    const list = await animalsWithStats(ctx, db);
    if (seg[1]) {
      const a = list.find((x) => x.id === seg[1]);
      const posts = await loadPosts(db, "WHERE id IN (SELECT post_id FROM post_animals WHERE animal_id = ?)", [seg[1]]);
      const { results: ups } = await db.prepare("SELECT id, animal_id, name, width, height, created_at FROM uploads WHERE animal_id = ? ORDER BY created_at DESC").bind(seg[1]).all();
      if (!a && !posts.length) return bad("Animal not found", 404);
      return json({ animal: a || { id: seg[1], name: (posts[0].animals.find((x) => x.id === seg[1]) || {}).name || "Animal " + seg[1], group: "gone", photos: [], status: "No longer listed" }, posts, uploads: ups });
    }
    return json({ animals: list });
  }

  // Intake checklist, foster text template and foster phone numbers (the signed-in app only).
  if (seg[0] === "intake" && source === "app") {
    const intakeState = async () => {
      const [{ results: rows }, { results: phones }, tpl, names] = await Promise.all([
        db.prepare("SELECT * FROM intake_tasks").all(),
        db.prepare("SELECT name, phone FROM foster_phones ORDER BY name").all(),
        db.prepare("SELECT v FROM settings WHERE k = 'foster_text'").first(),
        getFile(ctx, "foster-names").catch(() => null),
      ]);
      const tasks = {};
      rows.forEach((r) => { tasks[r.animal_id] = { sentAt: r.form_sent_at, backAt: r.form_back_at, bioAt: r.bio_at }; });
      return { tasks, phones, fosterNames: (names && names.fosters) || {}, template: (tpl && tpl.v) || DEFAULT_FOSTER_TEXT, defaultTemplate: DEFAULT_FOSTER_TEXT };
    };
    if (!seg[1] && m === "GET") return json(await intakeState());
    if (seg[1] === "template" && m === "PUT") {
      const t = String((await request.json()).text || "").trim().slice(0, 2000);
      if (t) await db.prepare("INSERT INTO settings (k, v) VALUES ('foster_text', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(t).run();
      else await db.prepare("DELETE FROM settings WHERE k = 'foster_text'").run();   // empty = back to the default
      return json(await intakeState());
    }
    if (seg[1] === "phones" && m === "PUT") {
      const b = await request.json(), name = String(b.name || "").trim().slice(0, 100), phone = String(b.phone || "").replace(/[^\d+]/g, "").slice(0, 20);
      if (!name) return bad("Missing foster name");
      if (phone.replace(/\D/g, "").length < 10) return bad("That phone number looks too short.");
      await db.prepare("INSERT INTO foster_phones (name_key, name, phone, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(name_key) DO UPDATE SET name = excluded.name, phone = excluded.phone, updated_at = excluded.updated_at")
        .bind(name.toLowerCase(), name, phone, nowIso()).run();
      return json(await intakeState());
    }
    if (seg[1] === "phones" && seg[2] && m === "DELETE") {
      await db.prepare("DELETE FROM foster_phones WHERE name_key = ?").bind(decodeURIComponent(seg[2]).toLowerCase()).run();
      return json(await intakeState());
    }
    // Check or uncheck one step: { step: "sent" | "back" | "bio", done: true | false }
    if (seg[1] && !seg[2] && m === "POST") {
      const b = await request.json(), col = TASK_COLS[b.step];
      if (!col) return bad("step must be sent, back or bio");
      const id = String(seg[1]).slice(0, 40), t = nowIso();
      await db.prepare(`INSERT INTO intake_tasks (animal_id, ${col}, updated_at, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT(animal_id) DO UPDATE SET ${col} = excluded.${col}, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .bind(id, b.done === false ? null : t, t, user).run();
      return json(await intakeState());
    }
  }

  if (seg[0] === "events" && m === "GET") {
    const ev = await getFile(ctx, "events").catch(() => null);
    return json({ events: ((ev && ev.events) || []).map((e) => ({ id: String(e.id), title: e.title, start: e.start, end: e.end, venue: e.venue, url: e.url, image: e.image, excerpt: e.excerpt })) });
  }

  if (seg[0] === "posts") {
    if (!seg[1] && m === "GET") return json({ posts: await loadPosts(db) });
    if (!seg[1] && m === "POST") {
      const id = newId();
      await savePost(db, id, clean(await request.json()), user, source, true);
      const created = (await loadPosts(db, "WHERE id = ?", [id]))[0];
      calSync(created);
      return json({ post: created }, 201);
    }
    const id = seg[1];
    const existing = (await loadPosts(db, "WHERE id = ?", [id]))[0];
    if (!existing) return bad("Post not found", 404);
    if (!seg[2] && m === "GET") return json({ post: existing });
    if (!seg[2] && (m === "PUT" || m === "PATCH")) {
      const body = await request.json();
      // PATCH merges into the existing post (ChatGPT sends just what changes); PUT replaces it.
      const merged = m === "PATCH" ? Object.assign({}, existing, body, {
        fb: Object.assign({}, existing.fb, body.fb || {}), ig: Object.assign({}, existing.ig, body.ig || {}),
      }) : body;
      await savePost(db, id, clean(merged), user, source, false);
      const updated = (await loadPosts(db, "WHERE id = ?", [id]))[0];
      calSync(updated);
      return json({ post: updated });
    }
    if (!seg[2] && m === "DELETE") {
      await db.batch([db.prepare("DELETE FROM post_animals WHERE post_id = ?").bind(id), db.prepare("DELETE FROM posts WHERE id = ?").bind(id)]);
      calRemove(id);
      return json({ deleted: id });
    }
    // Mark a channel as posted (or not): { channel: "fb" | "ig", posted: true | false, at?: ISO time,
    //   scheduled?: true = queued in Meta's scheduler for the planned time (or for "at", which then becomes the planned time) }
    if (seg[2] === "posted" && m === "POST") {
      const b = await request.json(), c = b.channel;
      if (!CHANNELS.includes(c)) return bad("channel must be fb or ig");
      const next = JSON.parse(JSON.stringify(existing));
      if (b.posted === false) { next[c].postedAt = null; next[c].viaScheduler = false; if (["posted", "queued"].includes(next[c].status)) next[c].status = null; }
      else if (b.scheduled) {
        const at = b.at || next[c].at;
        if (!at) return bad("Give the post a planned time first.");
        Object.assign(next[c], { at, status: "queued", viaScheduler: true, postedAt: null });
      } else Object.assign(next[c], { postedAt: b.at || nowIso(), status: "posted", viaScheduler: false });
      await savePost(db, id, clean(next), user, source, false);
      const marked = (await loadPosts(db, "WHERE id = ?", [id]))[0];
      calSync(marked);
      return json({ post: marked });
    }
  }

  if (seg[0] === "uploads") {
    if (!env.PHOTOS) return bad("Photo uploads aren't switched on yet.", 503);
    if (!seg[1] && m === "GET") {
      const a = new URL(request.url).searchParams.get("animal");
      const q = a ? db.prepare("SELECT id, animal_id, name, width, height, created_at FROM uploads WHERE animal_id = ? ORDER BY created_at DESC").bind(a)
        : db.prepare("SELECT id, animal_id, name, width, height, created_at FROM uploads ORDER BY created_at DESC LIMIT 500");
      return json({ uploads: (await q.all()).results });
    }
    if (!seg[1] && m === "POST") {
      const form = await request.formData();
      const file = form.get("file");
      if (!file || typeof file === "string") return bad("No file");
      if (!/^image\/(jpeg|png|webp|heic|heif|gif)$/.test(file.type)) return bad("Photos only (JPEG, PNG, WebP or HEIC).");
      if (file.size > 15 * 1024 * 1024) return bad("That photo is over 15 MB.");
      const id = newId(), key = "planner/" + id;
      await env.PHOTOS.put(key, file.stream(), { httpMetadata: { contentType: file.type } });
      const row = { id, animal_id: form.get("animal_id") || null, r2_key: key, name: String(file.name || "photo").slice(0, 200), type: file.type,
        width: parseInt(form.get("width"), 10) || null, height: parseInt(form.get("height"), 10) || null, created_at: nowIso(), created_by: user };
      const k = Object.keys(row);
      await db.prepare(`INSERT INTO uploads (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).bind(...k.map((x) => row[x])).run();
      delete row.r2_key;
      return json({ upload: row }, 201);
    }
    const up = await db.prepare("SELECT * FROM uploads WHERE id = ?").bind(seg[1]).first();
    if (!up) return bad("Photo not found", 404);
    if (seg[2] === "file" && m === "GET") {
      const obj = await env.PHOTOS.get(up.r2_key);
      if (!obj) return bad("Photo file missing", 404);
      return new Response(obj.body, { headers: { "Content-Type": up.type || "image/jpeg", "Cache-Control": "private, max-age=86400" } });
    }
    if (!seg[2] && m === "PATCH") {   // re-assign to an animal
      const b = await request.json();
      await db.prepare("UPDATE uploads SET animal_id = ? WHERE id = ?").bind(b.animal_id || null, up.id).run();
      return json({ ok: true });
    }
    if (!seg[2] && m === "DELETE") {
      await env.PHOTOS.delete(up.r2_key);
      await db.prepare("DELETE FROM uploads WHERE id = ?").bind(up.id).run();
      return json({ deleted: up.id });
    }
  }

  // Song lookup for Instagram (Apple's free iTunes Search API, no key needed).
  if (seg[0] === "songs" && m === "GET") {
    const q = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 100);
    if (q.length < 2) return json({ songs: [] });
    try {
      const r = await fetch("https://itunes.apple.com/search?" + new URLSearchParams({ term: q, media: "music", entity: "song", limit: "10", country: "US" }));
      const d = await r.json();
      return json({ songs: (d.results || []).map((s) => ({ title: s.trackName, artist: s.artistName, album: s.collectionName, artwork: (s.artworkUrl100 || "").replace("100x100", "200x200"), preview: s.previewUrl || null, url: s.trackViewUrl || null })) });
    } catch (e) { return json({ songs: [], error: "Song search is unavailable right now." }); }
  }

  // Same-origin copies of Shelterluv photos, so the app can save/share them on phones (no cross-site download limits).
  if (seg[0] === "img" && m === "GET") {
    const u = new URL(request.url).searchParams.get("u") || "";
    if (!/^https:\/\/([a-z0-9-]+\.)*(shelterluv\.com|amazonaws\.com|squarespace-cdn\.com)\//i.test(u)) return bad("Not an allowed image");
    // Some image hosts turn away requests that don't look like a browser, so ask like one (and retry once).
    const tries = [
      { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1", Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8", Referer: "https://www.redemptionrescueinc.com/" },
      { "User-Agent": "Mozilla/5.0 (compatible; RedemptionRescuePlanner/1.0)", Accept: "image/*" },
    ];
    let r = null, why = "";
    for (const h of tries) {
      try { r = await fetch(u, { headers: h, cf: { cacheEverything: true, cacheTtl: 86400 } }); } catch (e) { r = null; why = String(e); }
      if (r && r.ok && /^image\//.test(r.headers.get("content-type") || "image/")) break;
      if (r) why = "upstream " + r.status;
      r = null;
    }
    if (!r) return bad("Image unavailable (" + why + ")", 502);
    return new Response(r.body, { headers: { "Content-Type": r.headers.get("content-type") || "image/jpeg", "Cache-Control": "private, max-age=86400" } });
  }

  return bad("Not found", 404);
}
