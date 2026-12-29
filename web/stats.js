/*
  Adoption counts widget for Squarespace: This Month, Last Month and This Year, split into
  dogs and cats. Numbers count up when the section scrolls into view.

    <div id="slv-stats"></div>
    <script src="https://animals.redemptionrescueinc.com/stats.js" defer></script>

  Optional override on the div: data-data-url="https://.../stats.json"

  Through December and January (when stats.json has a "recap"), it shows a year-in-review instead:
  a count-up total and a month-by-month reel of adopted animals' photos with a bar chart.
  Add data-recap="off" on the div to keep the regular counts.
*/
(function () {
  var script = document.currentScript ||
    [].slice.call(document.querySelectorAll("script[src]")).filter(function (s) { return /\/stats\.js(\?|$)/.test(s.src); })[0];
  var BASE = script ? script.src.replace(/[^\/?#]*([?#].*)?$/, "") : "https://animals.redemptionrescueinc.com/";

  var root = document.getElementById("slv-stats");
  if (!root || root.getAttribute("data-slv-ready")) return;
  root.setAttribute("data-slv-ready", "1");
  root.classList.add("slv");
  var DATA_URL = root.getAttribute("data-data-url") || BASE + "stats.json";

  // Short cache window so published changes reach visitors within ~10 minutes.
  var version = Math.floor(Date.now() / 600000);
  if (!document.querySelector("link[data-slv-css]")) {
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = BASE + "adopt.css?v=" + version;
    link.setAttribute("data-slv-css", "");
    document.head.appendChild(link);
  }

  var DOG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 5c-3.6 0-6.2 2.6-6.2 6.4v2.8C5.8 18.3 8.6 21 12 21s6.2-2.7 6.2-6.8v-2.8C18.2 7.6 15.6 5 12 5zm-2.6 7.2a1.1 1.1 0 1 0 0 .01zM14.6 12.2a1.1 1.1 0 1 0 0 .01zM12 15.2c-.9 0-1.6.4-1.6.9s.7 1.3 1.6 1.3 1.6-.8 1.6-1.3-.7-.9-1.6-.9z"/>' +
    '<path d="M6.4 6.2C4.6 5.6 2.6 6.4 2.2 8.6c-.4 2.2.4 5 1.6 6.4.7.8 1.8.4 2-.6V9.2c0-1.2.2-2.2.6-3zM17.6 6.2c1.8-.6 3.8.2 4.2 2.4.4 2.2-.4 5-1.6 6.4-.7.8-1.8.4-2-.6V9.2c0-1.2-.2-2.2-.6-3z"/></svg>';
  var CAT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M4.2 2.8c.3-.4.9-.4 1.2-.1L9 6.2c1-.3 2-.4 3-.4s2 .1 3 .4l3.6-3.5c.3-.3.9-.3 1.2.1.2.2.2.4.2.6V12c0 5-3.6 9-8 9s-8-4-8-9V3.4c0-.2 0-.4.2-.6zM9 12.4a1.1 1.4 0 1 0 0 .01zM15 12.4a1.1 1.4 0 1 0 0 .01zM12 15.4l-1.2 1h2.4z"/></svg>';

  var TILES = [
    { key: "thisMonth", title: "This month", sub: function (s) { return "in " + s.label; } },
    { key: "lastMonth", title: "Last month", sub: function (s) { return "in " + s.label; } },
    { key: "thisYear", title: "This year", sub: function (s) { return "in " + s.label; }, featured: true }
  ];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function num(n) {
    return '<span class="slv-count-up" data-target="' + (Number(n) || 0) + '">0</span>';
  }

  function render(stats) {
    if (stats.recap && root.getAttribute("data-recap") !== "off") return renderRecap(stats.recap);
    root.innerHTML = '<div class="slv-stats">' + TILES.map(function (t) {
      var s = stats[t.key] || { count: 0, dogs: 0, cats: 0, other: 0, label: "" };
      var total = Number(s.count) || 0;
      return '<div class="slv-stat' + (t.featured ? " slv-stat-featured" : "") + '">' +
        '<div class="slv-stat-label">' + esc(t.title) + "</div>" +
        '<div class="slv-stat-num">' + num(total) + "</div>" +
        '<div class="slv-stat-sub">' + (total === 1 ? "adoption " : "adoptions ") + esc(t.sub(s)) + "</div>" +
        '<div class="slv-stat-split">' +
          '<span title="Dogs">' + DOG + num(s.dogs) + (s.dogs === 1 ? " dog" : " dogs") + "</span>" +
          '<span title="Cats">' + CAT + num(s.cats) + (s.cats === 1 ? " cat" : " cats") + "</span>" +
          (s.other ? "<span>" + num(s.other) + " other</span>" : "") +
        "</div>" +
      "</div>";
    }).join("") + "</div>";
    animateWhenVisible(root.querySelector(".slv-stats"));
  }

  function countUp(el, delay) {
    var target = Number(el.getAttribute("data-target")) || 0;
    var duration = 1400 + Math.min(target, 400) * 2;
    var start = null;
    function frame(now) {
      if (start === null) start = now + delay;
      var p = Math.max(0, Math.min(1, (now - start) / duration));
      var eased = 1 - Math.pow(1 - p, 4);
      el.textContent = Math.round(target * eased).toLocaleString("en-US");
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function finish(section) {
    section.classList.add("slv-in");
    section.querySelectorAll(".slv-count-up").forEach(function (el) {
      el.textContent = Number(el.getAttribute("data-target")).toLocaleString("en-US");
    });
  }

  function play(section) {
    section.classList.add("slv-in");
    section.querySelectorAll(".slv-stat").forEach(function (tile, i) {
      tile.querySelectorAll(".slv-count-up").forEach(function (el) { countUp(el, 150 + i * 120); });
    });
  }

  function animateWhenVisible(section) {
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !("IntersectionObserver" in window)) return finish(section);
    var io = new IntersectionObserver(function (entries) {
      if (!entries[0].isIntersecting) return;
      io.disconnect();
      play(section);
    }, { threshold: 0.35 });
    io.observe(section);
  }

  // ---------- year in review ----------
  var REDUCE = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
  var PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>';
  var STEP_MS = 2800, FINALE_MS = 7000;
  function plural(n, one, many) { return (Number(n) || 0).toLocaleString("en-US") + " " + (n === 1 ? one : many); }
  function firstName(n) { return String(n || "").split(/\s*[\/(]/)[0].trim(); }

  function renderRecap(r) {
    var months = r.months || [], max = Math.max.apply(null, months.map(function (m) { return m.count; }).concat([1]));
    var running = 0, cum = months.map(function (m) { running += m.count; return running; });
    var confetti = "";
    for (var i = 0; i < 18; i++) confetti += '<i style="left:' + ((i * 37) % 100) + "%;animation-delay:" + ((i * 0.53) % 6).toFixed(2) + "s;animation-duration:" + (6 + (i % 5)).toFixed(0) + "s;--h:" + ((i * 47) % 360) + '"></i>';
    root.innerHTML =
      '<section class="slv-rc" aria-label="' + esc(r.year) + ' adoptions year in review">' +
        '<div class="slv-rc-confetti" aria-hidden="true">' + confetti + "</div>" +
        '<div class="slv-rc-head">' +
          '<div class="slv-rc-eyebrow">' + esc(r.year) + " \u00b7 A year of happy endings</div>" +
          '<div class="slv-rc-total">' + num(r.count) + "</div>" +
          '<div class="slv-rc-lede">animals found their families with Redemption Rescue</div>' +
          '<div class="slv-rc-split"><span>' + DOG + num(r.dogs) + " dogs</span><span>" + CAT + num(r.cats) + " cats</span>" + (r.other ? "<span>" + num(r.other) + " other</span>" : "") + "</div>" +
        "</div>" +
        '<div class="slv-rc-stage" aria-live="polite"></div>' +
        '<div class="slv-rc-bars" role="tablist" aria-label="Adoptions by month">' + months.map(function (m, i) {
          return '<button type="button" role="tab" class="slv-rc-bar' + (m.future ? " slv-rc-future" : "") + '" data-i="' + i + '" aria-label="' + esc(m.label) + ": " + plural(m.count, "adoption", "adoptions") + '">' +
            '<span class="slv-rc-barn">' + m.count + '</span><span class="slv-rc-col"><span style="height:' + Math.max(4, Math.round(m.count / max * 100)) + '%"></span></span><span class="slv-rc-barl">' + esc(m.short.charAt(0)) + "<b>" + esc(m.short.slice(1)) + "</b></span></button>";
        }).join("") +
        '</div><button type="button" class="slv-rc-play" aria-label="Pause">' + PAUSE + '</button>' +
      "</section>";
    var sec = root.querySelector(".slv-rc"), stage = sec.querySelector(".slv-rc-stage"), bars = [].slice.call(sec.querySelectorAll(".slv-rc-bar")), btn = sec.querySelector(".slv-rc-play");
    var cur = -1, timer = null, playing = !REDUCE, visible = false, started = false;
    var lastMonth = months.reduce(function (a, m, i) { return m.future ? a : i; }, 11);

    function preload(i) { (months[i] && months[i].animals || []).slice(0, 4).forEach(function (a) { var im = new Image(); im.decoding = "async"; im.src = a.photo; }); }
    function polaroids(list, n) {
      return list.slice(0, n).map(function (a, k) {
        return '<figure class="slv-rc-pol" style="--k:' + k + ";--r:" + [-7, 5, -3, 8, -5, 3, -8, 6][k % 8] + 'deg"><img src="' + esc(a.photo) + '" alt="' + esc(firstName(a.name)) + ', adopted" decoding="async"><figcaption>' + esc(firstName(a.name)) + "</figcaption></figure>";
      }).join("");
    }
    function show(i) {
      cur = i;
      bars.forEach(function (b, j) { b.classList.toggle("slv-rc-on", j <= i && i < 12); b.classList.toggle("slv-rc-active", j === i); b.setAttribute("aria-selected", j === i ? "true" : "false"); });
      if (i >= 12) {   // finale: the whole year
        bars.forEach(function (b, j) { b.classList.toggle("slv-rc-on", !months[j].future); });
        var pick = months.map(function (m) { return m.animals[0]; }).filter(Boolean);
        stage.innerHTML = '<div class="slv-rc-card slv-rc-finale"><div class="slv-rc-text"><div class="slv-rc-month">' + esc(r.year) + '</div><div class="slv-rc-count">' + plural(r.count, "happy ending", "happy endings") + '</div><div class="slv-rc-note">Thank you to every adopter, foster, volunteer and donor who made it happen. \ud83d\udc9a</div></div>' +
          '<div class="slv-rc-pols slv-rc-many">' + polaroids(pick, 8) + "</div></div>";
        return;
      }
      var m = months[i];
      stage.innerHTML = '<div class="slv-rc-card"><div class="slv-rc-text"><div class="slv-rc-month">' + esc(m.label) + "</div>" +
        '<div class="slv-rc-count">' + plural(m.count, "adoption", "adoptions") + "</div>" +
        '<div class="slv-rc-note">' + [m.dogs ? plural(m.dogs, "dog", "dogs") : "", m.cats ? plural(m.cats, "cat", "cats") : ""].filter(Boolean).join(" \u00b7 ") + "</div>" +
        '<div class="slv-rc-run">' + (m.future ? "Coming soon" : "Year so far: <b>" + cum[i].toLocaleString("en-US") + "</b>") + "</div></div>" +
        '<div class="slv-rc-pols">' + (m.animals.length ? polaroids(m.animals, 4) : '<div class="slv-rc-empty">\ud83d\udc3e</div>') + "</div></div>";
      preload(i + 1 > lastMonth ? 0 : i + 1);
    }
    function next() { show(cur >= 12 ? 0 : cur >= lastMonth ? 12 : cur + 1); schedule(); }
    function schedule() { clearTimeout(timer); if (playing && visible) timer = setTimeout(next, cur >= 12 ? FINALE_MS : STEP_MS); }
    function setPlaying(on) { playing = on; btn.innerHTML = on ? PAUSE : PLAY; btn.setAttribute("aria-label", on ? "Pause" : "Play"); sec.classList.toggle("slv-rc-paused", !on); schedule(); }
    btn.onclick = function () { if (!playing && cur >= 12) cur = -1; setPlaying(!playing); if (playing && cur < 0) next(); };
    bars.forEach(function (b) { b.onclick = function () { setPlaying(false); show(+b.getAttribute("data-i")); }; });

    if (REDUCE || !("IntersectionObserver" in window)) { finish(sec); setPlaying(false); show(12); return; }
    show(0); preload(0);
    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
      if (visible && !started) { started = true; sec.classList.add("slv-in"); sec.querySelectorAll(".slv-rc-head .slv-count-up").forEach(function (el, k) { countUp(el, 150 + k * 120); }); show(0); }
      schedule();
    }, { threshold: 0.3 }).observe(sec);
  }

  fetch(DATA_URL + (DATA_URL.indexOf("?") < 0 ? "?" : "&") + "v=" + version)
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(render)
    .catch(function () { root.innerHTML = ""; });
})();
