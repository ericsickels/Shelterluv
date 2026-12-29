// What an AI assistant (ChatGPT / Claude, through the MCP server in mcp.js) can do in the planner: read animals,
// events and posts, and create or update posts (marked "ChatGPT"). It can't delete posts or mark them posted.
// These run the same planner API the app uses.
import { handleApi } from "./api.js";

export const TZ = "America/Indiana/Indianapolis";
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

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
  const ch = (c) => (p[c].on ? Object.assign({ status: p[c].status, scheduledInMeta: p[c].viaScheduler || undefined, scheduledAt: local(p[c].at), scheduledAtISO: p[c].at, postedAt: local(p[c].postedAt) },
    full ? { text: p[c].text } : { textPreview: (p[c].text || "").slice(0, 160) }) : null);
  return { id: p.id, title: p.title || null, subjectType: p.subjectType, animals: p.animals.map((a) => a.name), animalIds: p.animals.map((a) => a.id), event: p.eventTitle,
    status: p.status, when: local(p.when), facebook: ch("fb"), instagram: ch("ig") && Object.assign(ch("ig"), { song: p.ig.song ? p.ig.song.title + (p.ig.song.artist ? " – " + p.ig.song.artist : "") : null }),
    photoCount: p.photos.length, usesVideo: p.video, notes: p.notes || null, madeBy: p.source === "chatgpt" ? "ChatGPT" : p.source === "claude" ? "Claude" : "Eric", link: "https://animals.redemptionrescueinc.com/planner/posts/" + p.id };
}

// ---------- the router ----------
// The assistant's actions, after its access has been checked (by key above, or by OAuth in mcp.js).
// clientName is the connected app's name (e.g. "ChatGPT" or "Claude"); posts it creates are tagged with it.
export async function gptRoute(request, env, workerCtx, path, clientName) {
  const isClaude = /claude|anthropic/i.test(clientName || "");
  const who = isClaude ? ["Claude", "claude"] : ["ChatGPT", "chatgpt"];
  const origin = new URL(request.url).origin, m = request.method, seg = path.split("/").filter(Boolean), q = new URL(request.url).searchParams;
  const call = async (method, p, body) => {
    const u = new URL(request.url); u.pathname = "/planner/api" + p.split("?")[0]; u.search = p.includes("?") ? p.slice(p.indexOf("?")) : "";
    const res = await handleApi(new Request(u, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env, workerCtx, p.split("?")[0], who[0], who[1]);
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
    if (missing.length) throw Object.assign(new Error("Unknown animal: " + missing.join(", ") + ". Use list_animals to get ids."), { status: 400 });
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
          if (!u) throw Object.assign(new Error("Unknown photoId " + s + ". Use get_animal to list photos."), { status: 400 });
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
