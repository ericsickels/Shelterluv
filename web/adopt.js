/*
  Animal listing widgets for the Squarespace Adopt page: clickable cards with a detail pop-up.
  Published to GitHub Pages next to the JSON data; Squarespace only loads it. The same script
  runs every widget whose div is on the page:

    <div id="slv-adopt"></div>         adoptable animals (animals.json), with Apply button
    <div id="slv-coming-soon"></div>   intake / assessment animals (coming-soon.json)
    <script src="https://animals.redemptionrescueinc.com/adopt.js" defer></script>

  Optional overrides as attributes on a div:
    data-apply-url="https://.../{id}"   data-data-url="https://.../animals.json"
*/
(function () {
  // ---- Configuration -------------------------------------------------------
  // Link for the "Apply to adopt" button. {id} is replaced with the Shelterluv animal ID.
  var APPLY_URL = "https://new.shelterluv.com/matchme/adopt/RES-A-{id}";
  var DONATE_URL = "https://www.redemptionrescueinc.com/donate";
  // Shelterluv statuses that get a badge on the card and in the pop-up.
  var STATUS_BADGES = {};
  // Statuses shown with a "Pending" ribbon on the card and a note in the pop-up. These animals
  // stay listed and people can still apply.
  var PENDING_STATUSES = ["Hold - Applications Pending", "Hold - Pending Adoption"];
  var PENDING_RIBBON = "Pending";
  var PENDING_NOTICE = "This pet has applications under review or an adoption pending. You\u2019re welcome to apply, " +
    "but they may find their home before we review your application. If that happens, we\u2019d love to help you " +
    "find another great match!";
  // Sponsored adoption fees: every animal of this type shows a "100% OFF" sticker on its card and a $0 fee in
  // its pop-up until the end date (Eastern time), then it all switches off by itself. Shelterluv's price is unchanged.
  var SPONSORED = {
    type: "Cat",
    ends: "2026-11-27T00:00:00-05:00",   // 12:00 a.m. Friday Nov 27: the end of Thanksgiving Day
    sticker: ["100%", "OFF"],
    note: "Sponsored! All cat adoption fees are covered through Thanksgiving."
  };
  // Coming Soon note for animals getting vet care or recovering before adoption. {name} is the animal's name.
  var CARE_NOTICE = "{name} is getting some extra care right now to make sure they\u2019re healthy and ready for " +
    "their new home. They\u2019ll be available for adoption as soon as they\u2019re ready, so check back for updates!";
  // Each widget: the div it fills, its data file and its wording.
  var WIDGETS = [
    {
      id: "slv-adopt", data: "animals.json", apply: true,
      loading: "Loading our adoptable animals&hellip;",
      // Shown in place of the cards when nobody is listed.
      emptyTitle: "No animals are available right now",
      emptyText: "New friends are on the way \u2014 please check back soon!"
    },
    {
      // New arrivals (coming-soon.json) plus animals getting vet care or recovering (unavailable.json).
      id: "slv-coming-soon", data: "coming-soon.json", moreData: ["unavailable.json"], apply: false, badge: "Coming soon",
      loading: "Loading&hellip;",
      emptyTitle: "No new arrivals at the moment",
      emptyText: "Animals appear here while they settle in or get the care they need before becoming available. Check back soon!",
      // Shown in the pop-up in place of the Apply button. {name} is the animal's name.
      notice: "{name} is settling in with us and will be available for adoption soon. Check back for updates!",
      // A different note for particular statuses.
      statusNotices: {
        "Unavailable - Routine Vetting": CARE_NOTICE,
        "Unavailable - Medical Recovery": CARE_NOTICE
      }
    }
  ];
  // Printing while an animal's pop-up is open gives a one-page flyer with a QR code to them.
  var PRINT_ORG = "Redemption Rescue";
  var PRINT_LOGO = "https://images.squarespace-cdn.com/content/v1/5a25b56b51a5845bb4efad79/2b8394b7-51a2-4040-9d5f-2ceebdb5059a/2+color.png?format=300w";
  // --------------------------------------------------------------------------

  // The data files and adopt.css are published next to this script.
  var script = document.currentScript ||
    [].slice.call(document.querySelectorAll("script[src]")).filter(function (s) { return /\/adopt\.js(\?|$)/.test(s.src); })[0];
  var BASE = script ? script.src.replace(/[^\/?#]*([?#].*)?$/, "") : "https://animals.redemptionrescueinc.com/";

  // Short cache window so published changes reach visitors within ~10 minutes.
  var version = Math.floor(Date.now() / 600000);
  if (!document.querySelector("link[data-slv-css]")) {
    var link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = BASE + "adopt.css?v=" + version;
    link.setAttribute("data-slv-css", "");
    document.head.appendChild(link);
  }

  // ---- One-page print flyer (shared by both widgets; only shown when printing) ----
  var qrWaiting = null;
  function withQr(cb) {
    if (window.qrcode) return cb();
    if (!qrWaiting) {
      qrWaiting = [];
      var s = document.createElement("script");
      s.src = BASE + "qrcode.js?v=" + version;
      s.onload = function () { var w = qrWaiting; qrWaiting = null; w.forEach(function (f) { f(); }); };
      document.head.appendChild(s);
    }
    qrWaiting.push(cb);
  }
  function qrSvg(url) {
    var q = window.qrcode(0, "M");
    q.addData(url);
    q.make();
    var n = q.getModuleCount(), d = "";
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) d += "M" + c + "," + r + "h1v1h-1z";
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ' + (n + 4) + " " + (n + 4) + '" shape-rendering="crispEdges">' +
      '<rect x="-2" y="-2" width="' + (n + 4) + '" height="' + (n + 4) + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }
  function printSheet() {
    var el = document.getElementById("slv-print");
    if (!el) {
      el = document.createElement("div");
      el.id = "slv-print";
      el.setAttribute("aria-hidden", "true");
      document.body.appendChild(el);
    }
    return el;
  }
  // Make the flyer's bio fit its space: lay the sheet out off screen at page size, step the bio's type size down
  // (10.5pt to 8.5pt), and only if it still doesn't fit, cut it at a word with "..." and a note to scan the QR.
  var PRINT_BIO_SIZES = [10.5, 10, 9.5, 9, 8.5];
  function fitPrintBio(sheet, name) {
    var about = sheet.querySelector(".slv-p-about");
    if (!about || !about.querySelector("p")) return;
    var saved = sheet.getAttribute("style") || "";
    sheet.setAttribute("style", "display:block !important;position:fixed;left:-20000px;top:0;width:7.3in;visibility:hidden");
    var fits = function () { return about.scrollHeight <= about.clientHeight + 1; };
    try {
      for (var i = 0; i < PRINT_BIO_SIZES.length; i++) {
        about.style.setProperty("--bio", PRINT_BIO_SIZES[i] + "pt");
        if (fits()) return;
      }
      var more = document.createElement("p");
      more.className = "slv-p-more";
      more.textContent = "Scan the QR code to read more about " + name + ".";
      about.appendChild(more);
      var ps = [].slice.call(about.querySelectorAll("p:not(.slv-p-more)")), cut = null;
      while (!fits() && ps.length > 1) { cut = ps.pop(); cut.parentNode.removeChild(cut); }
      var last = cut || ps[ps.length - 1];
      if (cut) about.insertBefore(cut, more);
      var words = last.textContent.split(/\s+/), lo = 0, hi = words.length;
      while (lo < hi) {   // the most words of the last paragraph that still fit
        var mid = Math.ceil((lo + hi) / 2);
        last.textContent = words.slice(0, mid).join(" ") + "\u2026";
        if (fits()) lo = mid; else hi = mid - 1;
      }
      if (lo) last.textContent = words.slice(0, lo).join(" ").replace(/[\s,;:.\u2014-]+$/, "") + "\u2026";
      else { last.parentNode.removeChild(last); var prev = about.querySelectorAll("p:not(.slv-p-more)"); if (prev.length) prev[prev.length - 1].textContent += "\u2026"; }
    } finally {
      if (saved) sheet.setAttribute("style", saved); else sheet.removeAttribute("style");
    }
  }
  function clearPrint() {
    document.documentElement.classList.remove("slv-printing");
    var el = document.getElementById("slv-print");
    if (el) el.innerHTML = "";
  }

  // ---- Links to an animal that's no longer listed (#animal-<id>, e.g. from an old Facebook post) ----
  // Each widget on the page reports whether it found the animal. If none did, check the recently adopted list:
  // adopted -> a celebration pop-up; otherwise a friendly "couldn't find that animal" pop-up.
  var hashLink = { id: (location.hash.match(/^#animal-(.+)$/) || [])[1], expected: 0, reported: 0, found: false, failed: false };
  function reportHash(found) {
    if (found === true) hashLink.found = true; else if (found === null) hashLink.failed = true;
    if (++hashLink.reported === hashLink.expected && hashLink.id && !hashLink.found && !hashLink.failed) showGone(decodeURIComponent(hashLink.id));
  }
  function goneEsc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function goneAge(m) {
    if (m == null || m === "") return "";
    var y = Math.floor(m / 12), r = m % 12;
    return y ? y + (y === 1 ? " year" : " years") + (r ? ", " + r + " mo" : "") : r + (r === 1 ? " month" : " months");
  }
  function showGone(id) {
    fetch(BASE + "adopted.json?v=" + version).then(function (r) { return r.ok ? r.json() : { animals: [] }; })
      .catch(function () { return { animals: [] }; })
      .then(function (d) { goneDialog((d.animals || []).filter(function (a) { return String(a.id) === String(id); })[0]); });
  }
  function goneDialog(a) {
    var dlg = document.createElement("dialog");
    dlg.className = "slv-modal slv-gone";
    var cta = '<button type="button" class="slv-gone-cta">Meet our adoptable animals</button>';
    if (a) {
      var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a.adoptedDate || "");
      var when = dm ? new Date(+dm[1], dm[2] - 1, +dm[3]).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";
      dlg.setAttribute("aria-label", a.name + " was adopted");
      dlg.innerHTML = '<button type="button" class="slv-close" aria-label="Close">&times;</button>' +
        '<div class="slv-gone-photo">' + (a.photo ? '<img src="' + goneEsc(a.photo) + '" alt="Photo of ' + goneEsc(a.name) + '">' : "") +
          '<span class="slv-gone-ribbon">Adopted!</span></div>' +
        '<div class="slv-gone-body">' +
          '<p class="slv-gone-kicker">&#127881; Happy tail!</p>' +
          "<h2>" + goneEsc(a.name) + " found a home!</h2>" +
          '<p class="slv-sub">' + goneEsc([goneAge(a.ageMonths), a.breed].filter(Boolean).join(" \u00b7 ")) + "</p>" +
          (when ? '<p class="slv-gone-date">Adopted ' + goneEsc(when) + "</p>" : "") +
          "<p>Thank you for helping " + goneEsc(a.name) + " find a family. Lots of other friends are still waiting for theirs!</p>" + cta +
        '</div><div class="slv-confetti" aria-hidden="true"></div>';
    } else {
      dlg.setAttribute("aria-label", "Animal not found");
      dlg.innerHTML = '<button type="button" class="slv-close" aria-label="Close">&times;</button>' +
        '<div class="slv-gone-body slv-gone-missing">' +
          '<div class="slv-gone-paw" aria-hidden="true">&#128062;</div>' +
          "<h2>We couldn\u2019t find that animal</h2>" +
          "<p>They may have found their home already, or this link is out of date. Plenty of friends are still looking for theirs!</p>" + cta +
        "</div>";
    }
    document.body.appendChild(dlg);
    var done = function () {
      document.documentElement.classList.remove("slv-lock");
      if (/^#animal-/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search);
      if (dlg.parentNode) dlg.parentNode.removeChild(dlg);
    };
    dlg.addEventListener("close", done);
    dlg.addEventListener("click", function (e) {
      if (e.target === dlg || e.target.closest(".slv-close")) dlg.close();
      if (e.target.closest(".slv-gone-cta")) {
        dlg.close();
        var list = document.getElementById("slv-adopt");
        if (list) list.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    dlg.showModal();
    document.documentElement.classList.add("slv-lock");
    var box = dlg.querySelector(".slv-confetti");
    if (box && !(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      var colors = ["#e4572e", "#f3a712", "#2e7d4f", "#4f7cac", "#d16ba5", "#ffd23f"], html = "";
      for (var i = 0; i < 110; i++) {
        html += '<i style="left:' + (Math.random() * 100).toFixed(1) + "%;background:" + colors[i % colors.length] +
          ";animation-delay:" + (Math.random() * 1.6).toFixed(2) + "s;animation-duration:" + (2.4 + Math.random() * 1.8).toFixed(2) +
          "s;width:" + (6 + Math.random() * 6).toFixed(0) + "px;--sway:" + (Math.random() * 80 - 40).toFixed(0) + 'px"></i>';
      }
      box.innerHTML = html;
      setTimeout(function () { box.innerHTML = ""; }, 6000);
    }
  }

  WIDGETS.forEach(function (w) {
    var root = document.getElementById(w.id);
    if (root && !root.getAttribute("data-slv-ready")) { hashLink.expected++; init(root, w); }
  });

  function init(root, w) {
    root.setAttribute("data-slv-ready", "1");
    root.classList.add("slv");
    var applyUrl = root.getAttribute("data-apply-url") || APPLY_URL;
    var DATA_URL = root.getAttribute("data-data-url") || BASE + w.data;
    var titleId = w.id + "-title";

    root.innerHTML =
      '<div class="slv-filters" role="group" aria-label="Filter animals"></div>' +
      '<div class="slv-grid" aria-live="polite"><p class="slv-msg">' + w.loading + "</p></div>" +
      '<dialog class="slv-modal" aria-labelledby="' + titleId + '"></dialog>';
    var grid = root.querySelector(".slv-grid");
    var filters = root.querySelector(".slv-filters");
    var modal = root.querySelector(".slv-modal");
    var animals = [];
    var currentType = "All";
    var current = null, photoIndex = 0;

    function esc(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function age(months) {
      if (months == null || months === "") return "";
      var y = Math.floor(months / 12), m = months % 12;
      if (y === 0) return m + (m === 1 ? " month" : " months");
      return y + (y === 1 ? " year" : " years") + (m ? ", " + m + " mo" : "");
    }

    function summary(a) {
      return [a.sex, age(a.ageMonths), a.breed].filter(Boolean).join(" \u00b7 ");
    }

    // Card text: sex and age on one line, breed on its own line, so nothing wraps mid-phrase.
    function cardText(a) {
      return "<h3>" + esc(a.name) + "</h3>" +
        '<p class="slv-meta">' + esc([a.sex, age(a.ageMonths)].filter(Boolean).join(" \u00b7 ")) + "</p>" +
        (a.breed ? '<p class="slv-breed" title="' + esc(a.breed) + '">' + esc(a.breed) + "</p>" : "");
    }

    // Opened on a filter (?show=...): skip the page intro and bring the listings up, with the heading just above
    // the widget (e.g. "Adoptable animals") at the top, below any fixed site header. Done again once the page's
    // images have loaded (they can push things down), unless the visitor has started scrolling.
    function scrollToList() {
      var heading = null, all = document.querySelectorAll("h1, h2, h3");
      for (var i = 0; i < all.length; i++) {
        var h = all[i];
        if (root.contains(h)) break;
        if (h.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING) heading = h;
      }
      var go = function () {
        var target = root.getBoundingClientRect().top;
        if (heading) { var ht = heading.getBoundingClientRect().top; if (target - ht < 400) target = ht; }
        var header = 0;
        [].forEach.call(document.querySelectorAll("header, .header, #header"), function (el) {
          var cs = getComputedStyle(el);
          if (cs.position === "fixed" || cs.position === "sticky") header = Math.max(header, el.getBoundingClientRect().bottom);
        });
        window.scrollTo(0, Math.max(0, window.pageYOffset + target - header - 16));
      };
      var moved = false, mark = function () { moved = true; };
      ["wheel", "touchmove", "keydown"].forEach(function (ev) { window.addEventListener(ev, mark, { once: true, passive: true }); });
      go();
      var again = function () { if (!moved) go(); };
      if (document.readyState === "complete") setTimeout(again, 300); else window.addEventListener("load", function () { setTimeout(again, 100); });
    }

    // Google Analytics: "apply_click" when someone taps Apply to adopt. Uses the site's gtag (Squarespace's built-in
    // GA4) if it's there, else Google Tag Manager's dataLayer. The Apply page opens in a new tab, so this page stays
    // open while the event is sent.
    // Also "animal_view" whenever an animal's pop-up opens (tapped or from a shared link), so views don't depend on
    // Google Analytics recording the #animal-... part of the address.
    function ga(name, params) {
      try {
        if (typeof window.gtag === "function") window.gtag("event", name, params);
        else if (window.dataLayer && window.dataLayer.push) window.dataLayer.push(Object.assign({ event: name }, params));
      } catch (x) {}
    }
    function sendEvent(name, a, extra) {
      ga(name, Object.assign({
        animal_id: String(a.id), animal_name: a.name, animal_type: a.type || "", animal_status: a.status || "",
        adoption_fee: sponsored(a) ? 0 : Number(a.adoptionFee) || 0, fee_sponsored: sponsored(a) ? "yes" : "no",
        listing: w.apply ? "available" : "coming_soon"
      }, extra || {}));
    }
    // "animal_engagement": one summary per pop-up, sent when it closes (or the page is left while it's open):
    // how many different photos were looked at, whether the bio was read to the end, and seconds open.
    var visit = null;
    function startVisit(a) { endVisit(); visit = { a: a, t: Date.now(), photos: { 0: true }, bio: false }; setTimeout(checkBio, 400); }
    function checkBio() {
      if (!visit || visit.bio) return;
      var d = modal.querySelector(".slv-desc"), cta = modal.querySelector(".slv-cta");
      if (!d) { visit.bio = null; return; }   // no bio to read
      var limit = (cta ? cta.getBoundingClientRect().top : window.innerHeight) + 8;
      if (d.getBoundingClientRect().bottom <= limit) visit.bio = true;
    }
    function endVisit(beacon) {
      if (!visit) return;
      var v = visit; visit = null;
      var extra = {
        photos_viewed: Object.keys(v.photos).length, photos_total: (v.a.photos || []).length,
        read_bio: v.bio === null ? "no_bio" : v.bio ? "yes" : "no", seconds_open: Math.round((Date.now() - v.t) / 1000)
      };
      if (beacon) extra.transport_type = "beacon";
      sendEvent("animal_engagement", v.a, extra);
    }
    function trackApply(a) { sendEvent("apply_click", a); }

    function sponsored(a) {
      return !!(w.apply && SPONSORED && a.type === SPONSORED.type && Date.now() < Date.parse(SPONSORED.ends));
    }

    function isPending(a) {
      return PENDING_STATUSES.indexOf(a.status) >= 0;
    }

    function noticeFor(a) {
      return ((w.statusNotices && w.statusNotices[a.status]) || w.notice || "").replace(/\{name\}/g, a.name);
    }

    function badge(a) {
      var label = w.badge || STATUS_BADGES[a.status];
      return label ? '<span class="slv-badge">' + esc(label) + "</span>" : "";
    }

    // Friendly panel shown in place of the cards when a section has nothing to list.
    function emptyState(title, text, extra) {
      return '<div class="slv-empty"><div class="slv-empty-icon" aria-hidden="true"></div>' +
        '<p class="slv-empty-title">' + title + '</p><p class="slv-empty-text">' + text + "</p>" + (extra || "") + "</div>";
    }

    // Shown instead of a photo when an animal has none yet, or a photo fails to load.
    function placeholder(type, cls) {
      var kind = type === "Cat" ? "cat" : type === "Dog" ? "dog" : "paw";
      return '<div class="slv-ph slv-ph-' + kind + (cls ? " " + cls : "") + '" role="img" aria-label="Photo coming soon">' +
        "<span>Photo coming soon</span></div>";
    }

    function renderFilters() {
      var types = ["All"];
      animals.forEach(function (a) { if (a.type && types.indexOf(a.type) < 0) types.push(a.type); });
      if (types.length <= 2) { filters.innerHTML = ""; return; }
      filters.innerHTML = types.map(function (t) {
        var label = t === "All" ? "All" : t + "s";
        return '<button type="button" data-type="' + esc(t) + '" aria-pressed="' + (t === currentType) + '">' + esc(label) + "</button>";
      }).join("");
    }

    function renderGrid() {
      var list = animals.filter(function (a) { return currentType === "All" || a.type === currentType; });
      if (!list.length) {
        // Point to the Coming Soon section when it's on the same page, unless that's empty too.
        // (The sections load in parallel, so an empty Coming Soon also removes this link.)
        var soon = w.id !== "slv-coming-soon" && document.getElementById("slv-coming-soon") &&
          !document.querySelector("#slv-coming-soon .slv-empty");
        grid.innerHTML = emptyState(esc(w.emptyTitle), esc(w.emptyText),
          soon ? '<button type="button" class="slv-empty-link" data-goto="slv-coming-soon">See who\u2019s coming soon</button>' : "");
        if (w.id === "slv-coming-soon") {
          document.querySelectorAll('[data-goto="slv-coming-soon"]').forEach(function (l) { l.remove(); });
        }
        return;
      }
      grid.innerHTML = list.map(function (a) {
        return '<button type="button" class="slv-card' + (isPending(a) ? " slv-card-pending" : "") + '" data-id="' + esc(a.id) +
          '" data-type="' + esc(a.type) + '">' + badge(a) +
          (isPending(a) ? '<span class="slv-ribbon slv-ribbon-pending">' + esc(PENDING_RIBBON) + "</span>" : "") +
          (sponsored(a) ? '<span class="slv-sticker">' + esc(SPONSORED.sticker[0]) + "<b>" + esc(SPONSORED.sticker[1]) + "</b></span>" : "") +
          (a.photos[0] ? '<img loading="lazy" src="' + esc(a.photos[0]) + '" alt="Photo of ' + esc(a.name) + '">' : placeholder(a.type)) +
          '<div class="slv-card-body">' + cardText(a) + "</div></button>";
      }).join("");
    }

    function facts(a) {
      var fixed = a.altered === "Yes" ? "Yes" : a.altered === "No" ? "Not yet" : "";
      return [
        ["Age", age(a.ageMonths)],
        ["Sex", a.sex],
        ["Breed", a.breed],
        ["Color", [a.color, a.pattern].filter(Boolean).join(", ")],
        ["Size", a.size],
        ["Weight", a.weightLbs ? a.weightLbs + " lbs" : ""],
        [a.sex === "Female" ? "Spayed" : a.sex === "Male" ? "Neutered" : "Spayed / neutered", fixed]
      ].filter(function (f) { return f[1]; });
    }

    function track() {
      return modal.querySelector(".slv-track");
    }

    // Scroll the photo strip to photo i; the scroll listener updates the counter and thumbnails.
    function showPhoto(i, instant) {
      var t = track();
      if (!t || !current.photos.length) return;
      i = Math.max(0, Math.min(current.photos.length - 1, i));
      t.scrollTo({ left: i * t.clientWidth, behavior: instant ? "auto" : "smooth" });
      if (instant) markPhoto(i);
    }

    function markPhoto(i) {
      photoIndex = i;
      if (visit) visit.photos[i] = true;
      var n = current.photos.length;
      var count = modal.querySelector(".slv-count");
      if (count) count.textContent = (i + 1) + " / " + n;
      var prev = modal.querySelector(".slv-prev"), next = modal.querySelector(".slv-next");
      if (prev) prev.hidden = i === 0;
      if (next) next.hidden = i === n - 1;
      modal.querySelectorAll(".slv-thumbs button").forEach(function (b, k) {
        b.setAttribute("aria-current", String(k === i));
      });
    }

    function openAnimal(id) {
      var a = animals.filter(function (x) { return String(x.id) === String(id); })[0];
      if (!a) return false;
      current = a;
      var many = a.photos.length > 1;
      var paragraphs = (a.description || "").split(/\n\s*\n/).filter(Boolean)
        .map(function (p) { return "<p>" + esc(p).replace(/\n/g, "<br>") + "</p>"; }).join("");
      var factRows = facts(a).map(function (f) {
        return "<div><dt>" + esc(f[0]) + "</dt><dd>" + esc(f[1]) + "</dd></div>";
      }).join("");
      var tags = (a.attributes || []).length
        ? '<div class="slv-tags">' + a.attributes.map(function (t) { return "<span>" + esc(t) + "</span>"; }).join("") + "</div>" : "";
      var cta = w.apply
        ? (sponsored(a) ? '<div class="slv-fee">Adoption fee<strong>' + (a.adoptionFee ? "<s>$" + esc(a.adoptionFee) + "</s> " : "") + '<span class="slv-free">$0</span></strong></div>'
          : a.adoptionFee ? '<div class="slv-fee">Adoption fee<strong>$' + esc(a.adoptionFee) + "</strong></div>" : "<div></div>") +
          '<a class="slv-apply" target="_blank" rel="noopener" href="' + esc(applyUrl.replace("{id}", encodeURIComponent(a.id))) + '">Apply to adopt ' + esc(a.name) + "</a>"
        : '<p class="slv-notice">' + esc(noticeFor(a)) + "</p>";

      modal.innerHTML =
        '<button type="button" class="slv-close" aria-label="Close">&times;</button>' +
        // Phones in portrait: a slim bar with the name that appears once the photo has scrolled away.
        '<div class="slv-minibar" aria-hidden="true">' + esc(a.name) + "</div>" +
        '<div class="slv-gallery">' +
          '<div class="slv-stage"><div class="slv-track">' + (a.photos.length ? "" : '<div class="slv-slide">' + placeholder(a.type, "slv-ph-large") + "</div>") +
            a.photos.map(function (src, i) {
              return '<div class="slv-slide"><div class="slv-slide-bg" style="background-image:url(&quot;' + esc(src) + '&quot;)"></div>' +
                '<img ' + (i > 1 ? 'loading="lazy" ' : "") + 'src="' + esc(src) + '" alt="Photo ' + (i + 1) + " of " + esc(a.name) + '"></div>';
            }).join("") + "</div>" +
            (many ? '<button type="button" class="slv-nav slv-prev" aria-label="Previous photo">&#8249;</button>' +
                    '<button type="button" class="slv-nav slv-next" aria-label="Next photo">&#8250;</button>' +
                    '<span class="slv-count"></span>' : "") +
          "</div>" +
          (many ? '<div class="slv-thumbs">' + a.photos.map(function (src, i) {
            return '<button type="button" data-index="' + i + '" aria-label="Photo ' + (i + 1) + '"><img loading="lazy" src="' + esc(src) + '" alt=""></button>';
          }).join("") + "</div>" : "") +
        "</div>" +
        '<div class="slv-details">' +
          '<div class="slv-scroll">' +
            badge(a) +
            '<h2 id="' + titleId + '">' + esc(a.name) + "</h2>" +
            '<p class="slv-sub">' + esc(summary(a)) + "</p>" +
            (sponsored(a) ? '<div class="slv-sponsor-note" role="note">&#127881; ' + esc(SPONSORED.note) + "</div>" : "") +
            (isPending(a) ? '<div class="slv-pending-note" role="note"><strong>' + esc(PENDING_RIBBON) + "</strong>" +
              "<p>" + esc(PENDING_NOTICE) + "</p></div>" : "") +
            // The story first; the quick facts after it.
            (paragraphs ? '<h3 class="slv-section-title">About ' + esc(a.name) + '</h3><div class="slv-desc">' + paragraphs + "</div>" : "") +
            (factRows || tags ? '<h3 class="slv-section-title">At a glance</h3>' + (factRows ? '<dl class="slv-facts">' + factRows + "</dl>" : "") + tags : "") +
          "</div>" +
          '<div class="slv-cta">' + cta + "</div>" +
        "</div>";

      renderPrint(a, paragraphs);
      sendEvent("animal_view", a);
      startVisit(a);
      if (!modal.open) { modal.showModal(); document.documentElement.classList.add("slv-lock"); }
      if (a.photos.length) {
        showPhoto(0, true);
        track().addEventListener("scroll", function () {
          var t = track(), i = Math.round(t.scrollLeft / t.clientWidth);
          if (i !== photoIndex) markPhoto(i);
        }, { passive: true });
      }
      modal.querySelector(".slv-scroll").scrollTop = 0;
      modal.scrollTop = 0;   // phones in portrait scroll the whole pop-up
      if (!modal.slvBio) {
        modal.slvBio = true;
        modal.addEventListener("scroll", checkBio, { passive: true, capture: true });   // catches the inner .slv-scroll too
        window.addEventListener("pagehide", function () { endVisit(true); });
      }
      if (!modal.slvMini) {
        modal.slvMini = true;
        modal.addEventListener("scroll", function () {
          var g = modal.querySelector(".slv-gallery"), bar = modal.querySelector(".slv-minibar");
          if (g && bar) bar.classList.toggle("show", modal.scrollTop > g.offsetHeight - 64);
        }, { passive: true });
      }
      modal.querySelector(".slv-close").focus();
      if (location.hash !== "#animal-" + a.id) history.replaceState(null, "", "#animal-" + a.id);
    }

    function renderPrint(a, paragraphs) {
      var url = location.origin + location.pathname + "#animal-" + encodeURIComponent(a.id);
      var site = (location.host + location.pathname).replace(/^www\./, "").replace(/\/$/, "");
      var photo = a.photos[0];
      var factList = facts(a);
      if (sponsored(a)) factList.push(["Adoption fee", "$0 (sponsored)"]);
      else if (w.apply && a.adoptionFee) factList.push(["Adoption fee", "$" + a.adoptionFee]);
      var tag = w.badge || (isPending(a) ? (a.status === "Hold - Pending Adoption" ? "Adoption pending" : "Applications pending") : STATUS_BADGES[a.status]);
      var sheet = printSheet();
      sheet.innerHTML =
        '<div class="slv-p">' +
          '<header class="slv-p-head">' + (PRINT_LOGO ? '<img src="' + esc(PRINT_LOGO) + '" alt="">' : "") +
            '<span class="slv-p-org">' + esc(PRINT_ORG) + "</span>" +
            '<span class="slv-p-site">' + esc(site) + "</span></header>" +
          '<div class="slv-p-title"><h1>' + esc(a.name) + "</h1>" + (tag ? '<span class="slv-p-tag">' + esc(tag) + "</span>" : "") + "</div>" +
          '<p class="slv-p-sub">' + esc(summary(a)) + "</p>" +
          // The main photo, square, with the quick facts in large type beside it; the rest of the page is the bio.
          '<div class="slv-p-hero"><div class="slv-p-photo">' + (photo ? '<img src="' + esc(photo) + '" alt="">' : placeholder(a.type, "slv-ph-large")) + "</div>" +
            (factList.length ? '<dl class="slv-p-facts">' + factList.map(function (f) {
              return "<div><dt>" + esc(f[0]) + "</dt><dd>" + esc(f[1]) + "</dd></div>";
            }).join("") + "</dl>" : "") + "</div>" +
          '<div class="slv-p-body">' +
            '<div class="slv-p-about">' + (paragraphs ? "<h2>About " + esc(a.name) + "</h2>" : "") + paragraphs + "</div>" +
            '<div class="slv-p-side">' +
              ((a.attributes || []).length ? '<div class="slv-p-tags">' + a.attributes.map(function (t) { return "<span>" + esc(t) + "</span>"; }).join("") + "</div>" : "") +
              '<div class="slv-p-qr"><div class="slv-p-code"></div><strong>' +
                esc(w.apply ? "Scan to meet " + a.name + " & apply" : "Scan to follow " + a.name) + "</strong>" +
                "<span>" + esc(site + "#animal-" + a.id) + "</span></div>" +
            "</div>" +
          "</div>" +
          '<footer class="slv-p-foot"><span>' + esc(w.apply ? "Apply online at " + site : noticeFor(a)) + "</span>" +
            "<span>Details as of " + esc(new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })) + "</span></footer>" +
        "</div>";
      fitPrintBio(sheet, a.name);
      document.documentElement.classList.add("slv-printing");
      withQr(function () {
        var box = sheet.querySelector(".slv-p-code");
        if (box && current === a) box.innerHTML = qrSvg(url);
      });
    }

    function closeModal() {
      if (modal.open) modal.close();
    }

    filters.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-type]");
      if (!b) return;
      currentType = b.getAttribute("data-type");
      renderFilters();
      renderGrid();
      ga("filter_click", { filter: currentType === "All" ? "all" : currentType.toLowerCase() + "s", listing: w.apply ? "available" : "coming_soon" });
      // Keep the choice in the address (?show=dogs / ?show=cats), so the page can be linked to on a filter.
      try {
        var q = new URLSearchParams(location.search);
        if (currentType === "All") q.delete("show"); else q.set("show", currentType.toLowerCase() + "s");
        var qs = q.toString();
        history.replaceState(history.state, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
      } catch (x) {}
    });

    grid.addEventListener("click", function (e) {
      var go = e.target.closest("[data-goto]");
      if (go) {
        var target = document.getElementById(go.getAttribute("data-goto"));
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      var card = e.target.closest(".slv-card");
      if (card) openAnimal(card.getAttribute("data-id"));
    });

    // Residency check before the application: we only adopt within Indiana (100 miles of Indianapolis).
    function openGate() {
      var a = current; if (!a) return;
      var href = applyUrl.replace("{id}", encodeURIComponent(a.id));
      var g = document.createElement("div");
      g.className = "slv-gate"; g.setAttribute("role", "alertdialog"); g.setAttribute("aria-modal", "true"); g.setAttribute("aria-labelledby", "slv-gate-q");
      g.innerHTML = '<div class="slv-gate-card">' +
        '<div class="slv-gate-ask"><p class="slv-gate-kicker">Before you apply</p><h3 id="slv-gate-q">Do you currently live in the state of Indiana?</h3>' +
          '<div class="slv-gate-btns"><a class="slv-gate-yes" target="_blank" rel="noopener" href="' + esc(href) + '">Yes</a><button type="button" class="slv-gate-no">No</button></div></div>' +
        '<div class="slv-gate-sorry" hidden><h3>We\u2019re so sorry!</h3><p>We can only adopt to current residents of Indiana who live within 100 miles of Indianapolis.</p>' +
          '<div class="slv-gate-help"><strong>You can still help ' + esc(a.name) + "! \ud83d\udc9b</strong>" +
          "<p>A small donation helps cover " + esc(a.name) + "\u2019s food, vet care and a safe foster home until " + (/^f/i.test(a.sex || "") ? "she finds her" : /^m/i.test(a.sex || "") ? "he finds his" : "they find their") + " family.</p></div>" +
          '<a class="slv-gate-donate" target="_blank" rel="noopener" href="' + esc(DONATE_URL) + '">Donate to help ' + esc(a.name) + "</a>" +
          '<button type="button" class="slv-gate-back">Back to ' + esc(a.name) + "</button></div></div>";
      modal.appendChild(g);
      requestAnimationFrame(function () { g.classList.add("slv-on"); });
      var yes = g.querySelector(".slv-gate-yes"); yes.focus();
    }
    function closeGate() {
      var g = modal.querySelector(".slv-gate"); if (!g) return false;
      g.remove(); var b = modal.querySelector(".slv-apply"); if (b) b.focus();
      return true;
    }
    modal.addEventListener("cancel", function (e) { if (closeGate()) e.preventDefault(); });   // Esc closes the question first
    modal.addEventListener("close", function () { closeGate(); });

    modal.addEventListener("click", function (e) {
      if (e.target.closest(".slv-apply") && current) { e.preventDefault(); openGate(); return; }
      if (e.target.closest(".slv-gate-yes") && current) { sendEvent("residency_answer", current, { answer: "yes" }); trackApply(current); setTimeout(closeGate, 50); return; }
      if (e.target.closest(".slv-gate-no") && current) {
        sendEvent("residency_answer", current, { answer: "no" });
        var g = modal.querySelector(".slv-gate");
        g.querySelector(".slv-gate-ask").hidden = true; g.querySelector(".slv-gate-sorry").hidden = false; g.querySelector(".slv-gate-donate").focus();
        return;
      }
      if (e.target.closest(".slv-gate-donate") && current) { sendEvent("donate_click", current, { source: "residency_no" }); return; }
      if (e.target.closest(".slv-gate-back") || e.target.classList.contains("slv-gate")) { closeGate(); return; }
      if (e.target.closest(".slv-gate")) return;
      if (e.target === modal || e.target.closest(".slv-close")) return closeModal();
      if (e.target.closest(".slv-prev")) return showPhoto(photoIndex - 1);
      if (e.target.closest(".slv-next")) return showPhoto(photoIndex + 1);
      var t = e.target.closest("button[data-index]");
      if (t) showPhoto(Number(t.getAttribute("data-index")));
    });

    modal.addEventListener("keydown", function (e) {
      if (!current || current.photos.length < 2) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      showPhoto(photoIndex + (e.key === "ArrowRight" ? 1 : -1));
    });

    // Keep the current photo in place if the window is resized or the phone is rotated.
    window.addEventListener("resize", function () {
      if (current && modal.open) showPhoto(photoIndex, true);
    });

    modal.addEventListener("close", function () {
      endVisit();
      document.documentElement.classList.remove("slv-lock");
      clearPrint();
      current = null;
      if (location.hash.indexOf("#animal-") === 0) history.replaceState(null, "", location.pathname + location.search);
    });

    // Swap in the placeholder if a photo fails to load (e.g. it was removed in Shelterluv).
    root.addEventListener("error", function (e) {
      var img = e.target;
      if (!img || img.tagName !== "IMG") return;
      var card = img.parentNode && img.parentNode.classList.contains("slv-card") ? img.parentNode : null;
      var slide = img.closest(".slv-slide");
      var thumb = img.closest(".slv-thumbs button");
      if (card) img.outerHTML = placeholder(card.getAttribute("data-type"));
      else if (slide && current) slide.innerHTML = placeholder(current.type, "slv-ph-large");
      else if (thumb) thumb.style.visibility = "hidden";
    }, true);

    function getData(url) {
      return fetch(url + (url.indexOf("?") < 0 ? "?" : "&") + "v=" + version)
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    }
    // Extra lists are optional: if one can't load, the section still shows the rest.
    var extra = root.getAttribute("data-data-url") ? [] : (w.moreData || []);
    Promise.all([getData(DATA_URL)].concat(extra.map(function (f) {
      return getData(BASE + f).catch(function () { return { animals: [] }; });
    })))
      .then(function (lists) {
        var all = [];
        lists.forEach(function (d) { all = all.concat(d.animals || []); });
        // A fresh random order on every page load, so nobody is always at the top (and cats aren't always first).
        for (var i = all.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = all[i]; all[i] = all[j]; all[j] = t; }
        animals = all.map(function (a) { a.photos = a.photos || []; return a; });
        // Open on a filter from the address: ?show=dogs or ?show=cats (also #dogs / #cats).
        var want = (new URLSearchParams(location.search).get("show") || (location.hash.match(/^#(dogs|cats)$/i) || [])[1] || "").toLowerCase().replace(/s$/, "");
        if (want) animals.some(function (a) { if ((a.type || "").toLowerCase() === want) { currentType = a.type; return true; } });
        renderFilters();
        renderGrid();
        if (want && w.apply) scrollToList();
        var m = location.hash.match(/^#animal-(.+)$/);
        reportHash(m ? openAnimal(decodeURIComponent(m[1])) !== false : false);
      })
      .catch(function () {
        grid.innerHTML = emptyState("We couldn\u2019t load our animals", "Please refresh the page or try again in a few minutes.");
        reportHash(null);
      });
  }
})();
