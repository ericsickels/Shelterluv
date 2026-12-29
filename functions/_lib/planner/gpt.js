// ChatGPT access to the planner (a private custom GPT with an Action). It uses a Bearer key the planner shows
// once in Settings; only a SHA-256 hash of the key is stored. ChatGPT can read animals, events and posts and
// create or update posts (marked "ChatGPT"), but can't delete posts or mark them posted.
// Endpoints live under /planner/gpt/ and call the same planner API the app uses.
import { handleApi } from "./api.js";

export const TZ = "America/Indiana/Indianapolis";
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

// ---------- the key ----------
async function readKey(db) { const r = await db.prepare("SELECT v FROM settings WHERE k = 'gpt_key'").first(); return r ? JSON.parse(r.v) : null; }
async function writeKey(db, v) { await db.prepare("INSERT INTO settings (k, v) VALUES ('gpt_key', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(v)).run(); }
export async function keyStatus(db) { const k = await readKey(db); return k ? { exists: true, createdAt: k.createdAt, lastUsed: k.lastUsed || null } : { exists: false }; }
export async function createKey(db, user) {
  const key = "rrp_" + hex(crypto.getRandomValues(new Uint8Array(24)));
  await writeKey(db, { hash: await sha(key), createdAt: new Date().toISOString(), createdBy: user });
  return key;
}
export async function removeKey(db) { await db.prepare("DELETE FROM settings WHERE k = 'gpt_key'").run(); }
async function checkKey(request, db) {
  const m = /^Bearer\s+(\S+)/i.exec(request.headers.get("authorization") || "");
  if (!m) return false;
  const k = await readKey(db);
  if (!k || (await sha(m[1])) !== k.hash) return false;
  if (!k.lastUsed || Date.now() - new Date(k.lastUsed).getTime() > 3600000) { k.lastUsed = new Date().toISOString(); await writeKey(db, k); }
  return true;
}

// ---------- times (the GPT works in Indiana local time) ----------
function offsetMin(date) {
  const s = date.toLocaleString("en-US", { timeZone: TZ, timeZoneName: "shortOffset" });
  const m = /GMT([+-])(\d+)(?::(\d+))?/.exec(s);
  return m ? (m[1] === "-" ? -1 : 1) * (parseInt(m[2], 10) * 60 + parseInt(m[3] || "0", 10)) : 0;
}
export function parseTime(v) {
  if (!v) return null;
  v = String(v).trim();
  if (/(Z|[+-]\d\d:?\d\d)$/i.test(v)) { const d = new Date(v); return isNaN(d) ? null : d.toISOString(); }
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/.exec(v);
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return new Date(guess - offsetMin(new Date(guess)) * 60000).toISOString();
}
const local = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : null);
const daysSince = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);
function age(m) { if (m == null) return null; const y = Math.floor(m / 12), r = m % 12; return y ? y + (y === 1 ? " year" : " years") + (r ? " " + r + " months" : "") : r + " months"; }

// ---------- shapes ----------
function animalSummary(a) {
  return { id: a.id, name: a.name, type: a.type, sex: a.sex, age: age(a.ageMonths), breed: a.breed, group: a.group, status: a.status, foster: a.foster,
    daysSinceLastPost: daysSince(a.lastPosted), lastPosted: local(a.lastPosted), nextPlannedPost: local(a.nextPlanned), postCount: a.posts || 0,
    photoCount: (a.photos || []).length, bioPreview: (a.description || "").replace(/\s+/g, " ").slice(0, 280) };
}
function photoList(a, uploads, origin) {
  return (a.photos || []).map((u, i) => ({ photoId: "sl:" + a.id + ":" + i, url: u, source: "Shelterluv" }))
    .concat((uploads || []).map((u) => ({ photoId: "up:" + u.id, url: origin + "/planner/api/uploads/" + u.id + "/file", source: "Uploaded" })));
}
function postSummary(p, full) {
  const ch = (c) => (p[c].on ? Object.assign({ status: p[c].status, scheduledAt: local(p[c].at), scheduledAtISO: p[c].at, postedAt: local(p[c].postedAt) },
    full ? { text: p[c].text } : { textPreview: (p[c].text || "").slice(0, 160) }) : null);
  return { id: p.id, title: p.title || null, subjectType: p.subjectType, animals: p.animals.map((a) => a.name), animalIds: p.animals.map((a) => a.id), event: p.eventTitle,
    status: p.status, when: local(p.when), facebook: ch("fb"), instagram: ch("ig") && Object.assign(ch("ig"), { song: p.ig.song ? p.ig.song.title + (p.ig.song.artist ? " – " + p.ig.song.artist : "") : null }),
    photoCount: p.photos.length, usesVideo: p.video, notes: p.notes || null, madeBy: p.source === "chatgpt" ? "ChatGPT" : "Eric", link: "https://animals.redemptionrescueinc.com/planner/posts/" + p.id };
}

// ---------- the router ----------
export async function handleGpt(request, env, workerCtx, path) {
  if (!env.PLANNER_DB) return json({ error: "Planner database not connected." }, 503);
  if (!(await checkKey(request, env.PLANNER_DB))) return json({ error: "Missing or wrong API key. Create a key in the planner's Settings and add it to the GPT's Action (Authentication: API key, Bearer)." }, 401);
  const origin = new URL(request.url).origin, m = request.method, seg = path.split("/").filter(Boolean), q = new URL(request.url).searchParams;
  const call = async (method, p, body) => {
    const u = new URL(request.url); u.pathname = "/planner/api" + p.split("?")[0]; u.search = p.includes("?") ? p.slice(p.indexOf("?")) : "";
    const res = await handleApi(new Request(u, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env, workerCtx, p.split("?")[0], "ChatGPT", "chatgpt");
    const d = await res.json();
    if (!res.ok) { const e = new Error(d.error || "Request failed"); e.status = res.status; throw e; }
    return d;
  };
  try {
    const now = local(new Date().toISOString());
    if (seg[0] === "animals" && !seg[1] && m === "GET") {
      const g = q.get("group") || "current";
      const list = (await call("GET", "/animals")).animals.filter((a) => (g === "all" ? true : g === "current" ? a.group !== "adopted" : a.group === g));
      return json({ now, timeZone: TZ, animals: list.map(animalSummary) });
    }
    if (seg[0] === "animals" && seg[1] && m === "GET") {
      const d = await call("GET", "/animals/" + encodeURIComponent(seg[1]));
      const a = d.animal;
      return json({ now, animal: Object.assign(animalSummary(a), { bio: a.description, size: a.size, weightLbs: a.weightLbs, color: a.color, adoptionFee: a.adoptionFee, attributes: a.attributes, withUsSince: a.intakeDate, adoptedDate: a.adoptedDate,
        adoptPage: "https://redemptionrescueinc.com/adopt#animal-" + a.id, photos: photoList(a, d.uploads, origin) }), posts: d.posts.map((p) => postSummary(p, false)) });
    }
    if (seg[0] === "needs" && m === "GET") {
      const list = (await call("GET", "/animals")).animals.filter((a) => a.group === "available")
        .sort((a, b) => (!!a.nextPlanned - !!b.nextPlanned) || (a.lastPosted || "").localeCompare(b.lastPosted || ""));
      return json({ now, note: "Available animals, those with nothing planned first, then longest since their last post.", animals: list.map(animalSummary) });
    }
    if (seg[0] === "events" && m === "GET") {
      const d = await call("GET", "/events");
      return json({ now, events: d.events.map((e) => ({ id: e.id, title: e.title, starts: local(e.start), ends: local(e.end), venue: e.venue, url: e.url, description: e.excerpt })) });
    }
    if (seg[0] === "posts" && !seg[1] && m === "GET") {
      const days = Math.min(365, parseInt(q.get("days") || "30", 10) || 30);
      const from = Date.now() - 14 * 86400000, to = Date.now() + days * 86400000;
      const posts = (await call("GET", "/posts")).posts.filter((p) => !p.when || (new Date(p.when).getTime() >= from && new Date(p.when).getTime() <= to))
        .sort((a, b) => (a.when || "9").localeCompare(b.when || "9"));
      return json({ now, note: "Posts from the last 14 days through the next " + days + " days, plus undated drafts.", posts: posts.map((p) => postSummary(p, false)) });
    }
    if (seg[0] === "posts" && seg[1] && m === "GET") return json({ now, post: postSummary((await call("GET", "/posts/" + encodeURIComponent(seg[1]))).post, true) });
    if (seg[0] === "posts" && !seg[1] && m === "POST") {
      const body = await buildPost(await request.json(), null, call);
      const d = await call("POST", "/posts", body);
      return json({ created: true, post: postSummary(d.post, true) }, 201);
    }
    if (seg[0] === "posts" && seg[1] && (m === "PATCH" || m === "POST")) {
      const existing = (await call("GET", "/posts/" + encodeURIComponent(seg[1]))).post;
      const body = await buildPost(await request.json(), existing, call);
      const d = await call("PATCH", "/posts/" + encodeURIComponent(seg[1]), body);
      return json({ updated: true, post: postSummary(d.post, true) });
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    return json({ error: e.message }, e.status || 400);
  }
}

// Turn the GPT's simple fields into a planner post (new) or a partial update (existing).
async function buildPost(b, existing, call) {
  const out = {};
  const animalsList = b.animalIds ? (await call("GET", "/animals")).animals : null;
  if (Array.isArray(b.animalIds)) {
    const picked = b.animalIds.map((id) => animalsList.find((a) => a.id === String(id) || a.name.toLowerCase() === String(id).toLowerCase()));
    const missing = b.animalIds.filter((_, i) => !picked[i]);
    if (missing.length) throw Object.assign(new Error("Unknown animal: " + missing.join(", ") + ". Use listAnimals to get ids."), { status: 400 });
    out.subjectType = picked.length ? "animals" : "none";
    out.animals = picked.map((a) => ({ id: a.id, name: a.name }));
  }
  if (b.eventTitle) { out.subjectType = "event"; out.eventId = "_other"; out.eventTitle = String(b.eventTitle); out.animals = []; }
  if (!existing && !out.subjectType) out.subjectType = "none";
  if (b.title != null) out.title = String(b.title);
  if (b.notes != null) out.notes = String(b.notes);
  if (b.usesVideo != null) out.video = !!b.usesVideo;
  if (b.videoNote != null) out.videoNote = String(b.videoNote);

  // Channels and times
  const chans = b.channels ? { fb: b.channels === "fb" || b.channels === "both", ig: b.channels === "ig" || b.channels === "both" } : null;
  if (!existing && !chans) throw Object.assign(new Error("channels is required: fb, ig or both."), { status: 400 });
  const both = parseTime(b.scheduledAt);
  if (b.scheduledAt && !both) throw Object.assign(new Error("scheduledAt must look like 2027-01-07T09:00 (Indiana time) or include an offset."), { status: 400 });
  for (const c of ["fb", "ig"]) {
    const ch = {};
    if (chans) ch.on = chans[c];
    const t = parseTime(b[c + "ScheduledAt"]) || both;
    if (t) ch.at = t;
    const text = b[c === "fb" ? "facebookText" : "instagramText"];
    if (text != null) ch.text = String(text);
    if (Object.keys(ch).length) out[c] = Object.assign({}, existing ? {} : { on: false, text: "" }, ch);
  }
  if (!existing) { out.fb = out.fb || { on: false }; out.ig = out.ig || { on: false }; }

  // Song (looked up on Apple Music for artwork and a preview when possible)
  if (b.song && (b.song.title || typeof b.song === "string")) {
    const title = typeof b.song === "string" ? b.song : b.song.title, artist = typeof b.song === "string" ? "" : b.song.artist || "";
    let song = { title, artist };
    try {
      const r = await call("GET", "/songs?q=" + encodeURIComponent((title + " " + artist).trim()));
      const hit = (r.songs || []).find((s) => s.title.toLowerCase().includes(title.toLowerCase().slice(0, 12))) || null;
      if (hit) song = hit;
    } catch (e) {}
    out.ig = Object.assign(out.ig || {}, { song });
  }

  // Photos: by photoId from getAnimal, or the first three of the first animal when none are given on a new post
  const subjectAnimals = out.animals || (existing ? existing.animals : []);
  if (Array.isArray(b.photoIds) || (!existing && subjectAnimals.length)) {
    const details = {};
    const photosFor = async (id) => (details[id] = details[id] || (await call("GET", "/animals/" + encodeURIComponent(id))));
    if (Array.isArray(b.photoIds)) {
      out.photos = [];
      for (const pid of b.photoIds.slice(0, 10)) {
        const s = String(pid);
        if (s.startsWith("up:")) out.photos.push({ src: "upload", id: s.slice(3) });
        else if (s.startsWith("sl:")) {
          const [, aid, idx] = s.split(":");
          const d = await photosFor(aid), u = (d.animal.photos || [])[+idx];
          if (!u) throw Object.assign(new Error("Unknown photoId " + s + ". Use getAnimal to list photos."), { status: 400 });
          out.photos.push({ src: "shelterluv", url: u });
        } else if (/^https:\/\//.test(s)) out.photos.push({ src: "shelterluv", url: s });
      }
    } else {
      const d = await photosFor(subjectAnimals[0].id);
      out.photos = (d.animal.photos || []).slice(0, 3).map((u) => ({ src: "shelterluv", url: u }));
    }
  }
  return out;
}

// ---------- OpenAPI schema for the GPT's Action (public; it contains no data) ----------
export function openapi(origin) {
  const str = { type: "string" };
  const postFields = {
    animalIds: { type: "array", items: str, description: "Shelterluv ids (from listAnimals) of the animal(s) the post is about. Leave out for event or general posts." },
    eventTitle: { type: "string", description: "For a post about an event: the event's name." },
    title: { type: "string", description: "Short internal title for Eric's lists (required for general posts with no animal or event)." },
    channels: { type: "string", enum: ["fb", "ig", "both"], description: "Where it will be posted. Required when creating." },
    scheduledAt: { type: "string", description: "When to post, in Indiana time, like 2027-01-07T09:00. Applies to both channels." },
    fbScheduledAt: { type: "string", description: "Optional different time for Facebook only." },
    igScheduledAt: { type: "string", description: "Optional different time for Instagram only." },
    facebookText: { type: "string", description: "The full Facebook post text." },
    instagramText: { type: "string", description: "The full Instagram caption, with hashtags." },
    song: { type: "object", properties: { title: str, artist: str }, description: "Instagram song suggestion." },
    photoIds: { type: "array", items: str, description: "photoId values from getAnimal, in the order to post them. If left out on a new animal post, the first three photos are used." },
    usesVideo: { type: "boolean", description: "True if the post uses a video (the video itself isn't stored)." },
    videoNote: { type: "string" },
    notes: { type: "string", description: "Private notes for Eric." },
  };
  const ok = { "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } } };
  return {
    openapi: "3.1.0",
    info: { title: "RR Social Planner", version: "1.0", description: "Redemption Rescue's social media planner: animals, events and planned Facebook/Instagram posts." },
    servers: [{ url: origin + "/planner/gpt" }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } }, schemas: {} },
    security: [{ bearer: [] }],
    paths: {
      "/animals": { get: { operationId: "listAnimals", summary: "List animals with days since their last post", parameters: [{ name: "group", in: "query", required: false, schema: { type: "string", enum: ["current", "available", "coming_soon", "adopted", "all"] }, description: "Default current (available + coming soon)." }], responses: ok } },
      "/animals/{id}": { get: { operationId: "getAnimal", summary: "One animal's full bio, details, photos (with photoIds) and posts", parameters: [{ name: "id", in: "path", required: true, schema: str }], responses: ok } },
      "/needs": { get: { operationId: "whoNeedsAPost", summary: "Available animals ordered by who most needs a post", responses: ok } },
      "/events": { get: { operationId: "listEvents", summary: "Upcoming Redemption Rescue events from the website", responses: ok } },
      "/posts": {
        get: { operationId: "listPosts", summary: "Planned and recent posts", parameters: [{ name: "days", in: "query", required: false, schema: { type: "integer" }, description: "How many days ahead (default 30)." }], responses: ok },
        post: { operationId: "createPost", summary: "Create a planned post (Facebook and/or Instagram)", requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: postFields, required: ["channels"] } } } }, responses: ok },
      },
      "/posts/{id}": {
        get: { operationId: "getPost", summary: "One post with its full text", parameters: [{ name: "id", in: "path", required: true, schema: str }], responses: ok },
        patch: { operationId: "updatePost", summary: "Change a post: only the fields you send change (text, time, photos, song, channels)", parameters: [{ name: "id", in: "path", required: true, schema: str }], requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: postFields } } } }, responses: ok },
      },
    },
  };
}
