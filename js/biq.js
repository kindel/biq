(function () {
  var cfg = window.BIQ || {};
  var questionsUrl = cfg.questions || "/data/questions.json";
  var examplesPage = cfg.examplesPage || "examples.html";

  function track(name, params) {
    if (typeof window.gtag !== "function") return;
    var clean = {};
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v == null || v === "") return;
      if (typeof v === "string" && v.length > 100) v = v.slice(0, 97) + "...";
      clean[k] = v;
    });
    window.gtag("event", name, clean);
  }

  function kld(name, params) {
    if (typeof window.kldTrack !== "function") return;
    window.kldTrack(name, params);
  }

  function examplesHref(principle, question, level, qid) {
    // Resolve against the current document, not the origin root, so a relative
    // examplesPage still works when the site is served from a subdirectory.
    var u = new URL(examplesPage, document.baseURI || window.location.href);
    if (principle) u.searchParams.set("p", principle);
    if (question) u.searchParams.set("q", question);
    u.searchParams.set("l", level);
    if (currentCompany && currentCompany.id) u.searchParams.set("c", currentCompany.id);
    if (qid) u.searchParams.set("qid", qid);
    if (u.origin !== window.location.origin) return u.href;
    return u.pathname + u.search;
  }

  var input = document.getElementById("bhiq-input");
  var chips = document.getElementById("bhiq-chips");
  var results = document.getElementById("bhiq-results");
  if (!input || !chips || !results) return;

  kld("app_view", { app: "biq" });

  var lpSelect = null;
  var LEVELS = ["junior", "senior", "exec"];
  var LEVEL_KEY = "bhiq-level";
  var companies = [];
  var currentCompany = null;
  var bankDefault = "";

  function validLevel(v) {
    v = String(v || "").toLowerCase();
    if (v === "manager") v = "senior";
    return LEVELS.indexOf(v) !== -1 ? v : "senior";
  }

  function getLevel() {
    try {
      return validLevel(sessionStorage.getItem(LEVEL_KEY));
    } catch (e) {
      return "senior";
    }
  }

  function setLevel(v) {
    v = validLevel(v);
    try {
      sessionStorage.setItem(LEVEL_KEY, v);
    } catch (e) {}
    return v;
  }

  function normalizeBank(bank) {
    if (bank && bank.companies && bank.companies.length) return bank.companies;
    return [{
      id: "amazon",
      name: "Amazon",
      set: "Leadership Principles",
      principles: (bank && bank.principles) || []
    }];
  }

  function companyById(id) {
    id = String(id || "").toLowerCase();
    for (var i = 0; i < companies.length; i++) {
      if (companies[i].id === id) return companies[i];
    }
    return companies[0] || null;
  }

  function urlCompany() {
    try {
      return new URL(window.location.href).searchParams.get("c") || "";
    } catch (e) {
      return "";
    }
  }

  function defaultCompanyId() {
    if (bankDefault && companyById(bankDefault)) return companyById(bankDefault).id;
    return (companies[0] && companies[0].id) || "";
  }

  function getCompanyId() {
    var fromUrl = urlCompany();
    if (fromUrl && companyById(fromUrl)) return companyById(fromUrl).id;
    return defaultCompanyId();
  }

  function setCompany(id) {
    // The URL is the only carrier of company state: getCompanyId() reads ?c
    // and nothing else, so nothing is stored that could go stale and
    // override it.
    currentCompany = companyById(id) || companies[0];
    try {
      var u = new URL(window.location.href);
      if (currentCompany.id === defaultCompanyId()) u.searchParams.delete("c");
      else u.searchParams.set("c", currentCompany.id);
      window.history.replaceState({}, "", u.pathname + u.search + u.hash);
    } catch (e) {}
    return currentCompany;
  }

  function principles() {
    return (currentCompany && currentCompany.principles) || [];
  }

  // The question list is a fixed bank. A later company inherits those
  // questions through shared facets. facetQuestions adds specific existing
  // questions, and any questions written for that facet, without copying
  // text onto another principle. Empty questions on a faceted principle
  // is the correct stored form.
  function attachFacetQuestions(list, facetQuestions) {
    var donor = {};
    var byId = {};
    list.forEach(function (c) {
      (c.principles || []).forEach(function (p) {
        var qs = p.questions || [];
        qs.forEach(function (q) {
          if (q.id && !byId[q.id]) byId[q.id] = q;
        });
        if (!qs.length) return;
        (p.facets || []).forEach(function (f) {
          if (!donor[f]) donor[f] = qs;
        });
      });
    });
    function mapped(facet) {
      var spec = facetQuestions && facetQuestions[facet];
      if (!spec) return [];
      var ids = Array.isArray(spec) ? spec : (spec.ids || []);
      var authored = Array.isArray(spec) ? [] : (spec.authored || []);
      var out = [];
      var seen = {};
      ids.forEach(function (id) {
        var q = byId[id];
        if (!q || seen[id]) return;
        seen[id] = true;
        out.push(q);
      });
      authored.forEach(function (q) {
        if (!q || !q.text) return;
        var k = q.id || q.text;
        if (seen[k]) return;
        seen[k] = true;
        out.push(q);
      });
      return out;
    }
    function add(out, seen, qs) {
      (qs || []).forEach(function (q) {
        var k = q.id || q.text;
        if (seen[k]) return;
        seen[k] = true;
        out.push(q);
      });
    }
    list.forEach(function (c) {
      (c.principles || []).forEach(function (p) {
        if ((p.questions || []).length) return;
        var seen = {};
        var out = [];
        (p.facets || []).forEach(function (f) {
          add(out, seen, donor[f]);
          add(out, seen, mapped(f));
        });
        p.questions = out;
      });
    });
  }

  function hasExamples() {
    var list = principles();
    for (var i = 0; i < list.length; i++) {
      var qs = list[i].questions || [];
      for (var j = 0; j < qs.length; j++) {
        if (qs[j].id) return true;
      }
    }
    return false;
  }

  function kindLabel() {
    return (currentCompany && currentCompany.item) || "Principle";
  }

  function selectLabel() {
    return kindLabel();
  }

  // Further reading is the company catalog (`blog` on the shell), synced from
  // principles data/teaching/<company>/index.json. Only https links render.
  function httpsUrl(url) {
    return /^https:\/\/[^\s<>"'\\]+$/.test(url);
  }

  function readingItems(company) {
    var raw = (company && company.blog) || [];
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i] || {};
      var title = String(item.title || "").trim();
      var url = String(item.url || "").trim();
      var note = String(item.note || "").trim();
      if (!title || !note || !httpsUrl(url)) continue;
      out.push({ title: title, url: url, note: note });
    }
    return out;
  }

  function renderReading(host, items) {
    host.innerHTML = "";
    if (!items.length) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    var label = document.createElement("p");
    label.className = "bhiq-further-label";
    label.id = "bhiq-further-label";
    label.textContent = "Further reading";
    host.appendChild(label);
    host.setAttribute("aria-labelledby", "bhiq-further-label");
    var ul = document.createElement("ul");
    items.forEach(function (item) {
      var li = document.createElement("li");
      var a = document.createElement("a");
      a.href = item.url;
      a.rel = "noopener noreferrer";
      a.textContent = item.title;
      li.appendChild(a);
      var note = document.createElement("span");
      note.className = "bhiq-further-note";
      note.textContent = item.note;
      li.appendChild(note);
      ul.appendChild(li);
    });
    host.appendChild(ul);
  }

  // Place Further reading after the principle picker (the chips), or after
  // the back link or preamble when that shell has no chips. An older host
  // may already have the node inside the company view; move that node so
  // it is not left between the company and principle pickers.
  function ensureReadingHost(pre) {
    var host = document.getElementById("bhiq-further-reading");
    if (!host) {
      host = document.createElement("section");
      host.id = "bhiq-further-reading";
      host.className = "bhiq-further";
      host.hidden = true;
    }
    var chips = document.getElementById("bhiq-chips");
    var back = document.getElementById("bhiq-back");
    var anchor = chips && chips.parentNode ? chips
      : back && back.parentNode ? back
      : (pre && pre.parentNode ? pre : document.getElementById("bhiq-company"));
    if (!anchor || !anchor.parentNode) return host.parentNode ? host : null;
    if (anchor.nextSibling !== host) {
      anchor.parentNode.insertBefore(host, anchor.nextSibling);
    }
    return host;
  }

  // Emphasis and bare http(s) URLs. Escape first so a preamble cannot inject markup.
  function renderPreamble(md) {
    var s = String(md || "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    s = s.replace(/https?:\/\/[^\s<]+/g, function (url) {
      var trimmed = url.replace(/[.,;:!?)]+$/, "");
      var punct = url.slice(trimmed.length);
      return '<a href="' + trimmed + '" rel="noopener noreferrer">' + trimmed + "</a>" + punct;
    });
    return s;
  }

  function emptyHint() {
    return "Type a name, or pick one from the dropdown.";
  }

  function missHint() {
    return "No match for that. Try a name or a short form.";
  }

  function placeholderFor() {
    var list = principles();
    var names = [];
    for (var i = 0; i < list.length && names.length < 3; i++) names.push(list[i].name);
    return names.join(", ") || "Name or short form";
  }

  // Company tiles: a radio group, one tile always checked. The default set
  // gets the universal tile first. Logos come from LOGO_BASE + LOGOS[id]; a
  // company without an entry gets a name-only tile.
  var LOGO_BASE = cfg.logoBase || "css/logos/";
  var LOGOS = cfg.logos || {
    amazon: "amazon.svg",
    arm: "arm.svg",
    "blue-origin": "blue-origin.svg",
    coupang: "coupang.svg",
    dawn: "dawn.png",
    "delivery-hero": "delivery-hero.svg",
    gitlab: "gitlab.svg",
    medtronic: "medtronic.svg",
    toyota: "toyota.svg"
  };

  function companyGroup() {
    var el = document.getElementById("bhiq-company");
    if (!el) return null;
    // An older host shell still ships the dropdown. Swap it for the tile group.
    if (el.tagName === "SELECT") {
      var div = document.createElement("div");
      div.id = "bhiq-company";
      var lab = el.getAttribute("aria-labelledby");
      if (lab) div.setAttribute("aria-labelledby", lab);
      el.parentNode.replaceChild(div, el);
      el = div;
      // A label can only name a form control. aria-labelledby names the group.
      var oldLabel = document.querySelector('label[for="bhiq-company"]');
      if (oldLabel) oldLabel.removeAttribute("for");
    }
    return el;
  }

  function companyTiles() {
    var group = document.getElementById("bhiq-company");
    if (!group) return [];
    return Array.prototype.slice.call(group.querySelectorAll("[data-company]"));
  }

  function fillCompanySelect() {
    var group = companyGroup();
    if (!group) return;
    var def = defaultCompanyId();
    var universal = group.getAttribute("data-universal-label") || "Universal principles";
    group.className = "bhiq-tiles";
    group.setAttribute("role", "radiogroup");
    group.setAttribute("data-default", def);
    group.innerHTML = "";
    for (var i = 0; i < companies.length; i++) {
      var c = companies[i];
      // Only the generic set is universal. A legacy bank's synthesized
      // Amazon default keeps its own name and logo.
      var isDef = c.id === def && c.id === "generic";
      var logo = isDef ? "" : (LOGOS[c.id] || "");
      var label = isDef ? universal : c.name;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "bhiq-tile" + (isDef ? " bhiq-tile--universal" : "") + (!isDef && !logo ? " bhiq-tile--name" : "");
      b.setAttribute("role", "radio");
      b.setAttribute("data-company", c.id);
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-checked", "false");
      b.tabIndex = -1;
      if (logo) {
        var box = document.createElement("span");
        box.className = "bhiq-tile-logo";
        var img = document.createElement("img");
        img.src = LOGO_BASE + logo;
        img.alt = c.name + " logo";
        box.appendChild(img);
        b.appendChild(box);
      }
      var name = document.createElement("span");
      name.className = "bhiq-tile-name";
      name.textContent = label;
      b.appendChild(name);
      group.appendChild(b);
    }
  }

  function syncCompanySelect() {
    companyTiles().forEach(function (t) {
      var on = !!currentCompany && t.getAttribute("data-company") === currentCompany.id;
      t.setAttribute("aria-checked", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
    });
    var back = document.getElementById("bhiq-back");
    if (back) back.hidden = !currentCompany || currentCompany.id === defaultCompanyId();
    if (input) input.setAttribute("placeholder", placeholderFor());
    var pre = document.getElementById("bhiq-set-preamble");
    if (!pre) {
      var companySel = document.getElementById("bhiq-company");
      if (companySel && companySel.parentNode) {
        pre = document.createElement("p");
        pre.id = "bhiq-set-preamble";
        pre.className = "bhiq-set-preamble";
        pre.hidden = true;
        companySel.parentNode.insertBefore(pre, companySel.nextSibling);
      }
    }
    if (pre) {
      var text = currentCompany && currentCompany.preamble;
      if (text) {
        pre.hidden = false;
        pre.innerHTML = renderPreamble(text);
      } else {
        pre.hidden = true;
        pre.textContent = "";
      }
    }
    var reading = ensureReadingHost(pre);
    if (reading) renderReading(reading, readingItems(currentCompany));
    var chipsEl = document.getElementById("bhiq-chips");
    if (chipsEl) chipsEl.setAttribute("aria-label", currentCompany && currentCompany.set ? currentCompany.set : "Principles");
    var inputLabel = document.getElementById("bhiq-input-label");
    if (inputLabel) inputLabel.textContent = kindLabel();
    var levelBlock = document.getElementById("bhiq-level-block");
    if (levelBlock) levelBlock.hidden = !hasExamples();
  }

  function applyCompany(id, rerender) {
    setCompany(id);
    syncCompanySelect();
    if (!rerender) return;
    if (input) input.value = "";
    renderSelects(principles());
    renderResults([], "");
  }

  function bindCompany() {
    fillCompanySelect();
    syncCompanySelect();
    var tiles = companyTiles();
    function choose(id) {
      var prev = currentCompany ? currentCompany.id : "";
      if (!id) id = defaultCompanyId();
      if (id === prev) return;
      applyCompany(id, true);
      // Same payload the dropdown sent: an empty value for the default set.
      track("biq_company", { biq_company: id === defaultCompanyId() ? "" : id, biq_page: "bank" });
      if (currentCompany && currentCompany.id && currentCompany.id !== prev) {
        kld("kld_company", {
          app: "biq",
          company: currentCompany.id,
          previous_company: prev,
          source: "picker"
        });
      }
    }
    tiles.forEach(function (t, i) {
      t.addEventListener("click", function () {
        choose(t.getAttribute("data-company"));
      });
      // Radio group keys: arrows move and select, Home and End jump.
      t.addEventListener("keydown", function (e) {
        var n = -1;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % tiles.length;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + tiles.length) % tiles.length;
        else if (e.key === "Home") n = 0;
        else if (e.key === "End") n = tiles.length - 1;
        if (n < 0) return;
        e.preventDefault();
        tiles[n].focus();
        choose(tiles[n].getAttribute("data-company"));
      });
    });
  }

  function syncLevelRadios() {
    var current = getLevel();
    var inputs = document.querySelectorAll('input[name="bhiq-level"]');
    for (var i = 0; i < inputs.length; i++) {
      inputs[i].checked = inputs[i].value === current;
      var lab = inputs[i].parentElement;
      if (lab && lab.tagName === "LABEL") {
        if (inputs[i].checked) lab.classList.add("is-on");
        else lab.classList.remove("is-on");
      }
    }
  }

  function rewriteExampleLinks() {
    var level = getLevel();
    var links = results.querySelectorAll(".bhiq-examples-btn");
    for (var i = 0; i < links.length; i++) {
      try {
        var u = new URL(links[i].href, document.baseURI || window.location.href);
        var q = u.searchParams.get("q") || "";
        var pr = u.searchParams.get("p") || "";
        var qid = u.searchParams.get("qid") || "";
        links[i].href = examplesHref(pr, q, level, qid);
      } catch (e) {}
    }
  }

  function bindLevel() {
    syncLevelRadios();
    var inputs = document.querySelectorAll('input[name="bhiq-level"]');
    for (var i = 0; i < inputs.length; i++) {
      inputs[i].addEventListener("change", function () {
        if (!this.checked) return;
        setLevel(this.value);
        syncLevelRadios();
        rewriteExampleLinks();
        track("biq_level", { biq_level: this.value, biq_page: "bank" });
      });
    }
  }

  function norm(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // "i&s" and "d&c" normalise to "i and s" and "d and c", so an unfiltered
  // "and" would drag in every principle whose name contains one.
  var STOP = { and: true, the: true };

  function words(s) {
    return s.split(" ").filter(function (t) { return t.length > 2 && !STOP[t]; });
  }

  // True when a and b differ by at most one insert, delete, or substitution.
  function oneEditApart(a, b) {
    var la = a.length;
    var lb = b.length;
    if (Math.abs(la - lb) > 1) return false;
    var i = 0;
    var j = 0;
    var edits = 0;
    while (i < la && j < lb) {
      if (a.charAt(i) === b.charAt(j)) {
        i++;
        j++;
        continue;
      }
      if (++edits > 1) return false;
      if (la > lb) i++;
      else if (lb > la) j++;
      else {
        i++;
        j++;
      }
    }
    return edits + (la - i) + (lb - j) <= 1;
  }

  // Near miss: the same word in a different form (originality / original,
  // mentoring / mentor) or one typo away. Compared word to word, so a long
  // shared prefix cannot be borrowed from a neighbouring word.
  function nearWord(a, b) {
    if (a === b) return true;
    var shared = 0;
    var min = Math.min(a.length, b.length);
    while (shared < min && a.charAt(shared) === b.charAt(shared)) shared++;
    if (shared >= 5) return true;
    // Same stem, and what is left of both is short enough to be an ending:
    // works / working, which neither the prefix nor the typo rule catches.
    if (shared >= 4 && (shared === min ||
        (a.length - shared <= 3 && b.length - shared <= 3))) return true;
    return min >= 6 && oneEditApart(a, b);
  }

  function matches(principle, query) {
    if (!query) return false;
    // A query that is only stop words matches nothing. This prevents "the"
    // from matching aliases like "the mission" via substring.
    var queryWords = query.split(" ").filter(function (t) { return t.length > 0; });
    if (queryWords.length && queryWords.every(function (t) { return STOP[t]; })) return false;
    var names = [principle.name].concat(principle.aliases || []).map(norm);
    if (names.indexOf(query) !== -1) return true;
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      if (!n || n.length <= 3) continue;
      // A query too short to be a word is an abbreviation or a half-typed
      // one, so anchor it. Otherwise "co" reaches into "redu[ce co]mplexity".
      var at = n.indexOf(query);
      if (at === 0 || (at > 0 && query.length >= 4)) return true;
      if (query.length >= 4 && query.indexOf(n) !== -1) return true;
    }
    var tokens = words(query);
    if (!tokens.length) return false;
    return names.some(function (n) {
      if (!n || n.length <= 3) return false;
      var nameWords = words(n);
      return tokens.every(function (t) {
        if (n.indexOf(t) !== -1) return true;
        return nameWords.some(function (w) { return nearWord(t, w); });
      });
    });
  }

  function fillSelect(sel, placeholder, items) {
    sel.innerHTML = "";
    var opt0 = document.createElement("option");
    opt0.value = "";
    opt0.textContent = placeholder;
    sel.appendChild(opt0);
    items.forEach(function (p) {
      var o = document.createElement("option");
      o.value = p.name;
      o.textContent = p.name;
      sel.appendChild(o);
    });
  }

  function markPlaceholder(sel) {
    if (!sel) return;
    if (sel.value) sel.classList.remove("is-placeholder");
    else sel.classList.add("is-placeholder");
  }

  function findExact(items, raw) {
    var n = norm(raw);
    if (!n) return null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].name === raw || norm(items[i].name) === n) return items[i];
    }
    return null;
  }

  function syncSelects(principles) {
    if (!lpSelect) return;
    var raw = String(input.value || "").trim();
    if (!raw) {
      lpSelect.value = "";
      markPlaceholder(lpSelect);
      return;
    }
    var hit = findExact(principles, raw);
    lpSelect.value = hit ? hit.name : "";
    markPlaceholder(lpSelect);
  }

  function renderSelects(principles) {
    chips.innerHTML = "";

    var wrap = document.createElement("div");
    wrap.className = "bhiq-selects";

    lpSelect = document.createElement("select");
    lpSelect.id = "bhiq-lp";
    lpSelect.className = "bhiq-select is-placeholder";
    lpSelect.setAttribute("aria-label", selectLabel());
    fillSelect(lpSelect, selectLabel(), principles);

    lpSelect.addEventListener("change", function () {
      if (!lpSelect.value) {
        markPlaceholder(lpSelect);
        return;
      }
      markPlaceholder(lpSelect);
      input.value = lpSelect.value;
      input.dispatchEvent(new Event("input"));
      input.focus();
    });

    wrap.appendChild(lpSelect);
    chips.appendChild(wrap);
  }

  function renderResults(hits, query) {
    results.innerHTML = "";
    if (!query) {
      results.innerHTML = '<p class="bhiq-empty">' + emptyHint() + "</p>";
      return;
    }
    if (!hits.length) {
      results.innerHTML = '<p class="bhiq-empty">' + missHint() + "</p>";
      return;
    }
    var level = getLevel();
    hits.forEach(function (p) {
      var section = document.createElement("section");
      section.className = "bhiq-group";
      var k = document.createElement("p");
      k.className = "bhiq-kind";
      k.textContent = kindLabel();
      var h2 = document.createElement("h2");
      h2.textContent = p.name;
      var count = document.createElement("p");
      count.className = "bhiq-count";
      count.textContent = p.questions.length + " question" + (p.questions.length === 1 ? "" : "s");
      var ol = document.createElement("ol");
      p.questions.forEach(function (q) {
        var li = document.createElement("li");
        var row = document.createElement("div");
        row.className = "bhiq-qrow";
        var text = document.createElement("div");
        text.className = "bhiq-qtext";
        text.appendChild(document.createTextNode(q.text));
        if (q.manager) {
          var tag = document.createElement("span");
          tag.className = "bhiq-manager";
          tag.textContent = "Manager";
          text.appendChild(tag);
        }
        row.appendChild(text);
        if (q.id) {
          var ex = document.createElement("a");
          ex.className = "bhiq-examples-btn";
          ex.textContent = "Examples";
          ex.href = examplesHref(p.name, q.text, level, q.id);
          row.appendChild(ex);
        }
        li.appendChild(row);
        ol.appendChild(li);
      });
      section.appendChild(k);
      section.appendChild(h2);
      if (!(p.questions || []).length) {
        var empty = document.createElement("p");
        empty.className = "bhiq-empty";
        empty.textContent = "No questions for this principle yet.";
        section.appendChild(empty);
      } else {
        section.appendChild(count);
        section.appendChild(ol);
      }
      results.appendChild(section);
    });
  }

  bindLevel();

  fetch(questionsUrl)
    .then(function (r) {
      if (!r.ok) throw new Error("bank missing");
      return r.json();
    })
    .then(function (bank) {
      bankDefault = (bank && bank.defaultCompany) || "";
      companies = normalizeBank(bank);
      attachFacetQuestions(companies, bank && bank.facetQuestions);
      applyCompany(getCompanyId(), false);
      if (currentCompany && currentCompany.id) {
        kld("kld_company", { app: "biq", company: currentCompany.id, source: "url" });
      }
      bindCompany();
      renderSelects(principles());
      renderResults([], "");
      var searchTimer = null;
      input.addEventListener("input", function () {
        var list = principles();
        var q = norm(input.value);
        var hits = q ? list.filter(function (p) { return matches(p, q); }) : [];
        syncSelects(list);
        renderResults(hits, q);
        clearTimeout(searchTimer);
        if (!q) return;
        searchTimer = setTimeout(function () {
          var questions = 0;
          for (var i = 0; i < hits.length; i++) questions += hits[i].questions.length;
          track("biq_search", {
            search_term: String(input.value || "").trim(),
            biq_hit_groups: hits.length,
            biq_questions: questions,
            biq_company: currentCompany ? currentCompany.id : ""
          });
        }, 600);
      });
      results.addEventListener("click", function (e) {
        var a = e.target.closest ? e.target.closest(".bhiq-examples-btn") : null;
        if (!a) return;
        var pr = "";
        var qtext = "";
        try {
          var u = new URL(a.href, document.baseURI || window.location.href);
          pr = u.searchParams.get("p") || "";
          qtext = u.searchParams.get("q") || "";
        } catch (err) {}
        track("biq_examples_open", {
          biq_principle: pr,
          biq_question: qtext,
          biq_level: getLevel()
        });
      });
    })
    .catch(function () {
      results.innerHTML = '<p class="bhiq-empty">Could not load the question bank.</p>';
    });
})();
