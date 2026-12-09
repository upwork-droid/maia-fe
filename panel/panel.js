// MAIA's chat panel (maia-fe), ported from KAI's panel (26 Nov 2026). The dashboard's build (2_dashboard/build_map.py) puts it into
// the page with panel.html and panel.css. From the dashboard it uses: PEOPLE (p.mep the MEP id, p.party the EP group, p.np the
// national party, p.ms the member state), state.sel / TP2.sel (the member open on the Map / Tobacco page), esc, whereOf, showPage,
// goToPerson, goToSeat and window.DASH_ME (who is logged in, from /api/me). The dashboard's showPage() asks window.MAIA about #admin.
(() => {
  const btn = document.getElementById("chatTab"), msgsEl = document.getElementById("cMsgs");
  const text = document.getElementById("cText"), send = document.getElementById("cSend"), scopeEl = document.getElementById("cScope");
  const sinEl = document.getElementById("cSin"), fgrid = document.getElementById("cFgrid"), countEl = document.getElementById("cCount");
  // MAIA's member id is the MEP id; "Open member" finds the MEP's place in this page's list from it (maia-be's people_index is the
  // MEP id too, so a list built in another order never opens the wrong member)
  const midOf = p => p && p.mep ? String(p.mep) : null;
  let IDX = null;
  const pidx = x => { IDX = IDX || new Map(PEOPLE.map((p, i) => [String(p.mep), i])); return IDX.get(String(x.member_id ?? x.people_index ?? "")) ?? null; };
  const named = (p, v) => midOf(p) && ((p.n || "").toLowerCase() === v || (p.ln || "").toLowerCase() === v);   // the Member box: English or own-script name
  const CH = { history: [], turns: [], scope: null, scopeOn: false, abort: null, known: {}, pending: {}, focus: [], lastFilters: {}, memberCleared: false, memberVersion: 0 };
  const KIND = { evidence: "Tobacco evidence", plenary: "Plenary speeches", praised: "Loved for", criticised: "Criticised for",
                 posts_about: "Posts about (what commenters say)", theme: "Platform theme" };
  const SRC_LABEL = { tobacco: "Member cards", comment_cards: "Member cards", facts: "Member cards", comments: "Comments", posts: "Their posts" };
  const CARD_SRC = ["tobacco", "comment_cards", "facts"];
  const labels = list => [...new Set(list.map(x => SRC_LABEL[x] || x))].join(", ");
  const onChat = () => location.hash === "#chat";
  // the Admin view lives inside the chat page: the dashboard's showPage() asks which page #admin is, then says what it shows
  window.MAIA = {
    page: asked => asked === "admin" && window.MAIA_ADMIN ? "chat" : null,
    shown: asked => {
      const admin = asked === "admin" && !!window.MAIA_ADMIN;
      document.getElementById("chatPanel").classList.toggle("adminon", admin);
      document.getElementById("pgAdmin").hidden = !admin;
      document.getElementById("cAdmin").setAttribute("aria-current", admin ? "page" : "false");
      if (admin) renderAdmin();
    },
  };

  // only on the hosted dashboard (nginx + the chatbot API); opened from disk or as a static copy there is no /api,
  // so the Chat tab stays hidden and a #chat link falls back to the map
  const noChat = () => { if (onChat()) { location.hash = "#map"; showPage(); } };
  if (!/^https?:$/.test(location.protocol)) { noChat(); return; }
  fetch("/api/health", { credentials: "same-origin" }).then(r => r.ok ? r.json() : null).then(h => {
    if (!h || !h.ok || h.enabled === false) { noChat(); return; }   // enabled: MAIA open to this user (maia-be MAIA_ROLES)
    CH.nComments = h.comments || 0;
    btn.hidden = false;
    buildFilters();
    meReady.then(restore);   // the history of whoever is logged in
    if (onChat()) { showPage(); shown(); }   // opened directly at #chat
    else if (location.hash === "#admin") showPage();
  }).catch(noChat);

  // ---------- open / close
  // the Chat page: the scope is the member last open on the Map or the Tobacco page
  let fromPage = location.hash === "#tobacco" ? "tobacco" : "map";
  function shown() { refreshScope(); if (innerWidth > 900) text.focus(); }
  addEventListener("hashchange", e => {
    const prev = (e.oldURL.split("#")[1] || "map");
    if (prev === "map" || prev === "tobacco") fromPage = prev;
    if (onChat()) shown();
  });
  function close() {}   // a page now: opening a member simply navigates away
  if (innerWidth <= 900) {   // phones: filters folded and a short prompt, so the conversation gets the room
    document.getElementById("cFil").open = false;
    text.placeholder = "Ask a question…";
  }

  // ---------- the member open on the Map (state.sel) or the Tobacco page (TP2.sel) is OFFERED as the scope: opt-in (29 Oct: applied
  // silently, it limited "what about fires?" to the member the user had opened earlier)
  // The offer goes once it is turned down: a question sent without it, or its ×. Opening another member offers again (2 Dec 2026:
  // it stayed under every later question)
  function refreshScope() {
    const id = fromPage === "tobacco" ? TP2.sel : state.sel;
    if ((id ?? null) !== CH.scope) { CH.scope = id ?? null; CH.scopeOn = false; }
    const p = CH.scope != null && midOf(PEOPLE[CH.scope]) ? PEOPLE[CH.scope] : null;
    scopeEl.innerHTML = !p || (!CH.scopeOn && CH.declined === CH.scope) ? "" : CH.scopeOn
      ? `<button type="button" class="fchip" data-scope="off" title="Ask about all members instead"><span>About: ${esc(p.n)}</span><b>×</b></button>`
      : `<span class="fchip offer"><button type="button" class="offerask" data-scope="on" title="Limit the next questions to this member">Ask about ${esc(p.n)}?</button><button type="button" class="offerno" data-scope="no" title="No, ask about all members" aria-label="Dismiss">×</button></span>`;
    scopeEl.querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
      if (b.dataset.scope === "no") { CH.declined = CH.scope; refreshScope(); return; }
      CH.scopeOn = b.dataset.scope === "on"; if (!CH.scopeOn) forgetMember(); refreshScope(); countFilters();
    }));
  }
  function declineOffer() {   // a question sent without taking the offer: it is turned down for this member
    if (CH.scope != null && !CH.scopeOn && CH.declined !== CH.scope) { CH.declined = CH.scope; refreshScope(); }
  }

  // ---------- "Search in": Auto, or a hard limit to the ticked sources
  const sinBtns = [...sinEl.querySelectorAll("button")];
  sinEl.addEventListener("click", e => {   // one choice: All · Member cards · Comments · Their posts
    const b = e.target.closest("button"); if (!b) return;
    sinBtns.forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    greyFilters(); setSummary();
  });
  function sources() {   // the panel's four choices -> the backend's sources
    const v = sinBtns.find(x => x.getAttribute("aria-pressed") === "true")?.dataset.v || "auto";
    return v === "auto" ? "auto" : v === "cards" ? [...CARD_SRC] : v === "posts" ? ["posts"] : ["comments"];
  }
  function setSources(list) {
    let v = "auto";
    if (list !== "auto") {   // one kind of source is its button; more than one is All
      const c = list.some(x => CARD_SRC.includes(x)), m = list.includes("comments"), o = list.includes("posts");
      v = c + m + o !== 1 ? "auto" : c ? "cards" : m ? "comments" : "posts";
    }
    sinBtns.forEach(x => x.setAttribute("aria-pressed", String(x.dataset.v === v)));
    greyFilters(); setSummary();
  }

  // ---------- filters: the dashboard's own controls (selects, segmented buttons, a toggle); values come from PEOPLE
  const SEGS = {
    platform: [["", "All"], ["Facebook", "FB"], ["Instagram", "IG"], ["YouTube", "YT"], ["X", "X"], ["LinkedIn", "LI"], ["TikTok", "TT"]],
    sentiment: [["", "Any"], ["supportive", "Supportive"], ["mixed", "Mixed"], ["neutral", "Neutral"], ["critical", "Critical"]],   // the comment cards' stances
    tobacco_side: [["", "Any"], ["industry-aligned", "Industry"], ["tobacco-control", "Control"]],
  };
  function buildFilters() {
    const meps = PEOPLE.filter(midOf), vals = k => [...new Set(meps.map(p => p[k]).filter(Boolean))].sort();
    const groups = vals("party"), parties = vals("np"), states = vals("ms");   // p.party is the EP group; p.np the national party
    const multi = (k, all, many, vals) => `<details class="msel" data-f="${k}"><summary data-all="${esc(all)}" data-many="${esc(many)}">${esc(all)}</summary><div class="mlist">${vals.map(v => `<label><input type="checkbox" data-m="${k}" value="${esc(v)}"> ${esc(v)}</label>`).join("")}</div></details>`;
    const seg = k => `<div class="seg" data-f="${k}">${SEGS[k].map(([v, l], i) => `<button type="button" data-v="${esc(v)}" aria-pressed="${i === 0}">${esc(l)}</button>`).join("")}</div>`;
    fgrid.innerHTML = `
      <div class="grp" data-for="all"><div class="lbl">Political group</div>${multi("ep_group", "All groups", "groups", groups)}</div>
      <div class="grp" data-for="all"><div class="lbl">Member state</div>${multi("member_state", "All member states", "member states", states)}</div>
      <div class="grp" data-for="all"><div class="lbl">National party</div>${multi("party", "All national parties", "parties", parties)}</div>
      <div class="grp" data-for="all"><div class="lbl">Member</div><input type="text" data-f="member" list="cMembers" placeholder="Type a name" autocomplete="off"><datalist id="cMembers">${meps.map(p => `<option value="${esc(p.n)}">${esc(whereOf(p))}</option>`).join("")}</datalist></div>
      <div class="grp" data-for="social"><div class="lbl">Platform</div>${seg("platform")}</div>
      <div class="grp" data-for="social"><div class="lbl">Stance, as on the comment cards</div>${seg("sentiment")}<div class="note">Critical also takes critical comments from mixed themes; neutral includes off-topic remarks.</div></div>
      <div class="grp" data-for="tobacco"><div class="lbl">Tobacco side</div><div class="row">${seg("tobacco_side")}<label class="keytoggle"><input type="checkbox" data-f="strength" data-v="strong"> Strong only</label></div></div>
      <div class="grp" data-for="tobacco"><label class="keytoggle"><input type="checkbox" data-f="tobacco_searched" data-bool> Only member states searched for tobacco ties</label><div class="note">Tobacco ties were searched in 12 of the 27 member states: elsewhere no evidence means not searched.</div></div>`;
    fgrid.addEventListener("click", e => {
      const b = e.target.closest(".seg button"); if (!b) return;
      b.parentElement.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      countFilters();
    });
    fgrid.addEventListener("change", countFilters);
    fgrid.addEventListener("input", e => {
      if (e.target === fgrid.querySelector('input[type=text]') && !e.target.value.trim()) forgetMember();
      countFilters();
    });
    greyFilters();
  }
  function greyFilters() {
    // Filters stay active when Search in changes. The backend narrows incompatible source families instead of silently dropping a filter.
    fgrid.querySelectorAll(".grp").forEach(g => { g.setAttribute("aria-disabled", "false"); g.title = ""; });
  }
  function filters() {
    const f = {}, live = fgrid.querySelectorAll('.grp:not([aria-disabled="true"])');
    live.forEach(g => {
      g.querySelectorAll(".msel").forEach(d => { const v = [...d.querySelectorAll("input:checked")].map(i => i.value); if (v.length) f[d.dataset.f] = v; });
      g.querySelectorAll(".seg").forEach(s => { const v = s.querySelector('[aria-pressed="true"]')?.dataset.v; if (v) f[s.dataset.f] = [v]; });
      g.querySelectorAll('input[type=checkbox][data-f]').forEach(c => { if (c.checked) f[c.dataset.f] = "bool" in c.dataset ? true : [c.dataset.v]; });
      g.querySelectorAll('input[type=text]').forEach(i => {
        const v = i.value.trim().toLowerCase(); if (!v) return;
        const p = PEOPLE.find(p => named(p, v));
        if (p) f.member_id = [midOf(p)];
      });
    });
    if (!f.member_id && CH.scope != null && CH.scopeOn && midOf(PEOPLE[CH.scope])) f.member_id = [midOf(PEOPLE[CH.scope])];
    return f;
  }
  // where filters.member_id came from: the member box, or the accepted chip (shown as "the member you opened")
  const memberFrom = () => fgrid.querySelector("input[type=text]")?.value.trim() ? "box" : (CH.scope != null && CH.scopeOn ? "chip" : null);
  // ✕ on a ticked part under an answer: untick it in the panel
  function forgetMember() {
    CH.known = {}; CH.pending = {}; CH.focus = []; CH.memberCleared = true; CH.memberVersion++;
    save();
  }
  function clearFilter(key, forget = true) {
    if (key === "members") { const i = fgrid.querySelector("input[type=text]"); if (i) i.value = ""; CH.scopeOn = false; if (forget) forgetMember(); refreshScope(); }
    fgrid.querySelectorAll(`.msel[data-f="${key}"] input:checked`).forEach(i => { i.checked = false; i.dispatchEvent(new Event("change", { bubbles: true })); });
    fgrid.querySelectorAll(`.seg[data-f="${key}"]`).forEach(sg => sg.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-pressed", String(i === 0))));
    fgrid.querySelectorAll(`input[type=checkbox][data-f="${key}"]:checked`).forEach(i => { i.checked = false; });
    countFilters();
  }
  function countFilters() {
    const f = filters(); if (CH.scope != null && CH.scopeOn && !fgrid.querySelector('input[type=text]')?.value.trim()) delete f.member_id;
    const n = Object.keys(f).length;
    countEl.hidden = !n; countEl.textContent = n;
    fgrid.querySelectorAll(".msel").forEach(d => {   // "All groups" / "EPP" / "3 groups"
      const v = [...d.querySelectorAll("input:checked")].map(i => i.value), sm = d.querySelector("summary");
      sm.textContent = !v.length ? sm.dataset.all : v.length === 1 ? v[0] : `${v.length} ${sm.dataset.many}`;
    });
    setSummary(n);
  }
  function setSummary(n) {
    const s = sources(), lab = s === "auto" ? "All" : labels(s);
    n = n ?? +(countEl.hidden ? 0 : countEl.textContent);
    document.getElementById("cSetSum").textContent = lab + (n ? ` · ${n} filter${n > 1 ? "s" : ""}` : "");
  }
  document.getElementById("cClear").addEventListener("click", e => {
    e.preventDefault(); e.stopPropagation();
    clearFilter("members");
    fgrid.querySelectorAll("select").forEach(s => s.value = "");
    fgrid.querySelectorAll(".seg").forEach(s => s.querySelectorAll("button").forEach((x, i) => x.setAttribute("aria-pressed", String(i === 0))));
    fgrid.querySelectorAll("input").forEach(i => { if (i.type === "checkbox") i.checked = false; else i.value = ""; });
    countFilters();
  });

  // ---------- conversation
  const STARTERS = ["Which MEPs have met tobacco-industry representatives?", "What do commenters say about the Tobacco Products Directive?",
    "Which political groups have the most tobacco-control evidence?", "What do Public Health (SANT) committee members post about?"];
  function showStart() {
    msgsEl.classList.toggle("landing", !CH.turns.length);
    if (CH.turns.length) return;
    msgsEl.innerHTML = `<div class="cland cstart"><span class="cmark" aria-hidden="true">★</span><div class="ctitle"><span class="ceyebrow">MEP Analysis Intelligence Assistant</span><h1>MAIA</h1><span class="crule" aria-hidden="true"></span><p>Ask about the MEPs: what they post, their tobacco evidence and what commenters say</p></div><div class="grid">${STARTERS.map(q => `<button type="button" class="item"><span class="nm">${esc(q)}</span><span class="v">→</span></button>`).join("")}</div></div>`;
    msgsEl.querySelectorAll(".cstart .item").forEach(b => b.addEventListener("click", () => { text.value = b.querySelector(".nm").textContent; ask(); }));
  }
  function newChat() {
    if (location.hash === "#admin") location.hash = "#chat";
    if (CH.abort) CH.abort.abort();
    CH.id = null; CH.history = []; CH.turns = []; CH.known = {}; CH.pending = {}; CH.focus = []; CH.lastFilters = {}; CH.memberCleared = false; CH.memberVersion++; msgsEl.innerHTML = ""; showStart(); renderHistory(); text.focus();
  }
  document.getElementById("cNew").addEventListener("click", newChat);

  // a question with several asks is searched as a plan of steps; each step's start and result arrives as a progress event
  // (4 Dec 2026: answers have no length cap, so the user watches the evidence being gathered, step by step)
  function progressed(steps, ev) {
    if (ev.kind === "plan") return (ev.steps || []).map(x => ({ id: x.id, text: x.text, state: "planned", result: "" }));
    const list = (steps || []).slice(), i = list.findIndex(x => x.id === ev.id);
    const step = { ...(i >= 0 ? list[i] : { id: ev.id }), text: ev.text || (i >= 0 ? list[i].text : ""), state: ev.state, result: ev.result || "" };
    if (i >= 0) list[i] = step; else list.push(step);
    return list;
  }
  function progHtml(steps, open) {
    const mark = { done: "✓", running: "…", skipped: "✗", planned: "·" };
    const items = steps.map(x => `<li class="st-${esc(x.state || "done")}"><span class="mk">${mark[x.state] || "✓"}</span><span>${esc(x.text || "")}`
      + (x.result ? `<span class="res">: ${esc(x.result)}</span>` : x.state === "running" ? `<span class="res">: searching</span>` : "") + `</span></li>`).join("");
    return open ? `<div class="cprog live"><div class="lbl">Searching in ${steps.length} steps</div><ul>${items}</ul></div>`
      : `<details class="cprog"><summary>How MAIA searched (${steps.length} steps)</summary><ul>${items}</ul></details>`;
  }
  const words = t => (t.match(/\S+/g) || []).length;
  // -> [the first ~1,000 words, the rest], cut at the first paragraph or section break after 1,000 words (a table is never split:
  // its lines have no blank line between them); [text, ""] when it is shorter or has no break late enough
  function foldLong(text) {
    if (words(text) <= 1100) return [text, ""];
    const blocks = text.split(/\n\s*\n/);
    let n = 0;
    for (let i = 0; i < blocks.length - 1; i++) {
      n += words(blocks[i]);
      if (n >= 1000) return [blocks.slice(0, i + 1).join("\n\n"), blocks.slice(i + 1).join("\n\n")];
    }
    return [text, ""];
  }
  function fmt(answer, sources) {
    // escape, light markdown (bold, bullets, paragraphs); [n] -> a chip with the source's readable label (member · source · date)
    const lab = new Map((sources || []).map(s => [String(s.n), s.label || "source"]));
    let h = esc(answer).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    h = h.replace(/\[((?:M?\d+|T)(?:\s*,\s*(?:M?\d+|T))*)\]/g, (m, inner) => inner.split(",").map(x => x.trim())
      .map(x => lab.has(x) ? `<a class="cite" data-n="${x}" title="Show this source">${esc(lab.get(x))}</a>` : "").join(" "));
    h = h.replace(/(<a class="cite"[^>]*>([^<]*)<\/a>)(\s*<a class="cite"[^>]*>\2<\/a>)+/g, "$1");   // never the same chip twice in a row
    const out = []; let ul = false, tbl = null;
    // a markdown table: its "| … |" lines, blank lines between them allowed (the answer model sometimes spaces them), one table;
    // the "|---|" line marks the header. Shown as raw pipes before (2 Dec 2026: "how did Italian MEPs vote" by file)
    const cells = l => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
    const flush = () => {
      if (!tbl) return;
      const sep = tbl.findIndex(r => r.every(c => /^:?-{2,}:?$/.test(c)));
      const head = sep > 0 ? tbl.slice(0, sep) : [], body = tbl.filter((r, i) => i !== sep && !(sep > 0 && i < sep));
      out.push(`<div class="tscroll"><table>${head.map(r => `<tr>${r.map(c => `<th>${c}</th>`).join("")}</tr>`).join("")}`
               + body.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("") + `</table></div>`);
      tbl = null;
    };
    for (const l of h.split("\n")) {
      if (/^\s*\|.*\|\s*$/.test(l)) {   // a table line
        if (ul) { out.push("</ul>"); ul = false; }
        (tbl = tbl || []).push(cells(l));
        continue;
      }
      if (tbl && !l.trim()) continue;   // a blank line inside a table
      flush();
      const hd = l.match(/^\s*#{1,6}\s+(.*)/);   // "## Summary" / "## **Main points**" -> a small section label
      if (hd) {
        if (ul) { out.push("</ul>"); ul = false; }
        out.push(`<h4 class="cah">${hd[1].replace(/<\/?b>/g, "").replace(/:\s*$/, "")}</h4>`);
        continue;
      }
      const b = l.match(/^\s*[-•*]\s+(.*)/);
      if (b) { if (!ul) { out.push("<ul>"); ul = true; } out.push(`<li>${b[1]}</li>`); continue; }
      if (ul) { out.push("</ul>"); ul = false; }
      if (l.trim()) out.push(`<p>${l}</p>`);
    }
    flush();
    if (ul) out.push("</ul>");
    return out.join("");
  }

  // where a source came from (the server sends it to admins only): the same words as prompts.source_origin
  const VIA_LABEL = { text_opinion: "what commenters think", text_topic: "topic", text_examples: "comment examples",
                      text_compare: "comparison", text_member_overview: "member overview", text_default: "general" };
  function origin(s) {
    if (s.earlier) return "from the earlier answer";
    if (s.kind === "table") return "table [T]";
    if (s.kind === "member") return "member record";
    if (s.kind === "theme") return "theme of the comments below";
    const v = String(s.via || "");
    if (v.startsWith("text_")) return "new search · " + (VIA_LABEL[v] || v.slice(5).replace(/_/g, " "));
    return v || s.kind || "?";
  }
  const fromTag = s => window.MAIA_ADMIN && ("via" in s || "earlier" in s) ? `<span class="tag from" title="Where this source came from (admins only)">${esc(origin(s))}</span>` : "";
  function srcHtml(s) {
    const who = s.name_en ? `<span class="who">${esc(s.name_en)}</span>` : "";
    const at = pidx(s), openM = at != null ? `<button type="button" data-open="${at}" data-tob="${s.branch === "public_record" ? 1 : 0}">Open member</button>` : "";
    const link = (u, t) => u ? `<a href="${esc(String(u).split(" | ")[0])}" target="_blank" rel="noopener">${t} ↗</a>` : "";
    if (s.kind === "card" && s.point_type === "own_posts") {   // what the MEP posts: one post, or a summary of their posts on a platform
      const what = s.category === "post" ? "Own post" : "Own posts · summary";
      return `<div class="cs" data-n="${s.n}"><div class="h">${who}<span class="tag">${what}</span>${fromTag(s)}</div><div class="meta">${esc([s.platform, s.date].filter(Boolean).join(" · "))}</div><div class="body">${esc(s.snippet)}</div><div class="links">${openM}${link(s.post_url, "Post")}</div></div>`;
    }
    if (s.kind === "card") {
      const meta = [s.platform, s.evidence_type, s.tobacco_side, s.strength, s.date].filter(Boolean).join(" · ");
      return `<div class="cs" data-n="${s.n}"><div class="h">${who}<span class="tag">${esc(KIND[s.point_type] || "Card")}</span>${s.low_confidence ? `<span class="tag">low confidence</span>` : ""}${fromTag(s)}</div>${meta ? `<div class="meta">${esc(meta)}</div>` : ""}<div class="body">${esc(s.snippet)}</div><div class="links">${openM}${link(s.source_url, "Source")}</div></div>`;
    }
    if (s.kind === "theme") {
      return `<div class="cs" data-n="${s.n}"><div class="h">${who}<span class="tag">Platform theme</span>${fromTag(s)}</div><div class="meta">${esc([s.platform, s.theme_stance, s.share_pct != null ? s.share_pct + "% of " + s.comments + " comments" : ""].filter(Boolean).join(" · "))}</div><div class="body"><b>${esc(s.theme)}</b> — ${esc(s.snippet.replace(/^[^:]*:\s*/, ""))}</div><div class="links">${openM}</div></div>`;
    }
    if (s.kind === "comment") {
      const sim = s.similar_count ? `<button type="button" data-merges="${esc(s.id)}">+${s.similar_count} similar</button>` : "";
      const orig = s.text_original ? `<button type="button" data-orig>Original</button>` : "";
      return `<div class="cs sub" data-n="${s.n}"><div class="h"><span class="tag">Comment</span>${fromTag(s)}<span class="meta">${esc([s.platform, s.date ? (s.date_is_post ? "on a post of " + s.date : s.date) : "", s.likes ? "♥ " + s.likes : ""].filter(Boolean).join(" · "))}</span></div><div class="body">“${esc(s.snippet)}”</div>${s.text_original ? `<div class="body" data-origtext hidden>${esc(s.text_original)}</div>` : ""}<div class="links">${orig}${sim}${link(s.post_url, "Post")}</div><div class="merged" hidden></div></div>`;
    }
    if (s.kind === "member") {
      return `<div class="cs" data-n="${s.n}"><div class="h">${who}<span class="tag">Member record</span>${fromTag(s)}</div><div class="links">${openM}</div></div>`;
    }
    if (s.kind === "country" || s.kind === "note") {   // researched country background; the team's checked notes
      return `<div class="cs" data-n="${s.n}"><div class="h"><span class="tag">${s.kind === "country" ? "Country background" : "Checked note"}</span>${fromTag(s)}</div>${s.kind === "country" ? `<div class="meta">${esc(s.label)}</div>` : ""}<div class="body">${esc(s.snippet)}</div><div class="links">${link(s.source_url, "Source")}</div></div>`;
    }
    return `<div class="cs" data-n="${s.n}"><div class="h"><span class="tag">Data table</span></div><div class="meta">${esc(s.snippet)}</div></div>`;
  }
  function verifyNote(v) {
    if (v && v.checked === false) {   // everyone: an unchecked answer must not look checked (19 Nov); also in the question log
      return window.MAIA_ADMIN ? `<div class="note vnote"><b>Automated source check not completed.</b> Please retry before using this answer externally.</div>`
        : `<div class="note vnote"><b>This answer could not be checked against its sources in time.</b> Ask again before relying on it.</div>`;
    }
    const u = (v && v.unsupported) || [];
    if (!u.length) return "";
    return `<div class="note vnote"><b>${u.length === 1 ? "1 point" : u.length + " points"} in this answer could not be verified against the sources:</b><ul>`
      + u.map(x => `<li>${esc(x.claim)}${x.why ? ` <span class="why">(${esc(x.why)})</span>` : ""}</li>`).join("") + `</ul></div>`;
  }
  function stakeHtml(rows, examplesOnly, table) {
    // where the comments and comment-card points come from: member + platforms; issue overviews show illustrative examples
    if (!rows || !rows.length) return "";
    const nm = r => (r.rank ? `${r.rank}. ` : "") + r.member + (r.member_ja ? ` (${r.member_ja})` : "");   // the ranking's number; member_ja is the member state in MAIA
    const who = r => pidx(r) != null ? `<button type="button" data-open="${pidx(r)}" title="Open member">${esc(nm(r))}</button>` : esc(nm(r));
    const ev = r => (r.evidence || []).map(e => e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.label)} ↗</a>` : esc(e.label)).join(", ") || "—";
    // their own posts have a column of their own: an answer built on an MEP's posts showed "—" everywhere for them (30 Nov)
    const hasCom = rows.some(r => r.comments || r.card), hasEv = rows.some(r => (r.evidence || []).length), hasOwn = rows.some(r => r.posts);
    // the 10 members where it is strongest first (rows come ordered); the rest one click away, nothing dropped
    const head = `<thead><tr><th>Stakeholder</th>` + (hasOwn ? `<th>Own posts on</th>` : "") + (hasCom ? `<th>Comments on</th><th>Comment card</th>` : "") +
      (hasEv ? `<th>Tobacco evidence</th>` : "") + `</tr></thead>`;
    const row = r => `<tr><td>${who(r)}</td>` + (hasOwn ? `<td>${esc(r.posts || "—")}</td>` : "") + (hasCom ? `<td>${esc(r.comments || "—")}</td><td>${esc(r.card || "—")}</td>` : "") +
      (hasEv ? `<td>${ev(r)}</td>` : "") + `</tr>`;
    // the MEPs the answer names first (maia-be answer.named_first, 30 Nov): the table is theirs; the others the search also read go
    // under "Also read, not cited". Rows without the mark (a ranking, a fixed reply, an older saved chat) stay one table
    const also = rows.filter(r => r.named === false), shown = also.length ? rows.filter(r => r.named !== false) : rows;
    const TOP = 10, top = shown.slice(0, TOP), rest = shown.slice(TOP);
    const cut = table && table.partial && table.total_rows && (table.columns || []).includes("name_en");   // the list stops short: it says so, with the real total
    const tbl = rs => `<div class="wrap"><table class="ctable">${head}<tbody>` + rs.map(row).join("") + `</tbody></table></div>`;
    return `<div class="cstake"><div class="lbl">Where this comes from${cut ? ` (the first ${rows.length} of ${table.total_rows})` : ""}</div>` + tbl(top) +
      (rest.length ? `<details class="cmore"><summary>${examplesOnly ? `Show ${shown.length} example members cited` : cut ? `Show the first ${rows.length} of ${table.total_rows}` : `Show all ${shown.length} members`}</summary>` + tbl(rest) + `</details>` : "") +
      (also.length ? `<details class="cmore"><summary>Also read, not cited (${also.length})</summary>` + tbl(also) + `</details>` : "") + `</div>`;
  }

  function turnEl(turn) {
    const el = document.createElement("div");
    el.className = "cturn";
    el.innerHTML = `<div class="cq"></div><div class="ca"><div class="status"></div><div class="prog"></div><div class="txt"></div><div class="tbl"></div><div class="xtra"></div><div class="cfb"></div><details class="csrc" hidden><summary class="lbl"></summary><div class="list"></div></details></div>`;
    el.querySelector(".cq").textContent = turn.q;
    msgsEl.appendChild(el);
    return el;
  }
  // an error says what happened and offers what can help: Retry, or a new conversation when this one can't be sent any more
  function errHtml(msg, kind) {
    const btn = kind === "newchat" ? `<button class="chip" type="button" data-newchat>New conversation</button>`
              : kind === "none" ? "" : `<button class="chip" type="button" data-retry>Retry</button>`;
    return `<div class="err">${esc(msg)}${btn}</div>`;
  }
  // a refused request -> the message for it (3 Dec 2026: "Something went wrong (413)" said nothing, and Retry could never help)
  async function requestError(r) {
    const e = (msg, kind) => Object.assign(new Error(msg), { kind });
    const TOO_LONG = "This conversation has grown too long to send to MAIA. Start a new conversation to keep asking; this one stays saved under History.";
    if (r.status === 401) return e("Your login has expired: reload the page (your conversations stay saved).", "none");
    if (r.status === 403) return e("Your account doesn't have access to MAIA. Ask an admin to give it MAIA's role.", "none");
    if (r.status === 413) return e(TOO_LONG, "newchat");
    if (r.status === 422) {   // maia-be says which part it refused: the question, or something in the conversation
      let where = [];
      try { where = ((await r.json()).detail || []).map(d => (d.loc || []).join(".")); } catch {}
      if (where.some(l => l.startsWith("body.history"))) return e(TOO_LONG, "newchat");
      return e("The question is empty or longer than 4,000 characters: shorten it and ask again.", "none");
    }
    if (r.status === 429) return e("Too many questions in a minute: wait a minute, then retry.");
    if (r.status === 502 || r.status === 503 || r.status === 504)
      return e("MAIA didn't respond: it may be starting up after a quiet spell, or busy. Retry in a moment.");
    return e(`MAIA couldn't answer: the server had an error (${r.status}). Retry; if it keeps happening, tell an admin.`);
  }
  function paint(el, turn) {
    const m = turn.meta;
    // the question's own limits, said by the system above the answer (maia-be shown_limits: privacy, advice, a task, own posts)
    const notes = m && m.notes && m.notes.length ? `<div class="note limits">${m.notes.map(esc).join("<br>")}</div>` : "";
    // a long answer, once finished: the first ~1,000 words, the rest folded behind "Show the rest" (never cut: the user, 4 Dec 2026,
    // answers have no length cap); while it is being written, all of it
    const [head, rest] = turn.finished ? foldLong(turn.answer || "") : [turn.answer || "", ""];
    el.querySelector(".txt").innerHTML = notes + fmt(head, m && m.sources) + (rest
      ? `<details class="cmorea"><summary>Show the rest (${words(rest).toLocaleString("en")} more words)</summary>${fmt(rest, m && m.sources)}</details>` : "");
    el.querySelector(".status").textContent = turn.status || "";
    const steps = turn.progress || (m && m.search_steps) || [];
    el.querySelector(".prog").innerHTML = steps.length ? progHtml(steps, !turn.answer && !turn.error) : "";
    if (!m) {   // no sources yet: a failure here (login expired, too many questions, AI service down, an early Stop) must still show
      el.querySelector(".xtra").innerHTML = turn.error ? errHtml(turn.error, turn.errorKind) : "";
      return;
    }
    if (!turn.done) {   // while the answer streams: only the text; the table and sources come after it
      el.querySelector(".tbl").innerHTML = ""; el.querySelector(".xtra").innerHTML = ""; el.querySelector(".csrc").hidden = true;
      return;
    }
    el.querySelector(".tbl").innerHTML = (turn.unverified && turn.unverified.length   // a quote not found word for word in the sources
      ? `<div class="note">${turn.unverified.length === 1 ? "1 quoted passage" : turn.unverified.length + " quoted passages"} could not be matched word for word to the sources: ${turn.unverified.map(q => `“${esc(q.slice(0, 80))}${q.length > 80 ? "…" : ""}”`).join(", ")}</div>` : "")
      + verifyNote(turn.verification)   // points the live fact check could not find in the sources
      + (m.coverage?.note ? `<div class="note">${esc(m.coverage.note)}</div>` : "")
      + stakeHtml(m.stakeholders, m.result_shape === "issues_overview", m.table);   // issue rows are examples; topic rows cover every kept stakeholder
    const used = labels(m.sources_used || []) || "nothing";
    // what MAIA understood and searched, each part with where it came from and ✕ to ask again without it (from meta.scope). Admins only: the
    // server leaves meta.scope out for everyone else, and a chat saved in this browser before that isn't drawn either
    const sc = window.MAIA_ADMIN ? m.scope : null, srch = turn.sources === "auto" ? "all sources" : used;
    let x = sc ? `<div class="used">Understood as: <i>${esc(sc.understood || turn.q)}</i>` + (sc.parts || []).map(p => ` · <span class="scp">${esc(p.value)}`
        + (p.from ? ` <span class="from">(${esc(p.from)})</span>` : "")
        + (p.key ? `<button type="button" class="x" data-unscope="${esc(p.key)}" data-origin="${esc(p.origin || "")}" title="Ask again without this">×</button>` : "")
        + `</span>`).join("") + ` · searched ${esc(srch)}</div>`
      : `<div class="used">Searched: ${turn.sources === "auto" ? "all sources" : esc(used)}</div>`;
    if (sc) {   // admins: what the answer was built from, and the numbers behind it
      const counts = {};
      (m.sources || []).forEach(s => { const o = origin(s); counts[o] = (counts[o] || 0) + 1; });
      const built = Object.entries(counts).map(([k, v]) => k === "table [T]" ? k : `${v} ${k}`).join(" · ");
      if (built) x += `<div class="used">Built from: ${esc(built)}</div>`;
      const t = m.table || m.topic_stats;
      if (t && (t.totals || (t.rows || []).length)) {
        const tot = Object.entries(t.totals || {}).map(([k, v]) => `${k} ${typeof v === "number" ? v.toLocaleString("en") : v}`).join(" · ");
        const cols = t.columns || [], rows = t.rows || [];   // every row (the box scrolls; 20 hid the rest without saying so, 3 Dec 2026)
        x += `<details class="used tnum"><summary>Numbers behind this answer [T]</summary><div>${esc(t.description || "")}</div><div>${esc(tot)}</div>`
          + (rows.length ? `<div class="tscroll"><table><tr>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr>${rows.map(r => `<tr>${cols.map(c => `<td>${esc(r[c] == null ? "" : String(r[c]))}</td>`).join("")}</tr>`).join("")}</table></div>` : "")
          + `</details>`;
      }
    }
    if (m.missing_sources && m.missing_sources.length) {
      const miss = SRC_LABEL[m.missing_sources[0]];
      x += `<div class="hint">A complete answer needs “${esc(miss)}”, which isn’t selected.<button class="chip" type="button" data-add="${esc(m.missing_sources[0])}">Also search ${esc(miss)}</button></div>`;
    }
    else if (turn.sources !== "auto" && (m.suggested_sources || []).some(s => !turn.sources.includes(s))) {
      const extra = [labels(m.suggested_sources.filter(s => !turn.sources.includes(s)))];
      x += `<div class="hint">This question would also benefit from ${esc(extra.join(", "))}.<button class="chip" type="button" data-auto>Ask again with all sources</button></div>`;
    }
    if (turn.error) x += errHtml(turn.error, turn.errorKind);
    el.querySelector(".xtra").innerHTML = x;
    const det = el.querySelector(".csrc"), list = det.querySelector(".list"), srcs = (m.sources || []).filter(s => s.kind !== "table");
    det.hidden = !srcs.length;
    if (list.dataset.n !== String(srcs.length) + String(!!turn.cited)) {
      // cited sources first, but a theme and its comments move together (comments are examples behind their theme)
      const cited = new Set((turn.cited || []).map(String)), blocks = [];
      for (const s of srcs) {
        if (s.kind === "comment" && blocks.length && blocks[blocks.length - 1][0].kind === "theme" && blocks[blocks.length - 1][0].theme_key === s.theme_key) blocks[blocks.length - 1].push(s);
        else blocks.push([s]);
      }
      const hit = b => b.some(s => cited.has(String(s.n)));
      const ordered = cited.size ? [...blocks.filter(hit), ...blocks.filter(b => !hit(b))].flat() : srcs;
      list.innerHTML = ordered.map(srcHtml).join("");
      list.dataset.n = String(srcs.length) + String(!!turn.cited);
    }
    det.querySelector("summary").textContent = `Sources (${srcs.length})`;
  }

  // clicks inside the conversation: source chips, open member, original text, +n similar, add a source, retry
  msgsEl.addEventListener("click", async e => {
    const t = e.target.closest("a.cite, [data-open], [data-orig], [data-merges], [data-add], [data-auto], [data-retry], [data-newchat], [data-unscope]");
    if (!t) return;
    if (t.classList.contains("cite")) {
      const det = t.closest(".ca").querySelector(".csrc"); det.open = true;
      const s = det.querySelector(`.cs[data-n="${t.dataset.n}"]`);
      if (s) { s.scrollIntoView({ behavior: "smooth", block: "center" }); s.classList.add("flash"); setTimeout(() => s.classList.remove("flash"), 1200); }
    } else if (t.dataset.open != null) {
      const i = +t.dataset.open;
      if (t.dataset.tob === "1") goToSeat(i); else goToPerson(i);
      if (innerWidth <= 900) close();
    } else if (t.hasAttribute("data-orig")) {
      const o = t.closest(".cs").querySelector("[data-origtext]"); o.hidden = !o.hidden; t.textContent = o.hidden ? "Original" : "Hide original";
    } else if (t.dataset.merges) {
      const box = t.closest(".cs").querySelector(".merged");
      if (!box.hidden) { box.hidden = true; return; }
      box.hidden = false; box.textContent = "Loading…";
      try {
        const d = await (await fetch("/api/merges/" + encodeURIComponent(t.dataset.merges), { credentials: "same-origin" })).json();
        box.innerHTML = (d.merged || []).map(m => `<div>“${esc(m.text_en)}” <span class="meta">${esc([m.platform, m.comment_date].join(" · "))}</span>${m.post_url ? ` <a href="${esc(m.post_url)}" target="_blank" rel="noopener">Post ↗</a>` : ""}</div>`).join("") || "Nothing to show.";
      } catch { box.textContent = "Could not load the similar comments."; }
    } else if (t.dataset.add) {
      const s = sources(), turn = ownTurn(t);
      setSources([...(s === "auto" ? (turn.meta?.sources_used || []) : s), t.dataset.add]);
      reask(turn);
    } else if (t.hasAttribute("data-auto")) {
      setSources("auto"); reask(ownTurn(t));
    } else if (t.hasAttribute("data-retry")) {
      reask(ownTurn(t));
    } else if (t.hasAttribute("data-newchat")) {
      newChat();
    } else if (t.dataset.unscope) {
      // ✕: ask that question again without this part. Ticked in the panel (or the accepted chip): untick it. Read from the
      // question or the conversation: tell the server to ignore it for this question.
      const turn = ownTurn(t), key = t.dataset.unscope, origin = t.dataset.origin, ignore = [...(turn.sent?.ignore || [])];
      if (origin === "panel" || origin === "chip") clearFilter(key); else if (!ignore.includes(key)) ignore.push(key);
      reask(turn, { ignore });
    }
  });

  // ---------- "Missed something?": a report saved with the question, the full answer and how it was understood (POST /api/feedback;
  // admins read them in the Admin view). Each report can become a test case.
  const FB_TAGS = [["missing", "Members or information missing"], ["not_asked", "Not what I asked"], ["wrong_fact", "A wrong fact"],
                   ["wrong_scope", "Wrong filter or scope"], ["other", "Other"]];
  function feedbackUI(el, turn) {
    const box = el.querySelector(".cfb");
    if (!box || box.dataset.on) return;
    box.dataset.on = "1";
    box.innerHTML = `<button type="button" class="fbopen">Missed something?</button>`;
    box.querySelector(".fbopen").addEventListener("click", () => {
      box.innerHTML = `<form class="fbform"><div class="lbl">What was missing or wrong?</div>`
        + FB_TAGS.map(([v, l]) => `<label><input type="checkbox" value="${v}"> ${esc(l)}</label>`).join("")
        + `<textarea maxlength="2000" rows="3" placeholder="What did you expect to see? (optional)"></textarea>`
        + `<div class="fbrow"><button type="submit" class="chip">Send report</button><button type="button" class="chip fbcancel">Cancel</button>`
        + `<span class="fbmsg"></span></div></form>`;
      const f = box.querySelector("form"), msg = f.querySelector(".fbmsg");
      f.querySelector(".fbcancel").addEventListener("click", () => { delete box.dataset.on; feedbackUI(el, turn); });
      f.addEventListener("submit", async e => {
        e.preventDefault();
        const tags = [...f.querySelectorAll("input:checked")].map(i => i.value), comment = f.querySelector("textarea").value.trim();
        if (!tags.length && !comment) { msg.textContent = "Tick what was missing or write a comment."; return; }
        const m = turn.meta || {};
        try {
          const r = await fetch("/api/feedback", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ request_id: m.request_id || null, question: turn.q, answer: (turn.answer || "").slice(0, 30000),
              understood: (m.scope && m.scope.understood) || m.standalone_question || null, scope: m.scope || null,
              query_type: m.query_type || null, sources_shown: (m.stakeholders || []).map(s => s.member).slice(0, 200), tags, comment }) });
          if (!r.ok) throw new Error(r.status === 429 ? "Too many reports: wait a minute." : `The report could not be saved (${r.status}).`);
          box.innerHTML = `<div class="fbdone">Thanks: your report was saved and will be used to improve MAIA.</div>`;
        } catch (err) { msg.textContent = err.message; }
      });
    });
  }

  // ---------- send: Server-Sent Events over fetch POST (meta -> delta* -> done | error)
  // the question a button belongs to; re-asking it keeps what was removed with ✕ and what was chosen in a pop-up, and replaces it only if it is the newest
  function ownTurn(t) { return CH.turns[[...msgsEl.children].indexOf(t.closest(".cturn"))] || CH.turns[CH.turns.length - 1]; }
  function reask(turn, change) {
    if (CH.abort) return;
    text.value = turn.q;
    ask(turn === CH.turns[CH.turns.length - 1], { ...(turn.sent || {}), ...(change || {}) });
  }
  function memberBoxUnknown() {   // a name in the Member box that matches nobody would silently be no filter at all
    const v = (fgrid.querySelector("input[type=text]")?.value || "").trim().toLowerCase();
    return v && !PEOPLE.some(p => named(p, v)) ? v : "";
  }
  async function ask(replaceLast, send) {
    const q = text.value.trim();
    if (!q || CH.abort) return;
    if (replaceLast && CH.turns.length) { if (CH.turns.pop().inHistory) CH.history.splice(-2, 2); msgsEl.lastElementChild?.remove(); }
    if (!CH.turns.length) { msgsEl.innerHTML = ""; msgsEl.classList.remove("landing"); }
    text.value = ""; autosize();
    // this question's own settings. A filter cleared since the last question goes back to everything: earlier turns can't bring it back
    const now = filters(), memberVersion = CH.memberVersion;
    const cleared = [...new Set([...(send?.cleared || Object.keys(CH.lastFilters).filter(k => k !== "member_id" && !(k in now))), ...(CH.memberCleared ? ["member_id"] : [])])];
    CH.lastFilters = now;
    const sent = { ignore: (send && send.ignore) || [], focus_choice: CH.memberCleared ? null : (send && send.focus_choice) || null, cleared };
    const turn = { q, sources: sources(), answer: "", meta: null, status: "Reading your question…", sent };
    CH.turns.push(turn);
    const el = turnEl(turn); paint(el, turn); el.scrollIntoView({ block: "start", behavior: "smooth" });
    const unknown = memberBoxUnknown();
    if (unknown) {
      turn.status = ""; turn.done = true; turn.error = `The Member filter says "${unknown}", which isn't a full member name, so it would filter nothing. Pick a name from its list, or clear it, then retry.`;
      paint(el, turn); save(); return;
    }
    // the steps as they happen: reading the question (~4 s), searching, then writing once the sources are in
    const searching = setTimeout(() => {
      if (!turn.meta && !turn.answer && !turn.error) {
        turn.status = "Searching the member cards, comments and posts…";   // no count on screen (the number changes with every rebuild)
        paint(el, turn);
      }
    }, 4000);
    // the newest list is the one "these" refers to, and the newest answer's source ids the ones a question about "your answer"
    // means: older ones would only fill the request (size limit in nginx). The list before the newest stays too: a correction
    // ("no, I meant the Lega ones") works on the list the corrected answer started from (router.py CORRECTION)
    // Every turn (3 Dec 2026: no turn limit; was 12, before that 6): the newest FULL_TURNS whole, older answers as their compact
    // memory (maia-be app/memory.py: question, reading, whom, numbers, summary, the MEPs listed), so a follow-up can go back to any
    // turn of a long investigation; maia-be shortens the oldest memories if a conversation outgrows its budget (memory.fit)
    const FULL_TURNS = 4;
    let lists = 0, latest = true, turnsBack = 0;
    const hist = CH.history.slice().reverse().map(h => {
      if (h.role !== "assistant") return { role: h.role, content: h.content };
      turnsBack++;
      if (turnsBack > FULL_TURNS && h.memory) {
        const i = h.content.lastIndexOf("[Listed under this answer");   // one of the two newest lists stays what "those" means
        const keep = i >= 0 && lists < 2 ? "\n\n" + h.content.slice(i).split("\n\n[Sources of this answer")[0] : "";
        if (i >= 0) lists++;
        latest = false;
        // the list kept as its line goes once: the memory then without its own copy (maia-be memory.expand names a memory's ids)
        const mem = keep ? { ...h.memory, listed: undefined, listed_ids: undefined } : h.memory;
        return { role: "assistant", content: "[Turn memory: " + JSON.stringify(mem) + "]" + keep };
      }
      let c = h.content;
      const s = c.lastIndexOf("[Sources of this answer");
      if (s >= 0 && !latest) c = c.slice(0, s).trimEnd();
      latest = false;
      const i = c.lastIndexOf("[Listed under this answer");
      if (i >= 0) { if (lists >= 2) c = c.slice(0, i).trimEnd(); lists++; }
      return { role: h.role, content: c };
    }).reverse();
    const body = { question: q, sources: turn.sources, filters: now, history: hist, ignore: sent.ignore, cleared_filters: sent.cleared, member_from: memberFrom(), known_names: CH.known, pending_names: CH.pending, focus_members: CH.focus, focus_choice: sent.focus_choice };
    declineOffer();
    CH.abort = new AbortController(); setBusy(true);
    try {
      const r = await fetch("/api/chat/stream", { method: "POST", credentials: "same-origin", signal: CH.abort.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw await requestError(r);
      const reader = r.body.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const raw = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (raw.match(/^event: (.*)$/m) || [])[1], data = JSON.parse((raw.match(/^data: (.*)$/m) || [, "{}"])[1]);
          if (ev === "meta") { clearTimeout(searching); turn.meta = data; turn.status = "Writing the answer…"; if (memberVersion === CH.memberVersion) { CH.known = data.known_names || CH.known; CH.pending = data.pending_names || {}; } }
          else if (ev === "progress") { turn.progress = progressed(turn.progress, data); turn.status = ""; }   // a plan's steps, live (maia-be tools.run)
          else if (ev === "delta") { turn.answer += data.text; turn.status = ""; }
          else if (ev === "checking") { turn.status = "Checking each point against the sources…"; }   // the live fact check (app/verify.py)
          else if (ev === "replace") { turn.answer = data.text || turn.answer; turn.status = ""; }       // verifier corrected exact flagged sentences
          else if (ev === "done") { turn.memory = data.memory || null; turn.done = true; turn.finished = true; turn.cutOff = data.cut_off || null; turn.cited = data.citations_used; if (data.stakeholders) turn.meta.stakeholders = data.stakeholders; turn.unverified = data.unverified_quotes || []; turn.verification = data.verification || null; turn.meta.timings_ms = data.timings_ms; turn.status = ""; console.debug("chat timings (ms)", data.timings_ms); }
          else if (ev === "error") { turn.error = data.message; turn.status = ""; }
          paint(el, turn);
        }
      }
      // the members listed under the answer go into the conversation too, in order: "the fifth one on that list" or "the others"
      // refer to that table, and the answer text names only a few of them
      const listed = ((turn.meta && turn.meta.stakeholders) || []).map((r, i) => `${i + 1}. ${r.member}${r.member_ja ? ` (${r.member_ja})` : ""}`).join("; ");
      // an answer that stopped early says why, offers Retry, and stays out of the conversation
      if (!turn.finished && !turn.error) turn.error = "The connection closed before this answer finished, so it is incomplete. Questions have a 90-second limit, which a very broad one can reach: retry, or ask its parts one at a time.";
      else if (turn.cutOff) turn.error = turn.cutOff;
      if (turn.finished && !turn.error && turn.meta && memberVersion === CH.memberVersion) {
        CH.focus = turn.meta.focus_members || [];
        CH.memberCleared = false;
      }
      // the ids of the comments and cards the answer was written from, those it quotes first, at most 40 (answers carry no citation
      // markers: the table lists the sources): a question about this answer ("what do you mean …?") gets that material back
      // (router.py about_earlier_answer); a new search finds other comments (18 Nov)
      const quotes = ((turn.answer || "").match(/[“"「]([^”"」]{12,})[”"」]/g) || []).map(x => x.slice(1, 26));
      const quoted = s => quotes.some(x => (s.snippet || "").includes(x));
      const pool = ((turn.meta && turn.meta.sources) || []).filter(s => s.kind === "comment" || s.kind === "card");
      const earlier = [...pool.filter(quoted), ...pool.filter(s => !quoted(s))].slice(0, 40)
                          .map(s => `${s.kind === "comment" ? "c" : "k"}:${s.id}`).join("; ");
      // the points the live fact check flagged and could not repair stay marked, so a follow-up may say they could not be confirmed
      // (the "never disown an earlier point" rule exempts exactly these, prompts.py; 19 Nov). Before the ids lines: those are read
      // from their marker to the last "]"
      const flagged = (((turn.verification || {}).unsupported) || []).slice(0, 5).map(x => String(x.claim || "").replace(/[\[\]]/g, "").slice(0, 200))
                          .filter(Boolean).join("; ");
      if (turn.answer && turn.finished && !turn.error) {
        CH.history.push({ role: "user", content: q }, { role: "assistant", content: turn.answer.slice(0, 8000) +
          (flagged ? `\n\n[Points the source check could not verify: ${flagged}]` : "") +
          (listed ? `\n\n[Listed under this answer, in order: ${listed}]` : "") +
          (earlier ? `\n\n[Sources of this answer: ${earlier}]` : ""), memory: turn.memory || null });
        turn.inHistory = true;
      }
    } catch (err) {
      turn.status = "";
      turn.error = err.name === "AbortError" ? "Stopped."
        // fetch itself failed (no network, or the dashboard was just updated and the page is old)
        : err instanceof TypeError && !turn.answer ? "MAIA couldn't be reached: check your connection and retry. If it keeps happening, reload the page."
        : (err.message || "Something went wrong.");
      turn.errorKind = err.kind || null;
    } finally {
      turn.done = true; paint(el, turn);
      if (turn.answer && !turn.error && turn.meta) feedbackUI(el, turn);   // "Missed something?" under a finished answer
      CH.abort = null; setBusy(false); save();
      if (turn.meta && turn.meta.confirm && !turn.error && memberVersion === CH.memberVersion) showConfirm(turn);
    }
  }
  // unsure who a question is about: ask in a pop-up, then ask the same question again with the choice
  function showConfirm(turn) {
    const c = turn.meta.confirm, el = document.createElement("div");
    el.className = "cconfirm"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    el.innerHTML = `<div class="box"><p>${esc(c.question)}</p>` + c.options.map((o, i) => `<button type="button" class="chip" data-i="${i}">${esc(o.label)}</button>`).join("")
      + `<button type="button" class="chip none" data-none>${esc(c.none)}</button></div>`;
    const close = () => { el.remove(); document.removeEventListener("keydown", esc_); text.focus(); };
    const esc_ = e => { if (e.key === "Escape") close(); };
    el.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      close();
      if (b.dataset.none !== undefined) return;
      const o = c.options[+b.dataset.i];
      if (o.id !== "stay") clearFilter("members", false);
      const cleared = (turn.sent?.cleared || []).filter(k => k !== "member_id");
      if (c.kind === "name") { CH.known[c.name] = o.id; reask(turn, { cleared }); } else reask(turn, { focus_choice: o.id, cleared });
    });
    document.addEventListener("keydown", esc_);
    document.body.appendChild(el);
    el.querySelector("button").focus();
  }
  function setBusy(b) { send.textContent = b ? "Stop" : "Ask"; send.classList.toggle("stop", b); }
  send.addEventListener("click", () => CH.abort ? CH.abort.abort() : ask());
  text.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!CH.abort) ask(); } });
  function autosize() { text.style.height = "auto"; text.style.height = Math.min(text.scrollHeight, 140) + "px"; }
  text.addEventListener("input", autosize);

  // ---------- keep the conversation across reloads (this tab only)
  // ---------- chat history: conversations kept in this browser only (localStorage), most recent first, at most 30, one list per login: a
  // single list showed one person's questions to whoever logged in next on the same browser. No login known: nothing is kept.
  let HKEY = null;
  const histEl = document.getElementById("cHist");
  const meReady = (window.DASH_ME || Promise.resolve(null)).then(u => {
    if (u && u.login === "auth0" && u.email) HKEY = "maia-history-v1:" + String(u.email).toLowerCase();
    else if (u && u.login === "password") HKEY = "maia-history-v1:shared-login";
    // admins (role eu-admin, from the login service) see the Admin link, the sources' origins and what MAIA understood
    if (u && u.is_admin) { window.MAIA_ADMIN = true; document.documentElement.classList.add("maiaadmin"); if (location.hash === "#admin") showPage(); }
  });
  function loadAll() { if (!HKEY) return []; try { return JSON.parse(localStorage.getItem(HKEY) || "[]"); } catch { return []; } }
  function storeAll(list) {   // drop the oldest until it fits the browser's storage
    if (!HKEY) return;
    for (;;) { try { localStorage.setItem(HKEY, JSON.stringify(list)); return; } catch { if (list.length <= 1) return; list = list.slice(0, -1); } }
  }
  function slim(t, light) {   // what repainting a turn needs, kept small (light: an older turn of a long chat keeps no sources list)
    const m = t.meta ? { ...t.meta, topic_stats: undefined, intent: undefined, who: undefined, filters_used: undefined, known_names: undefined, pending_names: undefined, focus_members: undefined, confirm: undefined,
      sources: light ? [] : (t.meta.sources || []).slice(0, 60).map(x => ({ ...x, snippet: (x.snippet || "").slice(0, 300), text_original: undefined })) } : null;
    return { q: t.q, sources: t.sources, answer: t.answer, meta: m, cited: t.cited, error: t.error, inHistory: t.inHistory, errorKind: t.errorKind, sent: t.sent, verification: t.verification, unverified: t.unverified };
  }
  function save() {
    if (!CH.turns.length) return;
    CH.id = CH.id || "c" + Date.now();
    const rest = loadAll().filter(c => c.id !== CH.id);
    // the whole conversation (3 Dec 2026: kept 6 turns for MAIA and 20 on screen, so a reopened investigation forgot its start):
    // an answer older than the newest turns keeps only its memory and its list (all MAIA reads of it), older turns no sources list
    const n = CH.history.length, t = CH.turns.length;
    const history = CH.history.map((h, i) => i < n - 8 && h.memory && h.role === "assistant"
      ? { ...h, content: (h.content.lastIndexOf("[Listed under this answer") >= 0 ? h.content.slice(h.content.lastIndexOf("[Listed under this answer")).split("\n\n[Sources of this answer")[0] : "") } : h);
    storeAll([{ id: CH.id, title: CH.turns[0].q.slice(0, 90), updated: Date.now(), history, known: CH.known, pending: CH.pending, focus: CH.focus, memberCleared: CH.memberCleared,
                turns: CH.turns.map((x, i) => slim(x, i < t - 20)) }, ...rest].slice(0, 30));
    renderHistory();
  }
  function renderHistory() {
    const all = loadAll();
    histEl.innerHTML = all.length ? all.map(c => `<div class="hitem${c.id === CH.id ? " on" : ""}"><button type="button" class="hopen" data-id="${esc(c.id)}" title="${esc(c.title)}">${esc(c.title)}</button><button type="button" class="hdel" data-del="${esc(c.id)}" title="Delete this conversation" aria-label="Delete this conversation">×</button></div>`).join("")
      : `<div class="hnone">Your conversations will appear here.</div>`;
  }
  function openConv(id) {
    const c = loadAll().find(x => x.id === id); if (!c) return;
    if (location.hash === "#admin") location.hash = "#chat";
    if (CH.abort) CH.abort.abort();
    CH.id = c.id; CH.history = c.history || []; CH.turns = c.turns || []; CH.known = c.known || {}; CH.pending = c.pending || {}; CH.focus = c.focus || []; CH.lastFilters = {}; CH.memberCleared = !!c.memberCleared; CH.memberVersion++;
    msgsEl.innerHTML = ""; CH.turns.forEach(t => { t.done = true; paint(turnEl(t), t); }); showStart(); renderHistory();
  }
  histEl.addEventListener("click", e => {
    const o = e.target.closest(".hopen"), d = e.target.closest(".hdel");
    if (o) openConv(o.dataset.id);
    else if (d) { storeAll(loadAll().filter(c => c.id !== d.dataset.del)); if (d.dataset.del === CH.id) newChat(); else renderHistory(); }
  });
  function restore() { renderHistory(); showStart(); setSummary(); }

  // ---------- Admin view inside MAIA: who asked what, how MAIA understood it, what it answered, and the "Missed something?" reports. The server gives these
  // to eu-admin only (maia-be main.py); for everyone else the link is hidden and those addresses answer 403, so no record is ever in the page itself.
  const ADM = { q: null, fb: null, log: null, err: "", busy: false, view: "questions", who: "", outcome: "", days: 0, text: "", shown: 100 };
  const ADM_MAX = 1000, ADM_STEP = 100;
  const ADM_TAGS = { missing: "Members or information missing", not_asked: "Not what I asked", wrong_fact: "A wrong fact", wrong_scope: "Wrong filter or scope", other: "Other" };
  const admBad = o => /^(failed|could not|no text|cut off)|source check not finished/.test(o || "");
  const admWhen = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); };
  const admPlural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  function admFits(r, anyone) {
    if (!anyone && ADM.who && r.user !== ADM.who) return false;
    if (ADM.days && Date.now() - new Date(r.created_at) > ADM.days * 864e5) return false;
    if (r.outcome !== undefined && ADM.outcome && (ADM.outcome === "bad" ? !admBad(r.outcome) : r.outcome !== ADM.outcome)) return false;
    const t = ADM.text.trim().toLowerCase();
    return !t || [r.question, r.understood, r.answer, r.comment, r.user].some(x => String(x || "").toLowerCase().includes(t));
  }
  function admBody(r, report) {
    const parts = ((r.scope && r.scope.parts) || []).map(p => `<span class="admpart">${esc(p.value)}${p.from ? ` <small>(${esc(p.from)})</small>` : ""}</span>`).join("");
    const facts = [r.query_type && `Type: ${r.query_type}`, !report && `Searched: ${Array.isArray(r.search_in) ? r.search_in.join(", ") : "all sources"}`].filter(Boolean);
    const shown = r.sources_shown || [];
    const tr = r.trace || {}, built = Object.entries(tr.origins || {}).map(([k, v]) => k === "table [T]" ? k : `${v} ${k}`).join(" · ");
    const tnum = tr.table && tr.table.totals ? Object.entries(tr.table.totals).slice(0, 14).map(([k, v]) => `${k} ${v}`).join(" · ") : "";
    return `<div class="admbody">
      ${report && r.comment ? `<div><div class="lbl">Their comment</div>${esc(r.comment)}</div>` : ""}
      <div><div class="lbl">Understood as</div>${r.understood ? esc(r.understood) : `<span class="note">Not recorded: the question stopped before MAIA read it.</span>`}${parts ? `<div>${parts}</div>` : ""}</div>
      ${facts.length ? `<div class="admmeta">${facts.map(f => `<span>${esc(f)}</span>`).join("")}</div>` : ""}
      ${built ? `<div><div class="lbl">Built from</div>${esc(built)}${tnum ? `<div class="admmeta"><span>${esc(tnum)}</span></div>` : ""}</div>` : ""}
      ${shown.length ? `<div><div class="lbl">Members shown (${shown.length})</div>${esc(shown.slice(0, 12).join(", "))}${shown.length > 12 ? ` and ${shown.length - 12} more` : ""}</div>` : ""}
      <div><div class="lbl">Answer</div><div class="admans">${r.answer ? esc(r.answer) : `<span class="note">No answer was given.</span>`}</div></div>
      ${r.request_id ? `<div class="admid">${esc(r.request_id)}</div>` : ""}
    </div>`;
  }
  function admRow(r, report) {
    const status = report ? (r.tags || []).map(t => ADM_TAGS[t] || t).join(" · ") || "Comment" : r.outcome || "";
    return `<details class="admrow"><summary><time datetime="${esc(r.created_at)}">${esc(admWhen(r.created_at))}</time><span class="p" title="${esc(r.user)}">${esc(r.user)}</span>
      <span class="q">${esc(r.question)}</span><span class="admoc${admBad(r.outcome) ? " bad" : ""}">${esc(status)}</span></summary>${admBody(r, report)}</details>`;
  }
  function paintAdmin() {
    const box = id => document.getElementById(id), msg = box("admMsg");
    const loaded = !!ADM.q;
    msg.innerHTML = ADM.err ? `<div class="admmsg bad">${esc(ADM.err)}<button class="btn" type="button" data-adm="reload">Retry</button></div>`
      : ADM.busy && !loaded ? `<div class="admmsg">Loading the question log…</div>`
      : ADM.log && ADM.log.ok === false ? `<div class="admmsg bad">Questions aren't being saved right now: ${esc(ADM.log.why || "the log can't be written")}.</div>` : "";
    box("admBody").hidden = !loaded;
    box("admReload").disabled = ADM.busy;
    if (!loaded) return;
    const qs = ADM.q.filter(r => admFits(r)), reports = ADM.fb.filter(r => admFits(r));
    const inView = ADM.view === "reports" ? reports : qs, bad = qs.filter(r => admBad(r.outcome)).length;
    box("admStats").innerHTML = [["Questions", qs.length], ["People", new Set(qs.map(r => r.user)).size], ["Went wrong", bad, bad > 0], ["Reports", reports.length]]
      .map(([k, n, warn]) => `<div class="admstat${warn ? " bad" : ""}"><span class="lbl">${k}</span><b>${n.toLocaleString()}</b></div>`).join("");
    const opts = (sel, first, vals, on) => { sel.innerHTML = first + vals.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(""); sel.value = on; };
    const users = [...new Set([...ADM.q, ...ADM.fb].map(r => r.user))].sort();
    opts(box("admWho"), `<option value="">Everyone</option>`, users.map(u => [u, u]), ADM.who);
    opts(box("admOut"), `<option value="">All outcomes</option><option value="bad">Went wrong</option>`, [...new Set(ADM.q.map(r => r.outcome).filter(Boolean))].sort().map(o => [o, o]), ADM.outcome);
    box("admOut").hidden = ADM.view === "reports";
    document.querySelectorAll("#admView button").forEach(b => {
      b.setAttribute("aria-pressed", String(b.dataset.view === ADM.view));
      b.textContent = b.dataset.view === "reports" ? `Reports (${reports.length.toLocaleString()})` : `Questions (${qs.length.toLocaleString()})`;
    });
    const none = ADM.who || ADM.outcome || ADM.days || ADM.text.trim()
      ? `<div class="admmsg">Nothing matches these filters.<button class="btn" type="button" data-adm="reset">Clear filters</button></div>`
      : `<div class="admmsg">${ADM.view === "reports" ? "Nobody has sent a report yet." : "Nobody has asked anything yet."}</div>`;
    const left = inView.length - ADM.shown;
    box("admList").innerHTML = inView.length ? inView.slice(0, ADM.shown).map(r => admRow(r, ADM.view === "reports")).join("")
      + (left > 0 ? `<button class="btn" type="button" data-adm="more">Show ${Math.min(left, ADM_STEP)} more (${left.toLocaleString()} left)</button>` : "") : none;
    box("admCap").textContent = ADM.q.length >= ADM_MAX ? `Showing the newest ${ADM_MAX.toLocaleString()} questions. The download has up to 5,000.` : "";
    const who = new Map();
    const at = u => who.get(u) || who.set(u, { n: 0, bad: 0, reports: 0, last: "" }).get(u);
    ADM.q.filter(r => admFits(r, true)).forEach(r => { const p = at(r.user); p.n++; p.bad += admBad(r.outcome) ? 1 : 0; if (r.created_at > p.last) p.last = r.created_at; });
    ADM.fb.filter(r => admFits(r, true)).forEach(r => { at(r.user).reports++; });
    box("admPeople").innerHTML = [...who].sort((a, b) => b[1].n - a[1].n).map(([u, p]) => `<button type="button" class="admperson" data-person="${esc(u)}" aria-pressed="${u === ADM.who}" title="${esc(u)}"><span>${esc(u)}</span><b>${p.n.toLocaleString()}</b>
      <small>${[p.last && `Last asked ${admWhen(p.last)}`, p.bad && `${p.bad} went wrong`, p.reports && admPlural(p.reports, "report")].filter(Boolean).map(esc).join(" · ")}</small></button>`).join("") || `<span class="note">Nobody in this view.</span>`;
  }
  async function loadAdmin() {
    ADM.busy = true; ADM.err = ""; paintAdmin();
    const get = async url => { const r = await fetch(url, { credentials: "same-origin" }); if (!r.ok) throw r.status; return r.json(); };
    try {
      const [q, fb, h] = await Promise.all([get(`/api/admin/questions?format=json&limit=${ADM_MAX}`), get(`/api/admin/feedback?format=json&limit=${ADM_MAX}`), get("/api/health").catch(() => null)]);
      ADM.q = q.questions || []; ADM.fb = fb.feedback || []; ADM.log = (h && h.question_log) || null;
    } catch (e) {
      ADM.err = e === 401 ? "Your login has expired. Reload the page to log in again." : e === 403 ? "This page is for admins." : "The question log couldn't be read. Please retry.";
    }
    ADM.busy = false; paintAdmin();
  }
  function renderAdmin() {
    const el = document.getElementById("pgAdmin");
    if (!el.dataset.built) {
      el.dataset.built = "1";
      el.innerHTML = `<div class="pgwrap wide adm">
        <header class="pghead"><div><div class="lbl">Admin · only admins can see this</div><h1>What people ask MAIA</h1>
          <p>Every question, who asked it, how MAIA understood it and what it answered. Open a row for the detail.</p></div>
          <div class="dlbox"><div class="btns"><a class="btn" href="#chat">Back to MAIA</a><button class="btn" type="button" id="admReload" data-adm="reload">Refresh</button><a class="btn" href="/api/admin/questions?limit=5000">Download questions</a><a class="btn" href="/api/admin/feedback?format=csv&amp;limit=5000">Download reports</a></div></div></header>
        <div id="admMsg"></div>
        <div id="admBody" class="admwrap" hidden>
          <div class="admstats" id="admStats"></div>
          <div class="admbar">
            <input type="search" id="admText" placeholder="Search questions, answers and people" aria-label="Search">
            <select id="admWho" aria-label="Person"></select>
            <select id="admOut" aria-label="Outcome"></select>
            <select id="admDays" aria-label="Period"><option value="0">All time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>
          </div>
          <div class="admgrid">
            <div class="admmain">
              <div class="seg" id="admView" role="group" aria-label="What to list"><button type="button" data-view="questions"></button><button type="button" data-view="reports"></button></div>
              <div class="admlist" id="admList"></div><span class="note" id="admCap"></span>
            </div>
            <aside class="admside" aria-label="People"><div class="lbl">People</div><div class="admlist" id="admPeople"></div></aside>
          </div>
        </div></div>`;
      const set = (key, value) => { ADM[key] = value; ADM.shown = ADM_STEP; paintAdmin(); };
      document.getElementById("admText").addEventListener("input", e => set("text", e.target.value));
      document.getElementById("admWho").addEventListener("change", e => set("who", e.target.value));
      document.getElementById("admOut").addEventListener("change", e => set("outcome", e.target.value));
      document.getElementById("admDays").addEventListener("change", e => set("days", +e.target.value));
      el.addEventListener("click", e => {
        const b = e.target.closest("[data-adm], [data-view], [data-person]");
        if (!b) return;
        if (b.dataset.view) set("view", b.dataset.view);
        else if (b.dataset.person != null) set("who", ADM.who === b.dataset.person ? "" : b.dataset.person);
        else if (b.dataset.adm === "reload") loadAdmin();
        else if (b.dataset.adm === "more") { ADM.shown += ADM_STEP; paintAdmin(); }
        else if (b.dataset.adm === "reset") { Object.assign(ADM, { who: "", outcome: "", days: 0, text: "", shown: ADM_STEP }); document.getElementById("admText").value = ""; document.getElementById("admDays").value = "0"; paintAdmin(); }
      });
    }
    if (!ADM.q && !ADM.busy) loadAdmin(); else paintAdmin();
  }
})();
