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
    var tab = p === "/" ? "posts" : p.indexOf("/animals") === 0 ? "animals" : p === "/needs" ? "needs" : p === "/posts/new" ? "new" : "";
    $$("[data-tab]").forEach(function (a) { a.classList.toggle("on", a.getAttribute("data-tab") === tab); });
    window.scrollTo(0, 0);
    if (p === "/") return viewPosts();
    if (p === "/animals") return viewAnimals();
    if (p === "/needs") return viewNeeds();
    if ((m = p.match(/^\/animals\/([^/]+)$/))) return viewAnimal(decodeURIComponent(m[1]));
    if (p === "/posts/new") return viewEditor(null, { animal: q.get("animal"), date: q.get("date") });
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

  // ---------- start ----------
  loadAll().then(route).catch(function (e) { view.innerHTML = '<p class="empty">Couldn\'t load the planner: ' + esc(e.message) + "</p>"; });
})();
