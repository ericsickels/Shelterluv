/*
  "Tails of <year>" homepage banner for Squarespace. A skinny, bright banner with the year's adoption
  count and adoptee photos. Clicking it plays the year-in-review story full-screen right on the page
  (in an overlay, from animals.redemptionrescueinc.com/year-in-review), so visitors never leave.

    <div id="rr-tails"></div>
    <script src="https://animals.redemptionrescueinc.com/tails.js" defer></script>

  Shows only while the year in review is available (December and January); otherwise it hides itself.
  Linking to the homepage with #tails opens the story straight away.
*/
(function () {
  var script = document.currentScript ||
    [].slice.call(document.querySelectorAll("script[src]")).filter(function (s) { return /\/tails\.js(\?|$)/.test(s.src); })[0];
  var BASE = script ? script.src.replace(/[^\/?#]*([?#].*)?$/, "") : "https://animals.redemptionrescueinc.com/";
  var root = document.getElementById("rr-tails");
  if (!root || root.getAttribute("data-ready")) return;
  root.setAttribute("data-ready", "1");

  var css = [
    "@import url('https://fonts.googleapis.com/css2?family=Solway:wght@800&family=Inter:wght@700;900&display=swap');",
    ".rrt{position:relative;overflow:hidden;display:flex;align-items:center;gap:28px;width:100%;box-sizing:border-box;min-height:150px;padding:18px 34px;border-radius:22px;background:#ff4f9a;color:#fff;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;cursor:pointer;text-align:left;border:0;box-shadow:0 14px 34px rgba(255,47,134,.35);transition:transform .25s,box-shadow .25s;-webkit-tap-highlight-color:transparent}",
    ".rrt:hover{transform:translateY(-3px);box-shadow:0 20px 44px rgba(255,47,134,.45)}",
    ".rrt:focus-visible{outline:4px solid #fff36b;outline-offset:3px}",
    ".rrt *{box-sizing:border-box}",
    ".rrt-b{position:absolute;border-radius:50%;pointer-events:none;animation:rrtf 7s ease-in-out infinite alternate}",
    "@keyframes rrtf{to{transform:translateY(-14px)}}",
    ".rrt-id{position:relative;z-index:2;display:flex;align-items:center;gap:16px;flex:none}",
    ".rrt-logo{width:74px;height:74px;border-radius:50%;background:#fff;padding:4px;box-shadow:0 6px 16px rgba(0,0,0,.2)}",
    ".rrt-ttl{display:flex;flex-direction:column;align-items:flex-start;line-height:1}",
    ".rrt-st{background:#1b1b1b;color:#fff36b;font-weight:900;font-size:15px;letter-spacing:1.5px;padding:6px 14px;border-radius:999px;transform:rotate(-6deg);text-transform:uppercase}",
    ".rrt-yr{font:800 72px/0.95 Solway,Georgia,serif;color:#fff36b;letter-spacing:-2px;text-shadow:0 4px 0 rgba(0,0,0,.12);margin-top:4px}",
    ".rrt-num{position:relative;z-index:2;flex:none;display:flex;flex-direction:column;line-height:1}",
    ".rrt-n{font:800 64px/1 Solway,Georgia,serif;font-variant-numeric:tabular-nums}",
    ".rrt-l{font-weight:900;font-size:17px;margin-top:6px;max-width:190px;line-height:1.2}",
    ".rrt-pics{position:relative;z-index:1;flex:1;min-width:0;height:120px}",
    ".rrt-pics{--pw:96px}.rrt-pol{position:absolute;top:50%;width:var(--pw);background:#fff;padding:5px 5px 16px;border-radius:5px;box-shadow:0 8px 18px rgba(0,0,0,.28);transition:transform .35s}",
    ".rrt-pol img{display:block;width:100%;aspect-ratio:1;object-fit:cover;border-radius:3px}",
    ".rrt:hover .rrt-pol{transform:translateY(-50%) rotate(0deg) scale(1.04)!important}",
    ".rrt-go{position:relative;z-index:2;flex:none;display:flex;align-items:center;gap:12px;background:#fff;color:#ff2f86;font-weight:900;font-size:18px;padding:12px 22px 12px 12px;border-radius:999px;box-shadow:0 8px 22px rgba(0,0,0,.25);animation:rrtp 1.8s ease-out infinite}",
    ".rrt-go i{width:46px;height:46px;border-radius:50%;background:#ff4f9a;display:flex;align-items:center;justify-content:center}",
    ".rrt-go i:after{content:'';margin-left:5px;border-left:17px solid #fff;border-top:11px solid transparent;border-bottom:11px solid transparent}",
    "@keyframes rrtp{0%{box-shadow:0 0 0 0 rgba(255,255,255,.75),0 8px 22px rgba(0,0,0,.25)}100%{box-shadow:0 0 0 16px rgba(255,255,255,0),0 8px 22px rgba(0,0,0,.25)}}",
    ".rrt-c{position:absolute;width:8px;height:15px;border-radius:2px;pointer-events:none;z-index:1}",
    "@media (max-width:900px){.rrt{flex-wrap:wrap;gap:14px 18px;padding:18px 20px;min-height:0}.rrt-pics{order:3;flex-basis:100%;height:96px}.rrt-pics{--pw:76px}.rrt-go{order:4;margin:0 auto}.rrt-yr{font-size:56px}.rrt-n{font-size:50px}.rrt-logo{width:58px;height:58px}}",
    "@media (max-width:480px){.rrt-id{gap:10px}.rrt-logo{width:48px;height:48px}.rrt-yr{font-size:44px}.rrt-st{font-size:12px}.rrt-n{font-size:40px}.rrt-l{font-size:14px;max-width:130px}.rrt-pics{--pw:64px}.rrt-pics{height:82px}.rrt-go{font-size:16px}}",
    "@media (prefers-reduced-motion:reduce){.rrt-b,.rrt-go{animation:none}}",
    // full-screen player
    ".rrt-ov{position:fixed;inset:0;z-index:2147483000;background:rgba(10,10,10,.94);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .3s}",
    ".rrt-ov.on{opacity:1}",
    ".rrt-ov iframe{width:100%;height:100%;border:0;display:block;background:transparent}",
    ".rrt-x{position:absolute;top:max(14px,env(safe-area-inset-top));right:14px;z-index:2;width:44px;height:44px;border-radius:50%;border:0;background:rgba(255,255,255,.92);color:#111;font:700 26px/44px Inter,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.4)}",
    "@media (min-width:700px){.rrt-x{top:20px;right:24px}}",
  ].join("\n");
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  // ---- full-screen player ----
  var ov = null, lastFocus = null;
  function open(fromHash) {
    if (ov) return;
    lastFocus = document.activeElement;
    ov = document.createElement("div"); ov.className = "rrt-ov";
    ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "Tails of the year video");
    ov.innerHTML = '<iframe src="' + BASE + 'year-in-review" allow="autoplay; fullscreen" title="Tails of the year"></iframe><button class="rrt-x" aria-label="Close">\u00d7</button>';
    document.body.appendChild(ov);
    document.documentElement.style.overflow = "hidden";
    requestAnimationFrame(function () { ov.classList.add("on"); });
    ov.querySelector(".rrt-x").onclick = function () { close(); };
    ov.querySelector(".rrt-x").focus();
    if (!fromHash && history.pushState) history.pushState({ rrTails: 1 }, "", location.pathname + location.search + "#tails");
  }
  function close(fromPop) {
    if (!ov) return;
    var el = ov; ov = null; el.classList.remove("on");
    setTimeout(function () { el.remove(); }, 300);   // removing the frame also stops the music
    document.documentElement.style.overflow = "";
    if (!fromPop && location.hash === "#tails") {
      if (history.state && history.state.rrTails) history.back();
      else history.replaceState(null, "", location.pathname + location.search);
    }
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  document.addEventListener("keydown", function (e) { if (ov && e.key === "Escape") close(); });
  window.addEventListener("message", function (e) {   // Esc pressed inside the story
    if (ov && e.data === "rr-tails-close" && BASE.indexOf(e.origin) === 0) close();
  });
  window.addEventListener("popstate", function () { if (ov && location.hash !== "#tails") close(true); else if (!ov && location.hash === "#tails") open(true); });

  // ---- banner ----
  fetch(BASE + "stats.json?v=" + Math.floor(Date.now() / 600000)).then(function (r) { return r.json(); }).then(function (d) {
    var R = d && d.recap;
    if (!R) { root.style.display = "none"; return; }
    var seen = {}, pics = [];
    R.months.forEach(function (m) { m.animals.forEach(function (a) { if (a.photo && !seen[a.photo]) { seen[a.photo] = 1; pics.push(a); } }); });
    pics = pics.filter(function (_, i) { return i % 3 === 0; }).slice(0, window.innerWidth < 480 ? 5 : 4);   // a spread across the year
    var rot = [-8, 6, -4, 9, -6, 5, -9];
    var blob = function (w, x, y, c, dl) { return '<span class="rrt-b" style="width:' + w + "px;height:" + w + "px;left:" + x + ";top:" + y + "px;background:" + c + ";animation-delay:-" + dl + 's"></span>'; };
    var conf = "", cc = ["#fff36b", "#7cf0ff", "#fff", "#c6f432", "#1b1b1b"];
    for (var i = 0; i < 14; i++) conf += '<span class="rrt-c" style="left:' + ((i * 37) % 98) + "%;top:" + (i % 2 ? 2 + (i * 7) % 8 : 88 + (i * 5) % 8) + "%;background:" + cc[i % 5] + ";transform:rotate(" + (i * 47) + 'deg)"></span>';
    root.innerHTML =
      '<div class="rrt" role="button" tabindex="0" aria-label="Watch Tails of ' + R.year + ": " + R.count + ' animals found homes">' +
        blob(260, "-80px", -110, "#ff86bd", 0) + blob(200, "38%", 70, "#ff2f86", 2) + blob(240, "82%", -120, "#ffb2d6", 4) + conf +
        '<div class="rrt-id"><img class="rrt-logo" src="' + BASE + 'fieldguide-icon-192.png" alt=""><div class="rrt-ttl"><span class="rrt-st">Tails of</span><span class="rrt-yr">' + R.year + "</span></div></div>" +
        '<div class="rrt-num"><span class="rrt-n" data-n="' + R.count + '">0</span><span class="rrt-l">animals found forever homes \ud83d\udc9a</span></div>' +
        '<div class="rrt-pics">' + pics.map(function (a, i) {
          var left = pics.length > 1 ? "calc((100% - var(--pw)) * " + (i / (pics.length - 1)).toFixed(3) + ")" : "0";
          return '<span class="rrt-pol" style="left:' + left + ";transform:translateY(-50%) rotate(" + rot[i] + "deg);z-index:" + (i + 1) + '"><img src="' + esc(a.photo) + '" alt="" loading="lazy"></span>';
        }).join("") + "</div>" +
        '<span class="rrt-go"><i></i>Watch our year</span>' +
      "</div>";
    var card = root.firstChild;
    card.addEventListener("click", function () { open(false); });
    card.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(false); } });
    // count up when the banner scrolls into view
    var n = card.querySelector(".rrt-n"), target = R.count, done = false;
    var run = function () {
      if (done) return; done = true;
      var t0 = performance.now(), dur = 1400;
      (function step(t) { var k = Math.min(1, (t - t0) / dur); n.textContent = Math.round(target * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); })(t0);
    };
    if ("IntersectionObserver" in window) new IntersectionObserver(function (es, o) { if (es[0].isIntersecting) { run(); o.disconnect(); } }, { threshold: .4 }).observe(card);
    else run();
    if (location.hash === "#tails") open(true);
  }).catch(function () { root.style.display = "none"; });
})();
