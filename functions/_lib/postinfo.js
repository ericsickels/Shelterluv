// /post-info: one plain, readable web page with everything someone writing social posts needs: available
// animals (full details and bios), Coming Soon, recently adopted and upcoming events. Built from the same
// live data as the widgets, so it's always current. Plain HTML with no scripts, so AI assistants (e.g. ChatGPT
// browsing) and people can read it from a link.
import { getFile } from "./data.js";

const SITE = "https://redemptionrescueinc.com";
const ADOPT_LINK = SITE + "/adopt#animal-";
const TZ = "America/New_York";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function age(m) {
  if (m == null || m === "") return "";
  const y = Math.floor(m / 12), r = m % 12;
  if (!y) return r + (r === 1 ? " month" : " months");
  return y + (y === 1 ? " year" : " years") + (r ? ", " + r + (r === 1 ? " month" : " months") : "");
}
function daysSince(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return null;
  return Math.max(0, Math.floor((Date.now() - Date.UTC(+m[1], m[2] - 1, +m[3])) / 86400000));
}
const longDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? new Date(Date.UTC(+m[1], m[2] - 1, +m[3], 12)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
};
const when = (ms) => new Date(ms).toLocaleString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const paras = (text) => String(text || "").split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => "<p>" + esc(p).replace(/\n/g, "<br>") + "</p>").join("");

function animal(a, section) {
  const d = daysSince(a.intakeDate);
  const facts = [
    ["Animal ID", a.id],
    ["Link to share", `<a href="${ADOPT_LINK}${encodeURIComponent(a.id)}">${ADOPT_LINK}${esc(a.id)}</a>`, true],
    ["Status", a.status + (/^Hold/.test(a.status || "") ? " (Pending: applications are under review, but people can still apply)" : "")],
    ["Type", a.type], ["Sex", a.sex], ["Age", age(a.ageMonths)], ["Breed", a.breed], ["Size", a.size],
    ["Weight", a.weightLbs ? a.weightLbs + " lbs" : ""], ["Color", [a.color, a.pattern].filter((x) => x && x !== "None").join(", ")],
    ["Spayed/neutered", a.altered],
    ["Adoption fee", section === "available" && a.adoptionFee ? "$" + a.adoptionFee : ""],
    ["Days with us", d == null ? "" : d + (d === 1 ? " day" : " days") + " (since " + longDate(a.intakeDate) + ")"],
    ["Traits", (a.attributes || []).join(", ")],
    ["Photos", (a.photos || []).slice(0, 4).map((u, i) => `<a href="${esc(u)}">Photo ${i + 1}</a>`).join(" · "), true],
  ].filter((f) => f[1]);
  return `<article id="animal-${esc(a.id)}"><h3>${esc(a.name)}</h3><dl>` +
    facts.map((f) => `<dt>${esc(f[0])}</dt><dd>${f[2] ? f[1] : esc(f[1])}</dd>`).join("") +
    `</dl><h4>About ${esc(a.name)}</h4>${paras(a.description) || "<p>(No bio yet.)</p>"}</article>`;
}

export async function renderPostInfo(context) {
  const [avail, soon, care, adopted, stats, events] = await Promise.all(
    ["animals", "coming-soon", "unavailable", "adopted", "stats", "events"].map((f) => getFile(context, f).catch(() => null)));
  const list = (d) => (d && d.animals) || [];
  const byName = (x, y) => (x.type || "").localeCompare(y.type || "") || x.name.localeCompare(y.name);
  const available = list(avail).slice().sort(byName), comingSoon = list(soon).concat(list(care)).sort(byName);
  const dogs = available.filter((a) => a.type === "Dog").length, cats = available.filter((a) => a.type === "Cat").length;
  const upcoming = ((events && events.events) || []).filter((e) => (e.end || e.start) > Date.now());
  const y = stats && stats.thisYear, m = stats && stats.thisMonth;

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Redemption Rescue: animals and events for social posts</title>
<style>body{font:16px/1.5 -apple-system,Helvetica,Arial,sans-serif;max-width:820px;margin:24px auto;padding:0 16px;color:#222}
h1{margin-bottom:4px}h2{margin-top:40px;border-bottom:2px solid #222;padding-bottom:4px}article{margin:20px 0 28px;padding-bottom:16px;border-bottom:1px solid #ddd}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 14px;margin:8px 0}dt{font-weight:600;color:#555}dd{margin:0}h4{margin:12px 0 4px}.note{color:#555}</style></head><body>
<h1>Redemption Rescue: animals and events for social posts</h1>
<p class="note">Live data from our shelter records, updated about every 30 minutes. Last checked ${esc(when(Date.now()))} (Eastern).
Redemption Rescue is a foster-based, all-breed nonprofit animal rescue in Indiana. Website: <a href="${SITE}">${SITE}</a>. Adopt page: <a href="${SITE}/adopt">${SITE}/adopt</a>.</p>
<p class="note">To link a post to one animal, use its "Link to share" (${ADOPT_LINK}&lt;Animal ID&gt;); it opens that animal's details on our adopt page.</p>

<h2>Quick numbers</h2><ul>
<li>Available for adoption right now: ${available.length} (${dogs} dogs, ${cats} cats)</li>
<li>Coming soon: ${comingSoon.length}</li>
${y ? `<li>Adopted in ${esc(y.label)} so far: ${y.count} (${y.dogs} dogs, ${y.cats} cats)</li>` : ""}
${m ? `<li>Adopted in ${esc(m.label)} so far: ${m.count}</li>` : ""}
<li>Recently adopted (last 60 days): ${list(adopted).length}</li></ul>

<h2>Available for adoption (${available.length})</h2>
${available.map((a) => animal(a, "available")).join("") || "<p>No animals are listed right now.</p>"}

<h2>Coming soon (${comingSoon.length})</h2>
<p class="note">Not adoptable yet: settling in, or getting vet care before they're ready. Their links open their details on the adopt page.</p>
${comingSoon.map((a) => animal(a, "soon")).join("") || "<p>None right now.</p>"}

<h2>Recently adopted: happy tails (${list(adopted).length})</h2>
<ul>${list(adopted).map((a) => `<li><b>${esc(a.name)}</b> (${esc([a.type, a.sex, age(a.ageMonths), a.breed].filter(Boolean).join(", "))}), adopted ${esc(longDate(a.adoptedDate))}${a.photo ? ` · <a href="${esc(a.photo)}">photo</a>` : ""}</li>`).join("") || "<li>None in the last 60 days.</li>"}</ul>

<h2>Upcoming events (${upcoming.length})</h2>
${upcoming.map((e) => `<article><h3>${esc(e.title)}</h3><dl><dt>When</dt><dd>${esc(when(e.start))}${e.end ? " to " + esc(new Date(e.end).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" })) : ""}</dd>` +
    (e.venue || e.address ? `<dt>Where</dt><dd>${esc([e.venue, e.address].filter(Boolean).join(", "))}</dd>` : "") +
    (e.url ? `<dt>Event page</dt><dd><a href="${esc(e.url)}">${esc(e.url)}</a></dd>` : "") + `</dl>${e.excerpt ? paras(e.excerpt) : ""}</article>`).join("") || "<p>No upcoming events posted.</p>"}
</body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } });
}
