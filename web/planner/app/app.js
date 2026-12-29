/* RR Social Planner: plan, build and track Facebook + Instagram posts for our animals. */
(function () {
  "use strict";
  var BASE = "/planner";
  var S = { me: null, animals: [], byId: {}, posts: [], events: null, uploads: {}, ui: { postFilter: "upcoming", postSort: "when", postChannel: "all", postSearch: "", animalGroup: "available", animalSort: "needs", animalSearch: "" } };
  var view = document.getElementById("view");

  // ---------- helpers ----------
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return [].slice.call((root || document).querySelectorAll(sel)); }
  function toast(msg) { var t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 2200); }
  function api(method, path, body, isForm) {
    var opt = { method: method, headers: {} };
    if (body && !isForm) { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
    if (isForm) opt.body = body;
    return fetch(BASE + "/api" + path, opt).then(function (r) {
      if (r.status === 401) { location.href = BASE + "/auth/login?next=" + encodeURIComponent(location.pathname); throw new Error("Signed out"); }
      return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || "Something went wrong"); return d; });
    });
  }
  function fail(e) { toast(e && e.message ? e.message : "Something went wrong"); }
  function dayMs(iso) { var d = new Date(iso); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function today0() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function daysSince(iso) { return iso ? Math.max(0, Math.round((today0() - dayMs(iso)) / 86400000)) : null; }
  function fmtWhen(iso) {
    if (!iso) return "No date";
    var d = new Date(iso), dd = Math.round((dayMs(iso) - today0()) / 86400000);
    var day = dd === 0 ? "Today" : dd === 1 ? "Tomorrow" : dd === -1 ? "Yesterday" : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
    return day + " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  function fmtDay(iso) { return new Date(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }); }
  function toLocalInput(iso) { if (!iso) return ""; var d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }
  function fromLocalInput(v) { return v ? new Date(v).toISOString() : null; }
  function age(m) { if (m == null) return ""; var y = Math.floor(m / 12), r = m % 12; return y ? y + (y === 1 ? " yr" : " yrs") + (r ? " " + r + " mo" : "") : r + " mo"; }
  function photoSrc(p) { return p.src === "upload" ? BASE + "/api/uploads/" + encodeURIComponent(p.id) + "/file" : p.url; }
  function photoDownloadSrc(p) { return p.src === "upload" ? photoSrc(p) : BASE + "/api/img?u=" + encodeURIComponent(p.url); }
  function sinceBadge(a) {
    var d = daysSince(a.lastPosted);
    if (d == null) return '<span class="since never">Never posted</span>';
    return '<span class="since ' + (d > 21 ? "old" : d > 10 ? "mid" : "recent") + '">Posted ' + (d === 0 ? "today" : d === 1 ? "yesterday" : d + " days ago") + "</span>";
  }
  var STATUS_LABEL = { draft: "Draft", scheduled: "Scheduled", posted: "Posted", partly_posted: "Partly posted", skipped: "Skipped" };
  function isOverdue(p) { return (p.status === "scheduled" || p.status === "partly_posted") && [p.fb, p.ig].some(function (c) { return c.on && c.status === "scheduled" && c.at && new Date(c.at) < new Date(); }); }
  function statusPill(p) { return isOverdue(p) ? '<span class="pill overdue">Overdue</span>' : '<span class="pill ' + p.status + '">' + STATUS_LABEL[p.status] + "</span>"; }
  function chBadges(p) {
    return ["fb", "ig"].filter(function (c) { return p[c].on; }).map(function (c) {
      return '<span class="ch ' + c + (p[c].status === "posted" ? " done" : "") + '" title="' + (c === "fb" ? "Facebook" : "Instagram") + ": " + STATUS_LABEL[p[c].status] + '">' + (c === "fb" ? "FB" : "IG") + "</span>";
    }).join(" ") || '<span class="ch off">No channel</span>';
  }
  function subjectLabel(p) {
    if (p.subjectType === "animals" && p.animals.length) return p.animals.map(function (a) { return a.name; }).join(" & ");
    if (p.subjectType === "event") return p.eventTitle || "Event";
    return p.title || "General post";
  }
  function postTitle(p) { return p.title && p.subjectType !== "none" ? p.title + " · " + subjectLabel(p) : subjectLabel(p); }
  function thumbs(p) {
    if (!p.photos.length) return '<div class="thumbs"><div class="noimg">' + (p.video ? "🎬" : "📝") + "</div></div>";
    return '<div class="thumbs">' + p.photos.slice(0, 3).map(function (ph) { return '<img loading="lazy" src="' + esc(photoSrc(ph)) + '" alt="">'; }).join("") + "</div>";
  }
  function firstPhoto(a) { return (a.photos && a.photos[0]) || null; }
  function aImg(a, cls) { var u = firstPhoto(a); return u ? '<img loading="lazy" ' + (cls ? 'class="' + cls + '" ' : "") + 'src="' + esc(u) + '" alt="">' : '<div class="noimg">' + (a.type === "Cat" ? "🐱" : "🐶") + "</div>"; }
  var GROUP_LABEL = { available: "Available", coming_soon: "Coming soon", adopted: "Adopted", gone: "No longer listed" };

  // ---------- data ----------
  function loadAll() {
    return Promise.all([api("GET", "/me"), api("GET", "/animals"), api("GET", "/posts")]).then(function (r) {
      S.me = r[0];
      S.animals = r[1].animals; S.byId = {}; S.animals.forEach(function (a) { S.byId[a.id] = a; });
      S.posts = r[2].posts;
    });
  }
  function refreshAnimals() { return api("GET", "/animals").then(function (d) { S.animals = d.animals; S.byId = {}; d.animals.forEach(function (a) { S.byId[a.id] = a; }); }); }
  function loadEvents() { return S.events ? Promise.resolve(S.events) : api("GET", "/events").then(function (d) { return (S.events = d.events); }); }
  function loadUploads(animalId) {
    var k = animalId || "_none";
    if (S.uploads[k]) return Promise.resolve(S.uploads[k]);
    if (!S.me.uploads) return Promise.resolve([]);
    return api("GET", "/uploads" + (animalId ? "?animal=" + encodeURIComponent(animalId) : "")).then(function (d) {
      return (S.uploads[k] = animalId ? d.uploads : d.uploads.filter(function (u) { return !u.animal_id; }));
    });
  }
  function upsertPost(p) {
    var i = S.posts.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) S.posts[i] = p; else S.posts.push(p);
  }

  // Resize a photo in the browser before upload (max 2048px, JPEG), so uploads are quick and storage stays small.
  function resize(file) {
    return new Promise(function (res) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var max = 2048, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s), c = document.createElement("canvas");
        c.width = w; c.height = h; c.getContext("2d").drawImage(img, 0, 0, w, h);
        c.toBlob(function (b) { URL.revokeObjectURL(url); res({ blob: b || file, w: w, h: h }); }, "image/jpeg", 0.86);
      };
      img.onerror = function () { URL.revokeObjectURL(url); res({ blob: file, w: 0, h: 0 }); };
      img.src = url;
    });
  }
  function uploadFiles(files, animalId) {
    var list = [].slice.call(files), done = 0;
    toast("Uploading " + list.length + " photo" + (list.length === 1 ? "" : "s") + "…");
    return list.reduce(function (pr, f) {
      return pr.then(function () {
        return resize(f).then(function (r) {
          var fd = new FormData();
          fd.append("file", new File([r.blob], (f.name || "photo").replace(/\.\w+$/, "") + ".jpg", { type: r.blob.type || "image/jpeg" }));
          if (animalId) fd.append("animal_id", animalId);
          fd.append("width", r.w); fd.append("height", r.h);
          return api("POST", "/uploads", fd, true).then(function () { done++; });
        });
      });
    }, Promise.resolve()).then(function () {
      delete S.uploads[animalId || "_none"];
      toast(done + " photo" + (done === 1 ? "" : "s") + " uploaded");
    });
  }

  // ---------- router ----------
  var dirty = false;
  function go(path, replace) {
    if (dirty && !confirm("You have unsaved changes. Leave without saving?")) return;
    dirty = false;
    history[replace ? "replaceState" : "pushState"](null, "", path);
    route();
  }
  document.addEventListener("click", function (e) {
    var a = e.target.closest("a[data-nav]");
    if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); go(a.getAttribute("href")); }
  });
  window.addEventListener("popstate", function () { dirty = false; route(); });
  window.addEventListener("beforeunload", function (e) { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

  function route() {
    var p = location.pathname.replace(/\/+$/, "").slice(BASE.length) || "/", m, q = new URLSearchParams(location.search);
    var tab = p === "/" ? "posts" : p.indexOf("/animals") === 0 ? "animals" : p === "/needs" ? "needs" : p === "/posts/new" ? "new" : p === "/calendar" ? "calendar" : p === "/settings" ? "settings" : "";
    $$("[data-tab]").forEach(function (a) { a.classList.toggle("on", a.getAttribute("data-tab") === tab); });
    window.scrollTo(0, 0);
    if (p === "/") return viewPosts();
    if (p === "/animals") return viewAnimals();
    if (p === "/needs") return viewNeeds();
    if (p === "/calendar") return viewCalendar(q);
    if (p === "/settings") return viewSettings(q);
    if ((m = p.match(/^\/animals\/([^/]+)$/))) return viewAnimal(decodeURIComponent(m[1]));
    if (p === "/posts/new") return viewEditor(null, { animal: q.get("animal"), date: q.get("date"), at: q.get("at") });
    if ((m = p.match(/^\/posts\/([^/]+)\/ready$/))) return viewReady(m[1]);
    if ((m = p.match(/^\/posts\/([^/]+)$/))) return viewEditor(m[1]);
    view.innerHTML = '<p class="empty">Page not found. <a href="' + BASE + '/" data-nav>Go to posts</a></p>';
  }

  // ---------- Posts (dashboard) ----------
  function postMatches(p) {
    var u = S.ui, now = Date.now();
    if (u.postChannel === "fb" && !p.fb.on) return false;
    if (u.postChannel === "ig" && !p.ig.on) return false;
    if (u.postChannel === "both" && !(p.fb.on && p.ig.on)) return false;
    var f = u.postFilter;
    if (f === "upcoming" && !((p.status === "scheduled" || p.status === "partly_posted" || p.status === "draft") && (!p.when || new Date(p.when).getTime() >= today0() || isOverdue(p)))) return false;
    if (f === "drafts" && p.status !== "draft") return false;
    if (f === "posted" && p.status !== "posted") return false;
    if (f === "overdue" && !isOverdue(p)) return false;
    if (u.postSearch) {
      var hay = (postTitle(p) + " " + p.fb.text + " " + p.ig.text + " " + p.notes).toLowerCase();
      if (hay.indexOf(u.postSearch.toLowerCase()) < 0) return false;
    }
    return true;
  }
  function sortPosts(list) {
    var s = S.ui.postSort, rank = { draft: 0, scheduled: 1, partly_posted: 2, posted: 3, skipped: 4 };
    var w = function (p) { return p.when ? new Date(p.when).getTime() : Infinity; };
    return list.sort(function (a, b) {
      if (s === "when") return w(a) - w(b);
      if (s === "when_desc") return (b.when ? new Date(b.when).getTime() : -Infinity) - (a.when ? new Date(a.when).getTime() : -Infinity);
      if (s === "subject") return subjectLabel(a).localeCompare(subjectLabel(b));
      if (s === "status") return rank[a.status] - rank[b.status] || w(a) - w(b);
      return (b.updatedAt || "").localeCompare(a.updatedAt || "");
    });
  }
  function postRow(p) {
    var text = p.fb.on ? p.fb.text : p.ig.text;
    return '<div class="prow" data-open="' + p.id + '">' + thumbs(p) +
      '<div class="pmain"><div class="ptitle">' + esc(postTitle(p)) + (p.source === "chatgpt" ? ' <span class="pill">ChatGPT</span>' : "") + "</div>" +
        '<div class="pmeta">' + chBadges(p) + " " + statusPill(p) + " <span>" + esc(fmtWhen(p.when)) + "</span>" +
          (p.video ? " <span>🎬 video</span>" : "") + (p.ig.on && p.ig.song ? " <span>🎵 " + esc(p.ig.song.title) + "</span>" : "") + "</div>" +
        (text ? '<div class="pexcerpt">' + esc(text.slice(0, 160)) + "</div>" : "") + "</div>" +
      '<div class="pactions"><a class="btn small primary" href="' + BASE + "/posts/" + p.id + '/ready" data-nav>Ready to post</a>' +
        '<button class="btn small danger" data-del="' + p.id + '" title="Delete">Delete</button></div></div>';
  }
  function viewPosts() {
    var u = S.ui;
    var filters = [["upcoming", "Upcoming"], ["overdue", "Overdue"], ["drafts", "Drafts"], ["posted", "Posted"], ["all", "All"]];
    view.innerHTML = '<div class="pagehead"><div><h1>Posts</h1><div class="muted">' + S.posts.length + (S.posts.length === 1 ? " post" : " posts") + " planned so far</div></div></div>" +
      '<div class="toolbar"><div class="chips">' + filters.map(function (f) { return '<button class="chip' + (u.postFilter === f[0] ? " on" : "") + '" data-f="' + f[0] + '">' + f[1] + "</button>"; }).join("") + "</div>" +
      '<input type="search" placeholder="Search posts" value="' + esc(u.postSearch) + '" id="psearch">' +
      '<select id="pchan"><option value="all">FB + IG</option><option value="fb">Facebook</option><option value="ig">Instagram</option><option value="both">Both channels</option></select>' +
      '<select id="psort"><option value="when">Soonest first</option><option value="when_desc">Latest first</option><option value="subject">Subject A–Z</option><option value="status">Status</option><option value="updated">Recently edited</option></select></div>' +
      '<div id="plist" class="plist"></div>';
    $("#pchan").value = u.postChannel; $("#psort").value = u.postSort;
    var draw = function () {
      var list = sortPosts(S.posts.filter(postMatches)), html = "", lastDay = null;
      if (!list.length) html = '<p class="empty">No posts here yet. <a href="' + BASE + '/posts/new" data-nav>Plan one</a>.</p>';
      list.forEach(function (p) {
        if (u.postSort === "when" || u.postSort === "when_desc") {
          var d = p.when ? fmtDay(p.when) : "No date yet";
          if (d !== lastDay) { html += '<div class="daygroup">' + esc(d) + "</div>"; lastDay = d; }
        }
        html += postRow(p);
      });
      $("#plist").innerHTML = html;
    };
    draw();
    view.onclick = function (e) {
      var f = e.target.closest("[data-f]"); if (f) { u.postFilter = f.getAttribute("data-f"); return viewPosts(); }
      var del = e.target.closest("[data-del]"); if (del) { e.stopPropagation(); return deletePost(del.getAttribute("data-del"), draw); }
      if (e.target.closest("a")) return;
      var row = e.target.closest("[data-open]"); if (row) go(BASE + "/posts/" + row.getAttribute("data-open"));
    };
    $("#psearch").oninput = function (e) { u.postSearch = e.target.value; draw(); };
    $("#pchan").onchange = function (e) { u.postChannel = e.target.value; draw(); };
    $("#psort").onchange = function (e) { u.postSort = e.target.value; draw(); };
  }
  function deletePost(id, after) {
    var p = S.posts.find(function (x) { return x.id === id; });
    if (!confirm("Delete the post " + (p ? "“" + postTitle(p) + "”" : "") + "? This can't be undone.")) return;
    api("DELETE", "/posts/" + id).then(function () {
      S.posts = S.posts.filter(function (x) { return x.id !== id; });
      toast("Post deleted"); refreshAnimals(); after && after();
    }).catch(fail);
  }

  // ---------- Animals ----------
  function sortAnimals(list, how) {
    return list.sort(function (a, b) {
      if (how === "name") return a.name.localeCompare(b.name);
      if (how === "stay") return (a.intakeDate || "9").localeCompare(b.intakeDate || "9");
      // needs a post: never posted first, then the longest since the last post; longest stay breaks ties
      var x = a.lastPosted || "", y = b.lastPosted || "";
      return x.localeCompare(y) || (a.intakeDate || "9").localeCompare(b.intakeDate || "9");
    });
  }
  function viewAnimals() {
    var u = S.ui, groups = [["available", "Available"], ["coming_soon", "Coming soon"], ["adopted", "Adopted"], ["all", "All"]];
    view.innerHTML = '<div class="pagehead"><div><h1>Animals</h1><div class="muted">Live from Shelterluv</div></div></div>' +
      '<div class="toolbar"><div class="chips">' + groups.map(function (g) { return '<button class="chip' + (u.animalGroup === g[0] ? " on" : "") + '" data-g="' + g[0] + '">' + g[1] + "</button>"; }).join("") + "</div>" +
      '<input type="search" placeholder="Search animals" id="asearch" value="' + esc(u.animalSearch) + '">' +
      '<select id="asort"><option value="needs">Needs a post first</option><option value="name">Name</option><option value="stay">Longest with us</option></select></div><div class="agrid" id="agrid"></div>';
    $("#asort").value = u.animalSort;
    var draw = function () {
      var list = S.animals.filter(function (a) { return (u.animalGroup === "all" || a.group === u.animalGroup) && (!u.animalSearch || a.name.toLowerCase().indexOf(u.animalSearch.toLowerCase()) >= 0); });
      $("#agrid").innerHTML = sortAnimals(list, u.animalSort).map(function (a) {
        return '<a class="acard" href="' + BASE + "/animals/" + encodeURIComponent(a.id) + '" data-nav>' + aImg(a) + '<div class="abody"><b>' + esc(a.name) + "</b><small>" +
          esc([a.type, age(a.ageMonths), GROUP_LABEL[a.group]].filter(Boolean).join(" · ")) + "</small>" + sinceBadge(a) +
          (a.nextPlanned ? '<small>Next: ' + esc(fmtWhen(a.nextPlanned)) + "</small>" : "") + "</div></a>";
      }).join("") || '<p class="empty">No animals here.</p>';
    };
    draw();
    view.onclick = function (e) { var g = e.target.closest("[data-g]"); if (g) { u.animalGroup = g.getAttribute("data-g"); viewAnimals(); } };
    $("#asearch").oninput = function (e) { u.animalSearch = e.target.value; draw(); };
    $("#asort").onchange = function (e) { u.animalSort = e.target.value; draw(); };
  }

  function viewAnimal(id) {
    view.innerHTML = '<p class="loading">Loading…</p>';
    api("GET", "/animals/" + encodeURIComponent(id)).then(function (d) {
      var a = d.animal, posts = sortPosts(d.posts.slice());
      var photos = (a.photos || []).map(function (u) { return { src: "shelterluv", url: u }; }).concat(d.uploads.map(function (u) { return { src: "upload", id: u.id }; }));
      var facts = [["Status", a.status], ["Sex", a.sex], ["Age", age(a.ageMonths)], ["Breed", a.breed], ["Size", a.size], ["Weight", a.weightLbs ? a.weightLbs + " lbs" : ""],
        ["Color", a.color], ["Fee", a.adoptionFee ? "$" + a.adoptionFee : ""], ["Foster", a.foster], ["With us since", a.intakeDate], ["Adopted", a.adoptedDate], ["Shelterluv ID", a.id]]
        .filter(function (f) { return f[1]; });
      view.innerHTML = '<div class="ahead">' + aImg(a) + '<div><h1>' + esc(a.name) + '</h1><div class="row"><span class="pill">' + esc(GROUP_LABEL[a.group] || "") + "</span> " +
          (a.lastPosted !== undefined ? sinceBadge(a) : "") + "</div>" +
          '<div class="facts">' + facts.map(function (f) { return "<div><small>" + esc(f[0]) + "</small>" + esc(f[1]) + "</div>"; }).join("") + "</div>" +
          ((a.attributes || []).length ? '<div class="row">' + a.attributes.map(function (t) { return '<span class="pill">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
          '<div class="row" style="margin-top:14px"><a class="btn primary" href="' + BASE + "/posts/new?animal=" + encodeURIComponent(a.id) + '" data-nav>+ New post for ' + esc(a.name) + "</a>" +
          '<a class="btn" href="https://redemptionrescueinc.com/adopt#animal-' + encodeURIComponent(a.id) + '" target="_blank" rel="noopener">Adopt page</a></div></div></div>' +
        "<h2>Posts (" + posts.length + ")</h2>" + (posts.length ? '<div class="plist">' + posts.map(postRow).join("") + "</div>" : '<p class="muted">No posts yet.</p>') +
        '<h2>Photos (' + photos.length + ')</h2><div class="row" style="margin-bottom:10px">' +
          (S.me.uploads ? '<label class="btn small">Upload photos<input type="file" accept="image/*" multiple hidden id="aup"></label>' : '<span class="muted">Photo uploads switch on once storage is set up.</span>') + "</div>" +
        '<div class="gallery">' + photos.map(function (p) { return '<figure><a href="' + esc(photoSrc(p)) + '" target="_blank" rel="noopener"><img loading="lazy" src="' + esc(photoSrc(p)) + '" alt=""></a>' + (p.src === "upload" ? "<figcaption>Uploaded</figcaption>" : "") + "</figure>"; }).join("") + "</div>" +
        (a.description ? "<h2>Bio</h2><div class=\"bio\">" + esc(a.description) + "</div>" : "");
      var up = $("#aup");
      if (up) up.onchange = function () { uploadFiles(up.files, a.id).then(function () { viewAnimal(id); }).catch(fail); };
      view.onclick = function (e) {
        var del = e.target.closest("[data-del]"); if (del) { e.stopPropagation(); return deletePost(del.getAttribute("data-del"), function () { viewAnimal(id); }); }
        if (e.target.closest("a")) return;
        var row = e.target.closest("[data-open]"); if (row) go(BASE + "/posts/" + row.getAttribute("data-open"));
      };
    }).catch(function (e) { view.innerHTML = '<p class="empty">' + esc(e.message) + "</p>"; });
  }

  // ---------- Needs a post ----------
  function viewNeeds() {
    var avail = S.animals.filter(function (a) { return a.group === "available"; });
    var planned = avail.filter(function (a) { return a.nextPlanned; }).sort(function (a, b) { return a.nextPlanned.localeCompare(b.nextPlanned); });
    var waiting = sortAnimals(avail.filter(function (a) { return !a.nextPlanned; }), "needs");
    var row = function (a, i, showNext) {
      return '<div class="nrow"><span class="rank">' + (i + 1) + "</span>" + aImg(a) + "<div><a class=\"name\" href=\"" + BASE + "/animals/" + encodeURIComponent(a.id) + '" data-nav>' + esc(a.name) + "</a>" +
        '<div class="muted" style="font-size:.88em">' + esc([a.type, age(a.ageMonths), a.breed].filter(Boolean).join(" · ")) + "</div>" + sinceBadge(a) +
        (showNext ? ' <span class="muted" style="font-size:.85em">· Next: ' + esc(fmtWhen(a.nextPlanned)) + "</span>" : "") + "</div>" +
        (showNext ? "" : '<a class="btn small primary" href="' + BASE + "/posts/new?animal=" + encodeURIComponent(a.id) + '" data-nav>Plan post</a>') + "</div>";
    };
    view.innerHTML = '<div class="pagehead"><div><h1>Needs a post</h1><div class="muted">Available animals with nothing planned, longest since their last post first.</div></div></div>' +
      '<div class="nlist">' + (waiting.map(function (a, i) { return row(a, i, false); }).join("") || '<p class="empty">Everyone has a post planned. 🎉</p>') + "</div>" +
      (planned.length ? '<h2>Already planned (' + planned.length + ")</h2><div class=\"nlist\">" + planned.map(function (a, i) { return row(a, i, true); }).join("") + "</div>" : "");
  }

  // ---------- Post editor ----------
  function blankPost(opts) {
    var at = null;
    if (opts && opts.date) { var d = new Date(opts.date + "T09:00"); if (!isNaN(d)) at = d.toISOString(); }
    if (opts && opts.at) { var d2 = new Date(opts.at); if (!isNaN(d2)) at = d2.toISOString(); }
    var p = { id: null, title: "", subjectType: "animals", animals: [], eventId: null, eventTitle: null, photos: [], video: false, videoNote: "", notes: "",
      fb: { on: true, text: "", at: at, postedAt: null, status: "draft" }, ig: { on: true, text: "", at: at, postedAt: null, status: "draft", song: null } };
    if (opts && opts.animal && S.byId[opts.animal]) p.animals = [{ id: opts.animal, name: S.byId[opts.animal].name }];
    return p;
  }
  function viewEditor(id, opts) {
    var orig = id ? S.posts.find(function (x) { return x.id === id; }) : null;
    if (id && !orig) { view.innerHTML = '<p class="empty">Post not found. <a href="' + BASE + '/" data-nav>Back to posts</a></p>'; return; }
    var P = JSON.parse(JSON.stringify(orig || blankPost(opts)));
    var sameTime = !(P.fb.on && P.ig.on) || (P.fb.at || "") === (P.ig.at || "");
    var pickerSource = null;   // animal id, "_none" (general uploads) or null
    dirty = false;
    var mark = function () { dirty = true; };

    function render() {
      view.innerHTML =
        '<div class="pagehead"><div><h1>' + (id ? "Edit post" : "New post") + "</h1>" + (id ? '<div class="row">' + chBadges(P) + statusPill(Object.assign({}, P, { status: orig.status })) + (P.source === "chatgpt" ? ' <span class="pill">Made by ChatGPT</span>' : "") + "</div>" : "") + "</div>" +
          (id ? '<a class="btn primary" href="' + BASE + "/posts/" + id + '/ready" data-nav>Ready to post →</a>' : "") + "</div>" +
        '<div class="editor"><div>' +
          '<div class="panel"><h3>Subject</h3><div class="seg" id="subj">' + [["animals", "Animal(s)"], ["event", "Event"], ["none", "No subject"]].map(function (x) {
              return '<button type="button" data-s="' + x[0] + '" class="' + (P.subjectType === x[0] ? "on" : "") + '">' + x[1] + "</button>"; }).join("") + "</div>" +
            '<div id="subjbody"></div>' +
            '<label class="field" style="margin-top:12px"><span>Internal title (optional, for your lists)</span><input type="text" id="ptitle" value="' + esc(P.title) + '" placeholder="e.g. Christmas Eve: don\'t adopt in a panic"></label></div>' +
          '<div class="panel"><h3>Photos <span class="muted" style="font-weight:500">(' + P.photos.length + ' selected · the same photos go to both channels)</span></h3>' +
            '<div class="selected" id="selected"></div><div class="picker" id="picker"></div>' +
            '<label class="toggle" style="margin-top:12px"><input type="checkbox" id="pvideo"' + (P.video ? " checked" : "") + '> This post uses a video</label>' +
            '<div id="vnote"' + (P.video ? "" : " hidden") + '><label class="field" style="margin-top:8px"><span>Video note (where it is, what it shows)</span><input type="text" id="pvnote" value="' + esc(P.videoNote) + '"></label></div></div>' +
          '<div class="panel"><h3>When</h3><div class="row"><label class="toggle"><input type="checkbox" id="fbon"' + (P.fb.on ? " checked" : "") + '> <span class="ch fb">FB</span> Facebook</label>' +
            '<label class="toggle"><input type="checkbox" id="igon"' + (P.ig.on ? " checked" : "") + '> <span class="ch ig">IG</span> Instagram</label></div>' +
            '<div id="whenbody" style="margin-top:12px"></div></div>' +
          '<div class="panel"><h3>Notes (just for you)</h3><textarea id="pnotes" style="min-height:70px">' + esc(P.notes) + "</textarea></div>" +
        "</div><div>" +
          chanPanel("fb") + chanPanel("ig") +
        "</div></div>" +
        '<div class="savebar">' + (id ? '<button class="btn danger" id="pdel">Delete</button>' : "") + '<a class="btn" href="' + BASE + '/" data-nav>Cancel</a><button class="btn primary" id="psave">' + (id ? "Save changes" : "Save post") + "</button></div>";
      renderSubject(); renderPhotos(); renderWhen(); wire();
    }
    function chanPanel(c) {
      var ch = P[c], name = c === "fb" ? "Facebook" : "Instagram";
      if (!ch.on) return '<div class="panel chan ' + c + '"><h3><span class="ch ' + c + ' off">' + c.toUpperCase() + "</span> " + name + ' <span class="muted" style="font-weight:500">· not included</span></h3></div>';
      return '<div class="panel chan ' + c + ' on"><h3><span class="ch ' + c + '">' + c.toUpperCase() + "</span> " + name + " post</h3>" +
        (c === "ig" ? '<div class="row" style="justify-content:flex-end;margin:-6px 0 6px"><button type="button" class="btn small" id="copyfb">Start from the Facebook text</button></div>' : "") +
        '<textarea id="' + c + 'text" placeholder="Write the ' + name + ' post…">' + esc(ch.text) + '</textarea><div class="count" id="' + c + 'count"></div>' +
        (c === "ig" ? '<label class="field" style="margin-top:10px"><span>Song</span></label><div id="songbox"></div>' : "") +
        '<div class="row" style="margin-top:12px">' + chanStatus(c) + "</div></div>";
    }
    function chanStatus(c) {
      var ch = P[c];
      if (ch.postedAt) return '<span class="pill posted">Posted ' + esc(fmtWhen(ch.postedAt)) + '</span><button type="button" class="btn small" data-unpost="' + c + '">Not posted yet</button>';
      if (ch.status === "skipped") return '<span class="pill skipped">Skipped</span><button type="button" class="btn small" data-unskip="' + c + '">Un-skip</button>';
      return '<button type="button" class="btn small" data-post="' + c + '">Mark as posted</button><button type="button" class="btn small" data-skip="' + c + '">Skip this channel</button>';
    }
    function renderSubject() {
      var box = $("#subjbody");
      if (P.subjectType === "animals") {
        box.innerHTML = '<div class="typeahead"><input type="search" id="afind" placeholder="Start typing a name…" autocomplete="off"><div class="suggest" id="asug" hidden></div></div>' +
          '<div class="picked">' + P.animals.map(function (a) { var x = S.byId[a.id] || a; return '<span class="tag">' + (x.photos && x.photos[0] ? '<img src="' + esc(x.photos[0]) + '" alt="">' : "") + esc(a.name) + '<button type="button" data-rm="' + esc(a.id) + '" aria-label="Remove">×</button></span>'; }).join("") + "</div>";
        var inp = $("#afind"), sug = $("#asug"), hl = 0, matches = [];
        var show = function () {
          var q = inp.value.trim().toLowerCase();
          matches = !q ? [] : S.animals.filter(function (a) { return a.name.toLowerCase().indexOf(q) >= 0 && !P.animals.some(function (x) { return x.id === a.id; }); })
            .sort(function (a, b) { return (a.name.toLowerCase().indexOf(q) - b.name.toLowerCase().indexOf(q)) || (a.group === "available" ? -1 : 0) - (b.group === "available" ? -1 : 0); }).slice(0, 8);
          hl = 0;
          sug.hidden = !matches.length;
          sug.innerHTML = matches.map(function (a, i) { return '<button type="button" data-add="' + esc(a.id) + '" class="' + (i === hl ? "hl" : "") + '">' + aImg(a) + "<span><b>" + esc(a.name) + '</b><br><small class="muted">' + esc([a.type, age(a.ageMonths), GROUP_LABEL[a.group]].join(" · ")) + "</small></span></button>"; }).join("");
        };
        inp.oninput = show;
        inp.onkeydown = function (e) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); hl = Math.max(0, Math.min(matches.length - 1, hl + (e.key === "ArrowDown" ? 1 : -1))); $$("button", sug).forEach(function (b, i) { b.classList.toggle("hl", i === hl); }); }
          if (e.key === "Enter" && matches[hl]) { e.preventDefault(); addAnimal(matches[hl].id); }
        };
        sug.onclick = function (e) { var b = e.target.closest("[data-add]"); if (b) addAnimal(b.getAttribute("data-add")); };
        box.onclick = function (e) { var r = e.target.closest("[data-rm]"); if (r) { P.animals = P.animals.filter(function (a) { return a.id !== r.getAttribute("data-rm"); }); mark(); renderSubject(); renderPhotos(); } };
        if (!P.animals.length) setTimeout(function () { inp.focus(); }, 50);
      } else if (P.subjectType === "event") {
        box.innerHTML = '<p class="muted">Loading events…</p>';
        loadEvents().then(function (evs) {
          box.innerHTML = '<label class="field"><span>Event (from our website)</span><select id="pevent"><option value="">Choose an event…</option>' +
            evs.map(function (e) { return '<option value="' + esc(e.id) + '"' + (P.eventId === e.id ? " selected" : "") + ">" + esc(e.title + " · " + new Date(e.start).toLocaleDateString("en-US", { month: "short", day: "numeric" })) + "</option>"; }).join("") +
            '<option value="_other"' + (P.eventId === "_other" ? " selected" : "") + '>Another event (type its name)</option></select></label>' +
            '<label class="field" id="evother"' + (P.eventId === "_other" ? "" : " hidden") + '><span>Event name</span><input type="text" id="pevtitle" value="' + esc(P.eventId === "_other" ? P.eventTitle || "" : "") + '"></label>';
          $("#pevent").onchange = function (e) {
            var ev = evs.find(function (x) { return x.id === e.target.value; });
            P.eventId = e.target.value || null; P.eventTitle = ev ? ev.title : P.eventId === "_other" ? ($("#pevtitle").value || null) : null;
            $("#evother").hidden = P.eventId !== "_other"; mark();
          };
          $("#pevtitle").oninput = function (e) { if (P.eventId === "_other") { P.eventTitle = e.target.value; mark(); } };
        });
      } else {
        box.innerHTML = '<p class="muted">A general post with no animal or event (like a holiday or awareness post). Give it an internal title below so it\'s easy to find.</p>';
      }
    }
    function addAnimal(aid) {
      var a = S.byId[aid]; if (!a) return;
      P.animals.push({ id: a.id, name: a.name });
      pickerSource = a.id;   // show the animal just added
      mark(); renderSubject(); renderPhotos();
      var inp = $("#afind"); if (inp) inp.focus();
    }
    function renderPhotos() {
      var sel = $("#selected");
      sel.innerHTML = P.photos.map(function (p, i) {
        return '<div class="sel"><img src="' + esc(photoSrc(p)) + '" alt=""><span class="n">' + (i + 1) + '</span><div class="ctl">' +
          (i ? '<button type="button" data-mv="' + i + '" data-d="-1" title="Move earlier">‹</button>' : "") +
          (i < P.photos.length - 1 ? '<button type="button" data-mv="' + i + '" data-d="1" title="Move later">›</button>' : "") +
          '<button type="button" data-rmp="' + i + '" title="Remove">×</button></div></div>';
      }).join("") || '<p class="muted" style="grid-column:1/-1;margin:0">No photos yet. Pick some below.</p>';
      $(".panel h3 .muted", sel.parentNode).textContent = "(" + P.photos.length + " selected · the same photos go to both channels)";
      var sources = P.animals.map(function (a) { return [a.id, a.name]; });
      if (S.me.uploads) sources.push(["_none", "Other uploads"]);
      if (!pickerSource || !sources.some(function (s) { return s[0] === pickerSource; })) pickerSource = sources.length ? sources[0][0] : null;
      var pk = $("#picker");
      if (!sources.length) { pk.innerHTML = '<p class="muted">Choose an animal above to see their photos.</p>'; return; }
      pk.innerHTML = '<div class="row" style="justify-content:space-between;margin-bottom:8px"><div class="seg" style="margin:0">' + sources.map(function (s) { return '<button type="button" data-src="' + esc(s[0]) + '" class="' + (pickerSource === s[0] ? "on" : "") + '">' + esc(s[1]) + "</button>"; }).join("") + "</div>" +
        (S.me.uploads ? '<label class="btn small">Upload photos<input type="file" accept="image/*" multiple hidden id="pup"></label>' : "") + '</div><div class="gallery" id="pgal"><p class="muted">Loading…</p></div>';
      var a = S.byId[pickerSource];
      var base = pickerSource === "_none" ? [] : ((a && a.photos) || []).map(function (u) { return { src: "shelterluv", url: u }; });
      loadUploads(pickerSource === "_none" ? null : pickerSource).then(function (ups) {
        var all = base.concat(ups.map(function (u) { return { src: "upload", id: u.id }; }));
        var on = function (p) { return P.photos.some(function (x) { return x.src === p.src && (x.url || x.id) === (p.url || p.id); }); };
        $("#pgal").innerHTML = all.map(function (p, i) { return '<button type="button" data-pick="' + i + '" class="' + (on(p) ? "on" : "") + '"><img loading="lazy" src="' + esc(photoSrc(p)) + '" alt=""></button>'; }).join("") || '<p class="muted">No photos yet' + (S.me.uploads ? " — upload some." : ".") + "</p>";
        $("#pgal").onclick = function (e) {
          var b = e.target.closest("[data-pick]"); if (!b) return;
          var p = all[+b.getAttribute("data-pick")], i = P.photos.findIndex(function (x) { return x.src === p.src && (x.url || x.id) === (p.url || p.id); });
          if (i >= 0) P.photos.splice(i, 1); else P.photos.push(p);
          mark(); renderPhotos();
        };
      });
      var up = $("#pup");
      if (up) up.onchange = function () {
        var target = pickerSource === "_none" ? null : pickerSource;
        uploadFiles(up.files, target).then(renderPhotos).catch(fail);
      };
    }
    function renderWhen() {
      var box = $("#whenbody"), both = P.fb.on && P.ig.on;
      var input = function (idd, iso) { return '<input type="datetime-local" id="' + idd + '" value="' + esc(toLocalInput(iso)) + '">'; };
      if (!P.fb.on && !P.ig.on) { box.innerHTML = '<p class="muted">Pick at least one channel.</p>'; return; }
      box.innerHTML = (both ? '<label class="toggle" style="margin-bottom:10px"><input type="checkbox" id="same"' + (sameTime ? " checked" : "") + "> Post on both at the same time</label>" : "") +
        (both && sameTime ? '<label class="field"><span>Planned date and time</span>' + input("atboth", P.fb.at || P.ig.at) + "</label>"
          : (P.fb.on ? '<label class="field"><span>Facebook: date and time</span>' + input("atfb", P.fb.at) + "</label>" : "") +
            (P.ig.on ? '<label class="field"><span>Instagram: date and time</span>' + input("atig", P.ig.at) + "</label>" : "")) +
        '<p class="muted" style="margin:0;font-size:.85em">Leave it empty to keep it as a draft.</p>';
      var s = $("#same"); if (s) s.onchange = function () { sameTime = s.checked; if (sameTime) P.ig.at = P.fb.at; mark(); renderWhen(); };
      var b = $("#atboth"); if (b) b.onchange = function () { P.fb.at = P.ig.at = fromLocalInput(b.value); mark(); };
      ["fb", "ig"].forEach(function (c) { var el = $("#at" + c); if (el) el.onchange = function () { P[c].at = fromLocalInput(el.value); mark(); }; });
    }
    function renderSong() {
      var box = $("#songbox"); if (!box) return;
      var s = P.ig.song;
      if (s && s.title) {
        box.innerHTML = '<div class="chosen-song">' + (s.artwork ? '<img src="' + esc(s.artwork) + '" alt="">' : "🎵") + '<div class="grow"><b>' + esc(s.title) + "</b><br><span class=\"muted\">" + esc(s.artist || "") + "</span></div>" +
          (s.preview ? '<button type="button" class="btn small" id="sprev">▶︎ Preview</button>' : "") + '<button type="button" class="btn small" id="sclear">Change</button></div>';
        $("#sclear").onclick = function () { P.ig.song = null; mark(); renderSong(); };
        var pv = $("#sprev"); if (pv) pv.onclick = function () { var au = renderSong.audio || (renderSong.audio = new Audio()); if (!au.paused && au.src === s.preview) { au.pause(); pv.textContent = "▶︎ Preview"; } else { au.src = s.preview; au.play(); pv.textContent = "❚❚ Stop"; } };
        return;
      }
      box.innerHTML = '<input type="search" id="sfind" placeholder="Search for a song or artist…" autocomplete="off"><div class="songs" id="sres" hidden></div>' +
        '<details style="margin-top:8px"><summary class="muted" style="cursor:pointer;font-size:.9em">Or type it in</summary><div class="row" style="margin-top:8px">' +
        '<input type="text" id="stitle" placeholder="Song title" class="grow"><input type="text" id="sartist" placeholder="Artist" class="grow"><button type="button" class="btn small" id="sset">Use</button></div></details>';
      var t, inp = $("#sfind"), res = $("#sres"), found = [];
      inp.oninput = function () {
        clearTimeout(t);
        var q = inp.value.trim();
        if (q.length < 2) { res.hidden = true; return; }
        t = setTimeout(function () {
          api("GET", "/songs?q=" + encodeURIComponent(q)).then(function (d) {
            found = d.songs || [];
            res.hidden = false;
            res.innerHTML = found.map(function (s, i) { return '<div class="song" data-song="' + i + '">' + (s.artwork ? '<img src="' + esc(s.artwork) + '" alt="">' : "🎵") + "<div><b>" + esc(s.title) + "</b><small>" + esc(s.artist + (s.album ? " · " + s.album : "")) + "</small></div></div>"; }).join("") ||
              '<div class="song muted">' + esc(d.error || "No songs found. You can type it in below.") + "</div>";
          }).catch(fail);
        }, 350);
      };
      res.onclick = function (e) { var r = e.target.closest("[data-song]"); if (r) { P.ig.song = found[+r.getAttribute("data-song")]; mark(); renderSong(); } };
      $("#sset").onclick = function () { var ti = $("#stitle").value.trim(); if (!ti) return; P.ig.song = { title: ti, artist: $("#sartist").value.trim() }; mark(); renderSong(); };
    }
    function counts() {
      ["fb", "ig"].forEach(function (c) {
        var el = $("#" + c + "count"); if (!el) return;
        var n = (P[c].text || "").length, tags = ((P[c].text || "").match(/#\w+/g) || []).length;
        el.textContent = n + " characters" + (c === "ig" ? " of 2,200 · " + tags + " hashtag" + (tags === 1 ? "" : "s") + (tags > 30 ? " (Instagram allows 30)" : "") : "");
      });
    }
    function wire() {
      $("#subj").onclick = function (e) { var b = e.target.closest("[data-s]"); if (b) { P.subjectType = b.getAttribute("data-s"); mark(); $$("#subj button").forEach(function (x) { x.classList.toggle("on", x === b); }); renderSubject(); renderPhotos(); } };
      $("#ptitle").oninput = function (e) { P.title = e.target.value; mark(); };
      $("#pnotes").oninput = function (e) { P.notes = e.target.value; mark(); };
      $("#pvideo").onchange = function (e) { P.video = e.target.checked; $("#vnote").hidden = !P.video; mark(); };
      $("#pvnote").oninput = function (e) { P.videoNote = e.target.value; mark(); };
      ["fb", "ig"].forEach(function (c) {
        $("#" + c + "on").onchange = function (e) { P[c].on = e.target.checked; if (P[c].on && !P[c].at) P[c].at = P[c === "fb" ? "ig" : "fb"].at; mark(); render(); };
        var ta = $("#" + c + "text"); if (ta) ta.oninput = function () { P[c].text = ta.value; mark(); counts(); };
      });
      var cf = $("#copyfb"); if (cf) cf.onclick = function () { if (P.ig.text && !confirm("Replace the Instagram text with the Facebook text?")) return; P.ig.text = P.fb.text; $("#igtext").value = P.ig.text; mark(); counts(); };
      $(".editor").addEventListener("click", function (e) {
        var mv = e.target.closest("[data-mv]");
        if (mv) { var i = +mv.getAttribute("data-mv"), j = i + +mv.getAttribute("data-d"), x = P.photos[i]; P.photos[i] = P.photos[j]; P.photos[j] = x; mark(); return renderPhotos(); }
        var rp = e.target.closest("[data-rmp]"); if (rp) { P.photos.splice(+rp.getAttribute("data-rmp"), 1); mark(); return renderPhotos(); }
        var ps = e.target.closest("[data-src]"); if (ps) { pickerSource = ps.getAttribute("data-src"); return renderPhotos(); }
        var c;
        if ((c = e.target.closest("[data-post]"))) { c = c.getAttribute("data-post"); P[c].postedAt = new Date().toISOString(); P[c].status = "posted"; mark(); return render(); }
        if ((c = e.target.closest("[data-unpost]"))) { c = c.getAttribute("data-unpost"); P[c].postedAt = null; P[c].status = null; mark(); return render(); }
        if ((c = e.target.closest("[data-skip]"))) { c = c.getAttribute("data-skip"); P[c].status = "skipped"; mark(); return render(); }
        if ((c = e.target.closest("[data-unskip]"))) { c = c.getAttribute("data-unskip"); P[c].status = null; mark(); return render(); }
      });
      $("#psave").onclick = save;
      var del = $("#pdel"); if (del) del.onclick = function () { dirty = false; deletePost(id, function () { go(BASE + "/"); }); };
      renderSong(); counts();
    }
    function save() {
      if (P.subjectType === "animals" && !P.animals.length) return toast("Pick at least one animal, or choose No subject.");
      if (!P.fb.on && !P.ig.on) return toast("Choose Facebook, Instagram, or both.");
      if (P.fb.on && P.ig.on && sameTime) P.ig.at = P.fb.at;
      var btn = $("#psave"); btn.disabled = true; btn.textContent = "Saving…";
      (id ? api("PUT", "/posts/" + id, P) : api("POST", "/posts", P)).then(function (d) {
        upsertPost(d.post); dirty = false; toast("Saved");
        refreshAnimals();
        if (!id) go(BASE + "/posts/" + d.post.id, true); else viewEditor(id);
      }).catch(function (e) { fail(e); btn.disabled = false; btn.textContent = "Save"; });
    }
    render();
  }

  // ---------- Ready to post ----------
  function viewReady(id) {
    var p = S.posts.find(function (x) { return x.id === id; });
    if (!p) { view.innerHTML = '<p class="empty">Post not found.</p>'; return; }
    var chans = ["fb", "ig"].filter(function (c) { return p[c].on; });
    var cur = viewReady.cur && chans.indexOf(viewReady.cur) >= 0 ? viewReady.cur : (chans.find(function (c) { return !p[c].postedAt; }) || chans[0]);
    viewReady.cur = cur;
    var ch = p[cur], name = cur === "fb" ? "Facebook" : "Instagram";
    var openUrl = cur === "fb" ? "https://www.facebook.com/" : (/iPhone|iPad|Android/.test(navigator.userAgent) ? "instagram://library" : "https://www.instagram.com/");
    view.innerHTML = '<div class="pagehead"><div><h1>Ready to post</h1><div class="muted">' + esc(postTitle(p)) + " · " + esc(fmtWhen(ch.at)) + "</div></div>" +
        '<a class="btn" href="' + BASE + "/posts/" + p.id + '" data-nav>Edit post</a></div>' +
      (chans.length > 1 ? '<div class="ready-tabs">' + chans.map(function (c) { return '<button class="' + c + (c === cur ? " on" : "") + '" data-ch="' + c + '">' + (c === "fb" ? "Facebook" : "Instagram") + (p[c].postedAt ? " ✓" : "") + "</button>"; }).join("") + "</div>" : "") +
      (ch.postedAt ? '<div class="postedbox"><span>✓ Posted to ' + name + " " + esc(fmtWhen(ch.postedAt)) + '</span><button class="btn small" id="unpost">Undo</button></div>' : "") +
      '<h2>1. Photos (' + p.photos.length + ")</h2>" +
      (p.photos.length ? '<div class="bigbtns"><button class="btn primary" id="saveall">' + (navigator.canShare ? "Save photos to my phone" : "Download photos") + "</button></div>" +
        '<div class="ready-photos">' + p.photos.map(function (ph, i) { return '<a href="' + esc(photoDownloadSrc(ph)) + '" target="_blank" rel="noopener"><img src="' + esc(photoSrc(ph)) + '" alt=""><span>' + (i + 1) + "</span></a>"; }).join("") + "</div>" +
        '<p class="muted" style="font-size:.85em">Tip: you can also press and hold a photo to save it.</p>' : '<p class="muted">No photos on this post.</p>') +
      (p.video ? '<p>🎬 <b>Uses a video.</b> ' + esc(p.videoNote || "") + "</p>" : "") +
      "<h2>2. " + name + " text</h2>" +
      (ch.text ? '<div class="ready-text" id="rtext">' + esc(ch.text) + '</div><div class="bigbtns"><button class="btn primary" id="copytext">Copy ' + name + " text</button></div>" : '<p class="muted">No text yet. <a href="' + BASE + "/posts/" + p.id + '" data-nav>Add it</a>.</p>') +
      (cur === "ig" && ch.song ? '<h2>3. Song</h2><div class="chosen-song">' + (ch.song.artwork ? '<img src="' + esc(ch.song.artwork) + '" alt="">' : "🎵") + '<div class="grow"><b>' + esc(ch.song.title) + "</b><br><span class=\"muted\">" + esc(ch.song.artist || "") + '</span></div><button class="btn small" id="copysong">Copy</button></div>' : "") +
      "<h2>" + (cur === "ig" && ch.song ? "4" : "3") + ". Post it</h2>" +
      '<div class="bigbtns"><a class="btn" href="' + openUrl + '" target="_blank" rel="noopener">Open ' + name + "</a>" +
        (ch.postedAt ? "" : '<button class="btn primary" id="markposted">Mark as posted</button>') + "</div>";

    var copy = function (text, what) {
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(what + " copied"); }).catch(function () {
        var ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast(what + " copied");
      });
    };
    view.onclick = function (e) { var b = e.target.closest("[data-ch]"); if (b) { viewReady.cur = b.getAttribute("data-ch"); viewReady(id); } };
    var ct = $("#copytext"); if (ct) ct.onclick = function () { copy(ch.text, name + " text"); };
    var cs = $("#copysong"); if (cs) cs.onclick = function () { copy(ch.song.title + (ch.song.artist ? " – " + ch.song.artist : ""), "Song"); };
    var setPosted = function (posted) {
      api("POST", "/posts/" + p.id + "/posted", { channel: cur, posted: posted }).then(function (d) { upsertPost(d.post); refreshAnimals(); toast(posted ? "Marked as posted 🎉" : "Marked as not posted"); viewReady(id); }).catch(fail);
    };
    var mp = $("#markposted"); if (mp) mp.onclick = function () { setPosted(true); };
    var un = $("#unpost"); if (un) un.onclick = function () { setPosted(false); };
    var sa = $("#saveall");
    if (sa) sa.onclick = function () {
      sa.disabled = true; sa.textContent = "Getting photos…";
      Promise.all(p.photos.map(function (ph, i) {
        return fetch(photoDownloadSrc(ph)).then(function (r) { return r.blob(); }).then(function (b) {
          var ext = (b.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
          return new File([b], (subjectLabel(p).replace(/[^\w]+/g, "-") || "photo") + "-" + (i + 1) + "." + ext, { type: b.type || "image/jpeg" });
        });
      })).then(function (files) {
        if (navigator.canShare && navigator.canShare({ files: files })) return navigator.share({ files: files }).catch(function () {});
        files.forEach(function (f) { var a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); });
      }).catch(fail).then(function () { sa.disabled = false; sa.textContent = navigator.canShare ? "Save photos to my phone" : "Download photos"; });
    };
  }


  // ---------- Calendar ----------
  var HOUR_PX = 48;
  var finePointer = window.matchMedia("(pointer: fine)").matches;
  function isPhone() { return window.innerWidth < 760; }
  function ymd(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function parseYmd(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function addDays(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
  function startOfWeek(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - x.getDay()); return x; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function timeLabel(d) { return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(":00", "").replace(" ", "").toLowerCase(); }

  // One calendar item per post, or one per channel when Facebook and Instagram go out at different times.
  function calItems() {
    var out = [];
    S.posts.forEach(function (p) {
      var t = function (c) { return p[c].at || p[c].postedAt; };
      var on = ["fb", "ig"].filter(function (c) { return p[c].on && p[c].status !== "skipped" && t(c); });
      if (on.length === 2 && t("fb") === t("ig")) out.push({ p: p, chans: on, at: new Date(t("fb")) });
      else on.forEach(function (c) { out.push({ p: p, chans: [c], at: new Date(t(c)) }); });
    });
    out.forEach(function (it, i) {
      it.i = i;
      it.done = it.chans.every(function (c) { return it.p[c].postedAt; });
      it.late = !it.done && it.at < new Date();
    });
    return out.sort(function (a, b) { return a.at - b.at; });
  }
  function itemClass(it) { return "citem" + (it.done ? " done" : it.late ? " late" : it.p.status === "draft" ? "" : " sched") + (finePointer && !it.done ? " drag" : ""); }
  function itemThumb(it) { var ph = it.p.photos[0]; return ph ? '<img src="' + esc(photoSrc(ph)) + '" alt="" loading="lazy">' : ""; }
  function itemBadges(it) { return it.chans.map(function (c) { return '<b class="cdot ' + c + '">' + (c === "fb" ? "FB" : "IG") + "</b>"; }).join(""); }
  function itemChip(it, withTime) {
    return '<div class="' + itemClass(it) + '" data-item="' + it.i + '"' + (finePointer && !it.done ? ' draggable="true"' : "") + ">" + itemThumb(it) +
      '<span class="ctext">' + (withTime ? '<small>' + esc(timeLabel(it.at)) + "</small> " : "") + esc(subjectLabel(it.p)) + "</span>" + itemBadges(it) + (it.done ? '<span class="ccheck">✓</span>' : "") + "</div>";
  }
  function agendaRow(it) {
    return '<div class="arow ' + itemClass(it).replace("citem", "") + '" data-item="' + it.i + '"><div class="atime">' + esc(timeLabel(it.at)) + "</div>" +
      (it.p.photos[0] ? '<img src="' + esc(photoSrc(it.p.photos[0])) + '" alt="" loading="lazy">' : '<div class="noimg">📝</div>') +
      '<div class="grow"><b>' + esc(postTitle(it.p)) + '</b><div class="pmeta">' + itemBadges(it) + " " + (it.done ? '<span class="pill posted">Posted</span>' : it.late ? '<span class="pill overdue">Overdue</span>' : statusPill(it.p)) + "</div></div></div>";
  }

  function viewCalendar(q) {
    var mode = q.get("view") || (isPhone() ? "month" : "week");
    var anchor = parseYmd(q.get("d")) || new Date();
    anchor.setHours(0, 0, 0, 0);
    var sel = parseYmd(q.get("sel")) || (sameDay(anchor, new Date()) || mode !== "month" ? anchor : null);
    var items = calItems();
    var setUrl = function (m, d, s) { go(BASE + "/calendar?view=" + m + "&d=" + ymd(d) + (s ? "&sel=" + ymd(s) : ""), true); };
    var title, from, to;
    if (mode === "month") {
      title = anchor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
      from = startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1));
      to = addDays(startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)), 7);
    } else if (mode === "week") {
      from = startOfWeek(anchor); to = addDays(from, 7);
      var last = addDays(to, -1);
      title = from.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " – " + last.toLocaleDateString("en-US", { month: from.getMonth() === last.getMonth() ? undefined : "short", day: "numeric", year: "numeric" });
    } else {
      from = new Date(anchor); to = addDays(from, 1);
      title = anchor.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    }
    var inRange = items.filter(function (it) { return it.at >= from && it.at < to; });
    var step = function (n) { return mode === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + n, 1) : addDays(anchor, n * (mode === "week" ? 7 : 1)); };

    view.innerHTML = '<div class="calhead"><div class="row"><button class="btn small" id="cprev" aria-label="Previous">‹</button><button class="btn small" id="ctoday">Today</button><button class="btn small" id="cnext" aria-label="Next">›</button>' +
        '<h1 class="caltitle">' + esc(title) + '</h1></div><div class="seg" id="cmode">' + [["month", "Month"], ["week", "Week"], ["day", "Day"]].map(function (x) {
          return '<button data-m="' + x[0] + '" class="' + (mode === x[0] ? "on" : "") + '">' + x[1] + "</button>"; }).join("") + "</div></div>" +
      '<div id="calsync"></div><div id="calbody"></div>' +
      '<p class="muted calhint">' + (finePointer ? "Drag a post to move it. Click an empty time to plan a new post." : "Tap a post to move or open it. Tap + to plan a post on that day.") + "</p>";
    $("#cprev").onclick = function () { setUrl(mode, step(-1)); };
    $("#cnext").onclick = function () { setUrl(mode, step(1)); };
    $("#ctoday").onclick = function () { var t = new Date(); setUrl(mode, t, mode === "month" ? t : null); };
    $("#cmode").onclick = function (e) { var b = e.target.closest("[data-m]"); if (b) setUrl(b.getAttribute("data-m"), sel || anchor); };
    calSyncBanner();

    var body = $("#calbody");
    if (mode === "month") {
      var html = '<div class="month' + (isPhone() ? " compact" : "") + '"><div class="mhead">' + ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(function (d) { return "<div>" + (isPhone() ? d[0] : d) + "</div>"; }).join("") + "</div>";
      for (var d = new Date(from); d < to; d = addDays(d, 1)) {
        var dayItems = inRange.filter(function (it) { return sameDay(it.at, d); });
        var cls = "mday" + (d.getMonth() !== anchor.getMonth() ? " other" : "") + (sameDay(d, new Date()) ? " today" : "") + (sel && sameDay(d, sel) ? " sel" : "");
        html += '<div class="' + cls + '" data-day="' + ymd(d) + '"><div class="mnum">' + d.getDate() + "</div>";
        if (isPhone()) html += '<div class="mdots">' + dayItems.slice(0, 4).map(function (it) { return '<i class="' + (it.done ? "done" : it.late ? "late" : it.chans.length === 2 ? "both" : it.chans[0]) + '"></i>'; }).join("") + "</div>";
        else html += dayItems.slice(0, 3).map(function (it) { return itemChip(it, true); }).join("") + (dayItems.length > 3 ? '<button class="more" data-dayview="' + ymd(d) + '">+' + (dayItems.length - 3) + " more</button>" : "");
        html += "</div>";
      }
      html += "</div>";
      if (isPhone()) {
        var s = sel || anchor, sItems = items.filter(function (it) { return sameDay(it.at, s); });
        html += '<div class="agenda"><div class="aday"><b>' + esc(s.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })) + '</b><a class="btn small" href="' + BASE + "/posts/new?date=" + ymd(s) + '" data-nav>+ Plan post</a></div>' +
          (sItems.map(agendaRow).join("") || '<p class="muted">Nothing planned.</p>') + "</div>";
      }
      body.innerHTML = html;
    } else if (isPhone()) {
      var ah = '<div class="agenda">';
      for (var d2 = new Date(from); d2 < to; d2 = addDays(d2, 1)) {
        var di = inRange.filter(function (it) { return sameDay(it.at, d2); });
        ah += '<div class="aday' + (sameDay(d2, new Date()) ? " today" : "") + '"><b>' + esc(d2.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })) + '</b><a class="btn small" href="' + BASE + "/posts/new?date=" + ymd(d2) + '" data-nav>+</a></div>' +
          (di.map(agendaRow).join("") || (mode === "day" ? '<p class="muted">Nothing planned.</p>' : ""));
      }
      body.innerHTML = ah + "</div>";
    } else {
      var days = [];
      for (var d3 = new Date(from); d3 < to; d3 = addDays(d3, 1)) days.push(new Date(d3));
      var g = '<div class="tgrid" style="--cols:' + days.length + '"><div class="thead"><div></div>' + days.map(function (x) {
        return '<div class="' + (sameDay(x, new Date()) ? "today" : "") + '" data-dayview="' + ymd(x) + '">' + esc(x.toLocaleDateString("en-US", { weekday: "short" })) + " <b>" + x.getDate() + "</b></div>"; }).join("") + '</div><div class="tscroll" id="tscroll"><div class="tbody" style="height:' + 24 * HOUR_PX + 'px">' +
        '<div class="hours">' + Array.from({ length: 24 }, function (_, h) { return '<div style="top:' + h * HOUR_PX + 'px">' + (h ? timeLabel(new Date(2000, 0, 1, h)) : "") + "</div>"; }).join("") + "</div>";
      days.forEach(function (x) {
        var di = inRange.filter(function (it) { return sameDay(it.at, x); });
        var lanes = [];   // side by side when posts overlap
        di.forEach(function (it) {
          var l = 0; while (lanes[l] && lanes[l] > it.at.getTime()) l++;
          lanes[l] = it.at.getTime() + 30 * 60000; it.lane = l;
        });
        var n = Math.max(1, lanes.length);
        g += '<div class="tcol' + (sameDay(x, new Date()) ? " today" : "") + '" data-day="' + ymd(x) + '">' +
          Array.from({ length: 48 }, function (_, k) { return '<div class="slot" data-slot="' + ymd(x) + "T" + ("0" + Math.floor(k / 2)).slice(-2) + ":" + (k % 2 ? "30" : "00") + '"></div>'; }).join("") +
          di.map(function (it) {
            var top = (it.at.getHours() * 60 + it.at.getMinutes()) * HOUR_PX / 60;
            return itemChip(it, true).replace('class="citem', 'style="top:' + top + "px;left:calc(" + (100 * it.lane / n) + "% + 2px);width:calc(" + (100 / n) + '% - 4px)" class="citem timed');
          }).join("") + "</div>";
      });
      body.innerHTML = g + "</div></div></div>";
      var sc = $("#tscroll");
      var first = inRange[0] ? Math.min(inRange[0].at.getHours(), 8) : 8;
      sc.scrollTop = Math.max(0, (first - 1) * HOUR_PX);
    }

    // clicks: open a post, jump to a day, plan a post at a time
    body.onclick = function (e) {
      var it = e.target.closest("[data-item]");
      if (it) return postSheet(items.find(function (x) { return x.i === +it.getAttribute("data-item"); }));
      var dv = e.target.closest("[data-dayview]"); if (dv) return setUrl("day", parseYmd(dv.getAttribute("data-dayview")));
      var slot = e.target.closest("[data-slot]"); if (slot) return go(BASE + "/posts/new?at=" + encodeURIComponent(new Date(slot.getAttribute("data-slot")).toISOString()));
      var day = e.target.closest(".mday");
      if (day) { var dd = parseYmd(day.getAttribute("data-day")); return isPhone() ? setUrl("month", dd.getMonth() === anchor.getMonth() ? anchor : dd, dd) : setUrl("day", dd); }
    };
    if (!finePointer) return;
    // desktop drag and drop
    var dragged = null;
    body.addEventListener("dragstart", function (e) {
      var el = e.target.closest("[data-item]"); if (!el) return;
      dragged = items.find(function (x) { return x.i === +el.getAttribute("data-item"); });
      e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", "post");
      setTimeout(function () { el.classList.add("dragging"); }, 0);
    });
    body.addEventListener("dragend", function () { $$(".dragging, .over", body).forEach(function (x) { x.classList.remove("dragging", "over"); }); });
    var target = function (e) { return e.target.closest("[data-slot]") || e.target.closest(".mday"); };
    body.addEventListener("dragover", function (e) {
      var t = target(e); if (!t || !dragged) return;
      e.preventDefault();
      $$(".over", body).forEach(function (x) { if (x !== t) x.classList.remove("over"); }); t.classList.add("over");
    });
    body.addEventListener("drop", function (e) {
      var t = target(e); if (!t || !dragged) return;
      e.preventDefault();
      var when;
      if (t.hasAttribute("data-slot")) when = new Date(t.getAttribute("data-slot"));
      else { when = parseYmd(t.getAttribute("data-day")); when.setHours(dragged.at.getHours(), dragged.at.getMinutes()); }
      var it = dragged; dragged = null;
      if (when.getTime() !== it.at.getTime()) reschedule(it, when);
    });
  }

  function reschedule(it, when) {
    var body = {};
    it.chans.forEach(function (c) { body[c] = { at: when.toISOString() }; });
    return api("PATCH", "/posts/" + it.p.id, body).then(function (d) {
      upsertPost(d.post); refreshAnimals();
      toast("Moved to " + fmtWhen(when.toISOString()));
      if (location.pathname.indexOf(BASE + "/calendar") === 0) viewCalendar(new URLSearchParams(location.search));
    }).catch(fail);
  }

  // Post details as a sheet (phone) or pop-up (desktop): open, ready to post, or move to a new time.
  function postSheet(it) {
    if (!it) return;
    closeSheet();
    var p = it.p, wrap = document.createElement("div");
    wrap.className = "sheet-wrap";
    wrap.innerHTML = '<div class="sheet" role="dialog" aria-modal="true"><button class="sheet-x" aria-label="Close">×</button>' +
      '<div class="row" style="align-items:flex-start;gap:12px">' + thumbs(p) + '<div class="grow"><b style="font-size:1.1em">' + esc(postTitle(p)) + '</b><div class="pmeta">' + itemBadges(it) + " " +
        (it.done ? '<span class="pill posted">Posted</span>' : it.late ? '<span class="pill overdue">Overdue</span>' : statusPill(p)) + '</div><div class="muted" style="margin-top:4px">' + esc(fmtWhen(it.at.toISOString())) + "</div></div></div>" +
      ((p[it.chans[0]].text || "") ? '<div class="pexcerpt" style="white-space:normal;margin:10px 0">' + esc(p[it.chans[0]].text.slice(0, 220)) + (p[it.chans[0]].text.length > 220 ? "…" : "") + "</div>" : "") +
      (it.done ? "" : '<label class="field" style="margin-top:12px"><span>Move ' + (it.chans.length === 2 ? "this post" : (it.chans[0] === "fb" ? "the Facebook post" : "the Instagram post")) + ' to</span><div class="row"><input type="datetime-local" id="smove" class="grow" value="' + esc(toLocalInput(it.at.toISOString())) + '"><button class="btn primary" id="ssave">Move</button></div></label>') +
      '<div class="bigbtns" style="margin:12px 0 0"><a class="btn" href="' + BASE + "/posts/" + p.id + '" data-nav>Edit post</a><a class="btn primary" href="' + BASE + "/posts/" + p.id + '/ready" data-nav>Ready to post</a></div></div>';
    document.body.appendChild(wrap);
    requestAnimationFrame(function () { wrap.classList.add("open"); });
    wrap.onclick = function (e) { if (e.target === wrap || e.target.closest(".sheet-x") || e.target.closest("a[data-nav]")) closeSheet(); };
    var sv = $("#ssave", wrap);
    if (sv) sv.onclick = function () { var v = $("#smove", wrap).value; if (!v) return; closeSheet(); reschedule(it, new Date(v)); };
  }
  function closeSheet() { $$(".sheet-wrap").forEach(function (w) { w.remove(); }); }
  window.addEventListener("popstate", closeSheet);
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });

  // Calendar sync status line above the calendar
  function calSyncBanner() {
    api("GET", "/calendar").then(function (c) {
      var el = $("#calsync"); if (!el) return;
      if (!c.connected || !c.calendarId) el.innerHTML = '<a class="calsync off" href="' + BASE + '/settings" data-nav>🔗 Connect Google Calendar to copy these posts to your calendar</a>';
      else if (c.lastError) el.innerHTML = '<a class="calsync bad" href="' + BASE + '/settings" data-nav>⚠️ Google Calendar sync needs attention</a>';
      else el.innerHTML = '<a class="calsync ok" href="' + BASE + '/settings" data-nav>✓ Syncing to Google Calendar: ' + esc(c.calendarName || "") + "</a>";
    }).catch(function () {});
  }

  // ---------- Settings ----------
  function viewSettings(q) {
    var note = { connected: "Google Calendar connected. Now choose which calendar to use.", noaccess: "Google didn't give calendar access. Try again and tick the calendar boxes.", failed: "Couldn't connect Google Calendar. Please try again.", cancelled: "Calendar connection cancelled." }[q.get("calendar")];
    if (note) { toast(note); history.replaceState(null, "", BASE + "/settings"); }
    view.innerHTML = '<div class="pagehead"><div><h1>Settings</h1><div class="muted">Signed in as ' + esc(S.me.email) + '</div></div></div><div class="panel" id="gcal"><h3>🗓️ Google Calendar</h3><p class="muted">Loading…</p></div><div class="panel" id="gptbox"><h3>🤖 ChatGPT</h3><p class="muted">Loading…</p></div>' +
      '<div class="panel"><h3>About</h3><p class="muted" style="margin:0">RR Social Planner · <a href="' + BASE + '/privacy" target="_blank">Privacy</a> · <a href="' + BASE + '/auth/logout">Sign out</a></p></div>';
    gptPanel();
    var box = $("#gcal");
    var draw = function (c) {
      if (!c.connected) {
        box.innerHTML = '<h3>🗓️ Google Calendar</h3><p>Copy every planned post to your social media calendar, and get a "needs a post" reminder there every Monday.</p>' +
          '<ol class="steps"><li>Tap <b>Connect</b> and choose <b>the Google account that owns the calendar</b>.</li><li>Google will say <i>"Google hasn\'t verified this app."</i> Tap <b>Advanced</b>, then <b>Go to RR Social Planner</b>. (It\'s our own private app.)</li><li>Tick <b>both</b> calendar boxes and tap <b>Continue</b>.</li></ol>' +
          '<a class="btn primary" href="' + BASE + '/auth/calendar">Connect Google Calendar</a>';
        return;
      }
      if (!c.calendarId) {
        box.innerHTML = '<h3>🗓️ Google Calendar</h3><p>Connected as <b>' + esc(c.email) + '</b>. Which calendar should posts go on?</p><div class="row"><select id="calpick" class="grow"><option>Loading calendars…</option></select><button class="btn primary" id="calsave" disabled>Use this calendar</button></div>' +
          '<p style="margin-top:14px"><button class="btn small danger" id="caldisc">Disconnect</button></p>';
        api("GET", "/calendar/calendars").then(function (d) {
          var cals = d.calendars.filter(function (x) { return !x.primary; }).concat(d.calendars.filter(function (x) { return x.primary; }));
          $("#calpick").innerHTML = '<option value="">Choose a calendar…</option>' + cals.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name + (x.primary ? " (main calendar)" : "")) + "</option>"; }).join("");
          $("#calpick").onchange = function () { $("#calsave").disabled = !this.value; };
          $("#calsave").onclick = function () {
            var sel = $("#calpick"), id = sel.value; if (!id) return;
            this.disabled = true; this.textContent = "Saving…";
            api("POST", "/calendar", { calendarId: id, calendarName: sel.options[sel.selectedIndex].text.replace(" (main calendar)", "") }).then(function (c2) { draw(c2); syncAll(); }).catch(fail);
          };
        }).catch(function (e) { $("#calpick").innerHTML = "<option>" + esc(e.message) + "</option>"; });
      } else {
        box.innerHTML = '<h3>🗓️ Google Calendar <span class="pill posted">Connected</span></h3>' +
          '<p>Posts go on <b>' + esc(c.calendarName) + '</b> (' + esc(c.email) + "). Each planned post appears at its time with a reminder, and moves when you reschedule it. Changes only go one way: from the planner to the calendar.</p>" +
          (c.lastError ? '<p class="warnbox">⚠️ ' + esc(c.lastError.message) + "</p>" : "") +
          '<p class="muted">Weekly nudge: every Monday morning a "Needs a post" event lists available animals with nothing planned.' + (c.lastNudge ? " Last one: " + esc(fmtWhen(c.lastNudge)) + "." : "") + "</p>" +
          '<div class="row"><button class="btn" id="calsync2">Sync now</button><button class="btn" id="calnudge">Send this week\'s nudge now</button><button class="btn" id="calchange">Change calendar</button>' +
          (c.lastError ? '<a class="btn primary" href="' + BASE + '/auth/calendar">Reconnect</a>' : "") + '<button class="btn danger" id="caldisc">Disconnect</button></div>';
        $("#calsync2").onclick = function () { syncAll(); };
        $("#calnudge").onclick = function () { var b = this; b.disabled = true; api("POST", "/calendar/nudge").then(function (r) { toast("Added to your calendar: " + r.summary); load(); }).catch(fail).then(function () { b.disabled = false; }); };
        $("#calchange").onclick = function () { draw(Object.assign({}, c, { calendarId: null })); };
      }
      var dc = $("#caldisc");
      if (dc) dc.onclick = function () {
        if (!confirm("Disconnect Google Calendar? Events already on the calendar stay there; new changes won't be copied.")) return;
        api("DELETE", "/calendar").then(function (c2) { toast("Google Calendar disconnected"); draw(c2); }).catch(fail);
      };
    };
    var syncAll = function () {
      toast("Syncing posts to Google Calendar…");
      var loop = function (n) {
        return api("POST", "/calendar/sync").then(function (r) { return r.remaining > 0 && n < 20 ? loop(n + 1) : r; });
      };
      loop(0).then(function () { toast("Calendar is up to date ✓"); load(); }).catch(function (e) { fail(e); load(); });
    };
    var load = function () { api("GET", "/calendar").then(draw).catch(function (e) { box.innerHTML = '<h3>🗓️ Google Calendar</h3><p class="warnbox">' + esc(e.message) + "</p>"; }); };
    load();
  }

  // ---------- ChatGPT (Settings) ----------
  var GPT_NAME = "RR Post Planner";
  var GPT_DESC = "Writes and schedules Redemption Rescue's Facebook and Instagram posts in the RR Social Planner.";
  var GPT_INSTRUCTIONS = [
    "You help Eric at Redemption Rescue, a dog and cat rescue in Indiana, write and plan social media posts. You are connected to the RR Social Planner through actions.",
    "",
    "Before writing about an animal, call getAnimal to read their real bio and details. Never invent facts about an animal; if something isn't in the bio, leave it out or ask.",
    "To decide who to feature, call whoNeedsAPost: animals with nothing planned and the most days since their last post come first. listAnimals shows everyone with days since their last post.",
    "",
    "Each post has a Facebook part and an Instagram part. They usually use the same photos and go out at the same time, but the text is different: Facebook can be longer and conversational; Instagram is a shorter caption with relevant hashtags (no more than 30). Suggest an Instagram song when it fits.",
    "",
    "Only call createPost or updatePost after Eric has agreed to the text and the time, or clearly asks you to schedule it. Confirm back what you scheduled: animal, channels, day and time, and the planner link.",
    "Times are Indiana time (America/Indiana/Indianapolis). Send scheduledAt like 2027-01-07T09:00. Use the 'now' value in responses to work out dates like 'tomorrow' or 'Thursday'.",
    "Photos: getAnimal lists each photo with a photoId. Pass photoIds in the order they should appear; if Eric doesn't choose, leave photoIds out and the first three photos are used.",
    "To change an existing post (new time, edited text), use listPosts or getPost to find it, then updatePost with only what changes.",
    "You can't delete posts or mark them as posted; Eric does that in the planner.",
    "",
    "Voice: warm, upbeat, a little playful, never guilt-tripping. Encourage adopting, fostering, sharing and donating. Adoption details live at https://redemptionrescueinc.com/adopt (each animal's adoptPage link goes straight to them)."
  ].join("\n");

  function gptPanel() {
    var box = $("#gptbox"); if (!box) return;
    var schemaUrl = location.origin + BASE + "/gpt/openapi.json", privacyUrl = location.origin + BASE + "/privacy";
    var copyRow = function (label, value, big) {
      return '<div class="copyrow"><div class="copylabel">' + esc(label) + "</div>" + (big ? '<textarea readonly rows="6">' + esc(value) + "</textarea>" : '<input type="text" readonly value="' + esc(value) + '">') +
        '<button class="btn small" data-copy="' + esc(value) + '">Copy</button></div>';
    };
    var steps = function (key) {
      return '<ol class="steps gptsteps">' +
        "<li>On a computer, go to <b>chatgpt.com</b> → <b>GPTs</b> (left menu) → <b>+ Create</b>, then click the <b>Configure</b> tab.</li>" +
        "<li>Fill in:" + copyRow("Name", GPT_NAME) + copyRow("Description", GPT_DESC) + copyRow("Instructions", GPT_INSTRUCTIONS, true) +
          "Under <b>Capabilities</b>, you can untick <i>Image generation</i> and <i>Code interpreter</i>.</li>" +
        "<li>At the bottom, click <b>Create new action</b>. Click <b>Import from URL</b>, paste this, and click <b>Import</b>:" + copyRow("Schema URL", schemaUrl) + "</li>" +
        "<li>Still in the action, click <b>Authentication</b> (the gear) → choose <b>API Key</b> → Auth Type <b>Bearer</b> → paste the key → <b>Save</b>." +
          (key ? copyRow("Your key (shown once)", key) : '<div class="muted">Use the key you saved when you created it. Lost it? Click <b>Replace key</b> below and paste the new one.</div>') + "</li>" +
        "<li>In <b>Privacy policy</b>, paste:" + copyRow("Privacy policy", privacyUrl) + "</li>" +
        "<li>Click <b>Create</b> (top right) → <b>Only me</b> → <b>Save</b>. It's in your GPT list on the website and the phone app.</li>" +
        '<li>Test it: open the GPT and ask <i>"Who needs a post this week?"</i> The first time, ChatGPT asks to talk to animals.redemptionrescueinc.com — click <b>Always allow</b>.</li></ol>';
    };
    var draw = function (st, key) {
      if (!st.exists) {
        box.innerHTML = '<h3>🤖 ChatGPT</h3><p>Let a private ChatGPT assistant read your animals and posts and schedule posts you write together. Its posts are marked <span class="pill">ChatGPT</span> so you can review them. It can\'t delete posts or mark them posted.</p>' +
          '<button class="btn primary" id="gptcreate">Create ChatGPT key</button>';
      } else {
        box.innerHTML = '<h3>🤖 ChatGPT <span class="pill posted">Key active</span></h3>' +
          (key ? '<p class="warnbox" style="background:#fff4d6;color:#8a5a00">Copy your key now and paste it into ChatGPT (step 4). For safety it won\'t be shown again.</p>' : "") +
          '<p class="muted">Key created ' + esc(fmtWhen(st.createdAt)) + (st.lastUsed ? " · last used by ChatGPT " + esc(fmtWhen(st.lastUsed)) : " · not used yet") + "</p>" +
          (key ? steps(key) : '<details><summary class="btn small" style="display:inline-flex">Show setup steps</summary>' + steps(null) + "</details>") +
          '<div class="row" style="margin-top:12px"><button class="btn" id="gptreplace">Replace key</button><button class="btn danger" id="gptremove">Turn off ChatGPT access</button></div>';
      }
      var c = $("#gptcreate"); if (c) c.onclick = function () { c.disabled = true; api("POST", "/gpt-key").then(function (d) { draw(d.status, d.key); }).catch(fail); };
      var r = $("#gptreplace"); if (r) r.onclick = function () { if (!confirm("Make a new key? The old one stops working, so you'll paste the new one into ChatGPT.")) return; api("POST", "/gpt-key").then(function (d) { draw(d.status, d.key); }).catch(fail); };
      var x = $("#gptremove"); if (x) x.onclick = function () { if (!confirm("Turn off ChatGPT access? The GPT won't be able to read or schedule posts until you create a new key.")) return; api("DELETE", "/gpt-key").then(function (d) { toast("ChatGPT access turned off"); draw(d); }).catch(fail); };
    };
    box.onclick = function (e) {
      var b = e.target.closest("[data-copy]"); if (!b) return;
      var v = b.getAttribute("data-copy");
      (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(function () { toast("Copied"); }).catch(function () { var t = b.previousElementSibling; t.select(); document.execCommand("copy"); toast("Copied"); });
    };
    api("GET", "/gpt-key").then(function (st) { draw(st); }).catch(function (e) { box.innerHTML = '<h3>🤖 ChatGPT</h3><p class="warnbox">' + esc(e.message) + "</p>"; });
  }

  // ---------- start ----------
  loadAll().then(route).catch(function (e) { view.innerHTML = '<p class="empty">Couldn\'t load the planner: ' + esc(e.message) + "</p>"; });
})();
