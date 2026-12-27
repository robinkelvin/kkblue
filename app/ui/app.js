"use strict";
const $ = s => document.querySelector(s), main = $("#main");
const h = s => String(s ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const KEY = { "X-FXS-Key": new URLSearchParams(location.search).get("key") || "" };      // proves that we are the app's own window
const answer = async r => { const j = await r.json(); if (!r.ok) throw Error(j.error); return j; };
const get = u => fetch(u, { headers: KEY }).then(answer);
const post = (u, b = {}) => fetch(u, { method: "POST", headers: { ...KEY, "Content-Type": "application/json" }, body: JSON.stringify(b) }).then(answer);

/* Errors go to app.log, so that a blank window can be explained. */
let told = 0;
const tell = text => { if (told++ < 20) post("/api/log", { text }).catch(() => {}); };
addEventListener("error", e => tell(`error: ${e.message} (${String(e.filename).split("/").pop()}:${e.lineno})`));
addEventListener("unhandledrejection", e => tell(`error: ${e.reason}`));
addEventListener("securitypolicyviolation", e => tell(`error: blocked ${e.violatedDirective} ${e.blockedURI}`));

let S = null, J = [], cfg = {}, st = {}, upd = null, stamp = -1;
let view = "week", sel = null, q = "", grp = "all", sort = ["chance", 1], asking = null;
const drafts = {};               // unsaved plans, per pair; own = the user changed a level
const FRAMES = { W: "1W", D: "1D", "4H": "240" };      // ours -> TradingView's
let frame = "W", bars = {}, shown = "", graph = null, host = null;
const sheets = {}, sheet = s => sheets[s] ||= { items: [], past: [] };      // drawings, per pair
const lastPrice = {};            // the last price shown, per pair

/* ---------- formatting ---------- */
const dp = p => p.price >= 1000 ? 2 : p.pip === .01 ? 3 : p.price >= 20 ? 3 : 5;
const px = (p, v) => v == null ? "–" : v.toFixed(dp(p));
const sgn = (v, d = 2) => { const s = Math.abs(v).toFixed(d); return (+s ? v > 0 ? "+" : "−" : "") + s; };
const pct = (v, d = 0) => (v * 100).toFixed(d) + "%";
const money = v => new Intl.NumberFormat("en-US", { style: "currency", currency: cfg.currency, maximumFractionDigits: v < 100 && cfg.currency !== "JPY" ? 2 : 0 }).format(v);
const when = (s, o = { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) => new Date(s * 1000).toLocaleString(LANG === "zh" ? "zh-CN" : "en-GB", o).replace(/(周.)(?=\d)/, "$1 ");
const runText = (p, short) => !p.dir ? t("runFlat") : t((p.dir > 0 ? "runUp" : "runDown") + (p.run === 1 ? "1" : short ? "S" : ""), { a: p.run });
const LISTS = ["rule", "far"], listed = p => LISTS.includes(p.list), rate = k => S.evidence.rows[k].win == null ? "–" : pct(S.evidence.rows[k].win);
const roomy = p => p.ratio >= S.evidence.rule.limit, past = p => S.evidence.rule[roomy(p) ? "room" : "tight"];      // enough room to 0.236, and how such signals did
const likely = p => p.odds != null && !p.over, better = p => p.odds - p.luck >= .03;      // better than a random week and side, by more than the error of the estimate
const whole = v => Math.round(v).toLocaleString("en-US");
const turn = p => `<span class="turn">${p.side > 0 ? "↑" : "↓"}<span class="w"> ${t(p.side > 0 ? "up" : "down")}</span></span>`;
const by = l => S.pairs.filter(p => p.list === l), cur = () => S.pairs.find(p => p.symbol === sel);

/* ---------- shell ---------- */
const ICONS = {
  week: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="2"/>',
  pairs: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/>',
  journal: '<path d="M3.5 2.5h7a2 2 0 0 1 2 2v9h-7a2 2 0 0 1-2-2zM6 6h4M6 9h4"/>',
  evidence: '<path d="M3 13.5V9M8 13.5V3M13 13.5V6.5"/>',
  news: '<path d="M2.5 3.5h9v9h-7a2 2 0 0 1-2-2zM11.5 6.5h2V11a1.5 1.5 0 0 1-3 0M5 6.5h4M5 9h4M5 11.5h2"/>',
  ai: '<path d="M8 2.2l1.3 3.4 3.4 1.3-3.4 1.3L8 11.6 6.7 8.2 3.3 6.9l3.4-1.3zM12.5 11l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z"/>',
};
const problem = () => h(STR["err_" + st.error] ? t("err_" + st.error) : st.error);
/* Writes only what has changed. The page asks for news all the time, and a button that is renewed
   between pressing and releasing the mouse never gets the click. */
const write = (s, html) => { const e = $(s); if (e.html !== html) e.innerHTML = e.html = html; };
function shell() {
  document.documentElement.lang = LANG === "zh" ? "zh-CN" : "en";
  const open = J.filter(r => r.status === "open").length;
  const n = { week: S ? by("rule").filter(p => !p.over).length : "", pairs: S ? S.pairs.length : "", journal: open || "", evidence: "", news: "", ai: "" };
  write("#tabs", Object.keys(n).map(k => `<button data-v="${k}" ${view === k ? 'aria-current="page"' : ""}><svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[k]}</svg><span>${t(k)}</span><span class="num">${n[k]}</span></button>`).join(""));
  write("#scan", t("refresh")); $("#scan").disabled = !!st.scanning;
  write("#lang", LANG === "zh" ? "English" : "中文");
  write("#status", st.scanning ? t("scanning", { a: st.done, b: st.total || "…" }) : st.error && S ? STR["err_" + st.error] ? problem() : t("scanFail") : S ? t("updated", { a: when(S.generated, { weekday: "short", hour: "2-digit", minute: "2-digit" }) }) + (S.errors.length ? " · " + t("missing", { a: names(S.errors) }) : "") : "");
  write("#ver", !upd ? "" : upd.update_available ? `<button class="link" id="upd">${t("update", { a: h(upd.latest) })}</button>` : "v" + h(upd.current));
}
function render() {
  main.className = S && view === "week" ? "weekly" : "";
  shell();
  if (!S) { main.innerHTML = `<header><h1>${t("first")}</h1><p class="soft">${st.error && !st.scanning ? problem() : t("firstSub")}</p></header><progress max="${st.total || 1}" value="${st.done || 0}"></progress>`; return; }
  ({ week: weekView, pairs: pairsView, journal: journalView, evidence: evidenceView, news: newsView, ai: aiView })[view]();
}

/* ---------- this week ---------- */
const names = ps => { const n = ps.slice(0, 3).map(p => h(p.name)); return ps.length > 3 ? n.join(LANG === "zh" ? "、" : ", ") + t("more", { a: LANG === "zh" ? ps.length : ps.length - 3 }) : n.length < 2 ? n.join("") : n.slice(0, -1).join(LANG === "zh" ? "、" : ", ") + t("and") + n.at(-1); };

/* Motion is for change only, and short. Nobody gets it who asked their system for less. */
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function flash(el, cls) { if (!el || still()) return; el.classList.remove("tick-up", "tick-dn"); void el.offsetWidth; el.classList.add(cls); }
const places = () => Object.fromEntries([...document.querySelectorAll(".side .pair")].map(b => [b.dataset.p, b.offsetTop]));
/* After a new scan, each pair slides from where it was to its new place, so a move up or down is seen. */
function slide(before) {
  if (still() || !Object.keys(before).length) return;
  document.querySelectorAll(".side .pair").forEach(b => {
    const y = before[b.dataset.p];
    if (y == null) b.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    else if (Math.abs(y - b.offsetTop) > 1) b.animate([{ transform: `translateY(${y - b.offsetTop}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.7,.2,1)" });
  });
}
function weekView() {
  const mine = by("rule"), first = mine.find(p => !p.over), th = S.theme, max = Math.max(3, ...S.strength.map(x => Math.abs(x.score))), before = places();
  if (!cur()) sel = S.pairs[0].symbol;
  main.innerHTML = `<div class="side">${first ? hero(first) : `<header><h1>${t(mine.length ? "h_over" : "h_none")}</h1></header>`}
  <section>${LISTS.map(k => !by(k).length ? "" : `<div class="group ${k}"><div class="row"><h2>${t("g_" + k)}</h2><span class="soft num" title="${t("oddsTip")}">${t("odds_" + k)}</span></div>${by(k).map((p, i) => pairRow(p, k === "rule" && !p.over ? i + 1 : "")).join("")}${k === "rule" && mine.filter(likely).length > 1 ? `<p class="soft">${t("order")}</p>` : ""}${k === "rule" && th && th.count > 2 ? `<p class="soft">${t("theme_" + th.side, { a: th.count, b: th.of, c: ccyName(th.ccy) })}</p>` : ""}</div>`).join("")}</section>
  <section><h2>${t("strength")}</h2><p class="soft">${t("strengthSub")}</p><div class="strength">${S.strength.map(x => `<div><span>${h(x.ccy)}</span><i><b class="${x.score < 0 ? "neg" : ""}" style="width:${Math.abs(x.score) / max * 50}%"></b></i><span class="num">${sgn(x.score, 1)}</span></div>`).join("")}</div></section>
  <p class="soft">${t("closed", { a: when(S.closed_at, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }), b: when(S.next_close) })}</p></div>
  <section class="work"><div class="board" id="detail"></div></section>`;
  slide(before);
  detail();
}
/* The answer to "which pair first": the top of the list, with what speaks for and against it at a glance. */
function hero(p) {
  const v = newsLean(p);
  return `<header class="hero"><h1><small>${t("heroFirst")}</small><span>${h(p.name)}</span><span class="hturn ${p.side > 0 ? "up" : "dn"}">${p.side > 0 ? "↑" : "↓"} ${t(p.side > 0 ? "up" : "down")}</span></h1>
  <div class="hstats"><div><b class="${likely(p) && better(p) ? "ok" : ""}">${likely(p) ? pct(p.odds) : "–"}</b><small>${likely(p) ? t("luck", { a: pct(p.luck) }) : t("odds_rule")}</small></div>
  <div><b class="${roomy(p) ? "ok" : ""}">${p.ratio.toFixed(2)}</b><small>${t("heroRR")}</small></div>
  <div><b class="${v && v === p.side ? "ok" : ""}">${v ? (v > 0 ? "↑ " : "↓ ") + t(v > 0 ? "b_bullish" : "b_bearish") : "–"}</b><small>${t("nTab")}</small></div></div>
  <p class="soft">${t(roomy(p) ? "hRoom" : "hTight", { a: p.ratio.toFixed(2), b: S.evidence.rule.limit })}</p></header>`;
}
/* The probability is grey unless it beats chance: a near target is always likely. */
const pairRow = (p, n) => `<button class="pair ${p.over ? "soft" : ""}" data-p="${h(p.symbol)}" aria-pressed="${p.symbol === sel}"><span class="rank num">${n}</span><span>${h(p.name)}<i> ${turn(p)}</i><small class="num"><span class="nbs">${badge(p)}</span>${runText(p, true)}${p.over ? "" : `<span class="more"> · ${p.list === "rule" ? `<span class="${roomy(p) ? "ok" : ""}">${t("rrS", { a: p.ratio.toFixed(2) })}</span>` : `${sgn(p.stretch)} ATR`}</span>`}</small></span><span class="end num">${likely(p) ? `<b class="${better(p) ? "ok" : ""}">${pct(p.odds)}</b><small>${t("luck", { a: pct(p.luck) })}</small>` : p.over ? `<small>${t("over_" + p.over)}</small>` : ""}</span></button>`;
/* The signal in one word. */
const tag = (p, long) => p.over ? `<b class="tag">${t("over_" + p.over)}</b>` : `<b class="tag ${p.list}">${t((long ? "c_" : "r_") + p.list)}</b>`;

/* What speaks for this pair and what does not, one line each. */
function reasons(p) {
  const far = Math.abs(p.stretch), run = p.run >= 3, cross = p.group === "cross", b = whole(p.atr / p.pip);
  return `<ul class="why">${[
    [run, runText(p), run ? "" : t("run3")],
    likely(p) && listed(p) && [better(p), t("oddsOf_" + p.list, { a: pct(p.odds) }), t(better(p) ? "luckLess" : "luckSame", { a: pct(p.luck) })],
    p.over ? [false, t("was_" + p.over), t("overTip")] : p.list === "rule" && [roomy(p), t("ratio", { a: p.ratio.toFixed(2) }), t("ratioTip", { a: S.evidence.rule.limit })],
    [far >= 2 && cross, t(p.stretch > 0 ? "far_above" : "far_below", { a: far.toFixed(2) }), far < 2 ? t("farBad", { b }) : p.group === "major" ? t("farMajor") : cross && run && p.dir * p.stretch > 0 ? t("farBoth", { a: rate("both") }) : t("farTip", { b })],
    listed(p) && !p.over && newsReason(p),
    p.group === "exotic" && [false, t("kindExotic"), t("kindExoticTip")],
  ].filter(Boolean).map(([ok, text, tip]) => `<li class="${ok ? "yes" : ""}"><span aria-hidden="true">${ok ? "✓" : "–"}</span><div>${text}<small>${tip}</small></div></li>`).join("")}</ul>`;
}
/* How cases like this one ended in the past. */
function record(p) {
  const far = Math.abs(p.stretch), { rows, buckets } = S.evidence;
  if (p.over) return "";
  if (p.list === "rule") return !likely(p) ? "" : t(past(p).mean > 0 ? "pastWon" : "pastLost", { a: pct(p.won), b: pct(1 / (1 + p.ratio)), c: Math.abs(past(p).mean * 100).toFixed(0) });
  const r = p.group === "exotic" ? p.run >= 3 && rows.streak_exotic : p.list === "far" ? rows.far : far >= 2 ? rows.far_major : buckets.find(b => far < b.hi);
  return !r || r.win == null ? "" : t("past", { a: pct(r.win), b: whole(r.n) });
}
/* The stop goes half an ATR beyond the run, or the last three weeks. The target is the 0.236 level of
   the rule; without a signal it is halfway back to the average. */
function defaults(p, side = p.side) {
  const entry = p.price, mine = p.list === "rule" && side === p.side, low = Math.min(p.low3, mine ? p.edge : p.low3, entry), high = Math.max(p.high3, mine ? p.edge : p.high3, entry);
  let target = mine && p.over !== "goal" ? p.goal : entry + (p.ema - entry) / 2;
  if (side * (target - entry) < .1 * p.atr) target = entry + side * p.atr;
  return { side, entry: px(p, entry), stop: px(p, side > 0 ? low - .5 * p.atr : high + .5 * p.atr), target: px(p, target), note: "" };
}
function size(p, d) {
  const e = +d.entry, s = +d.stop, g = +d.target, risk = d.side * (e - s), gain = d.side * (g - e);
  if (!(risk > 0 && gain > 0 && s > 0)) return { bad: "badPlan" };
  const quote = p.symbol.slice(3, 6), perLot = 1e5 * S.usd[quote] / S.usd[cfg.currency], unknown = [cfg.currency, quote].find(c => !S.usd[c]);      // never guess a rate: the lots would be wrong
  const lots = Math.floor(cfg.balance * cfg.risk / 100 / (risk * perLot) * 100 + 1e-6) / 100;
  return { lots, loss: lots * risk * perLot, win: lots * gain * perLot, rr: gain / risk, rp: risk / p.pip, gp: gain / p.pip, unknown, bad: unknown ? "noRate" : lots > 0 && isFinite(lots) ? null : "tooSmall" };
}
function detail() {
  const p = cur(), d = drafts[sel] ||= defaults(p);
  const level = k => `<label class="lv ${k}"><span>${t(k)}</span><input id="f-${k}" inputmode="decimal" autocomplete="off" value="${h(d[k])}"><small class="num" id="d-${k}"></small></label>`;
  $("#detail").innerHTML = `<div class="bar"><b class="sym">${h(p.name)}</b><span class="num sym" id="now"></span><span class="chg num" id="chg"></span><span class="soft" id="shut" hidden>${t("shut")}</span>
  ${listed(p) ? tag(p, true) + (p.over ? "" : `<span class="soft hint">${t(p.side > 0 ? "turnUp" : "turnDown")}</span>`) : `<span class="soft none">${t("c_none")}</span>`}
  <span class="acts"><span class="seg" role="group" aria-label="${t("frame")}">${Object.keys(FRAMES).map(f => `<button data-f="${f}" aria-pressed="${f === frame}">${t("f_" + f)}</button>`).join("")}</span><button class="btn icon" id="fit" title="${t("fit")}" aria-label="${t("fit")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5V5h2.5"/></svg></button><a class="btn" id="tv" target="_blank" rel="noopener" title="${t("tv")}"><span class="long">TradingView</span><span class="brief">TV</span> ↗</a><button class="btn icon" id="big" title="${t("big")}" aria-label="${t("big")}" aria-pressed="${document.body.classList.contains("big")}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5 9.3 6.7M2.5 13.5l4.2-4.2"/></svg></button></span>
  ${soon(p).length ? `<p class="warn">${t("eventsWarn", { a: soon(p).slice(0, 3).map(e => `${dayTime(e.t)} ${h(e.title)} (${h(e.ccy)})`).join(LANG === "zh" ? "；" : "; ") })}</p>` : ""}${p.late ? `<p class="warn">${t("late")}</p>` : ""}${p.noisy ? `<p class="warn">${t("noisy")}</p>` : ""}</div>
  <div class="plot"><div class="pens" role="group" aria-label="${t("pens")}">${Object.entries(PENS).map(([k, icon]) => `<button data-pen="${k}" title="${penName(k)}" aria-label="${penName(k)}"><svg viewBox="0 0 16 16" aria-hidden="true">${icon}</svg></button>`).join("")}</div>
  <div class="pane" id="plot"><div class="leg num" id="leg"></div><p class="msg soft" id="msg"></p><div class="menu" id="menu" role="menu" hidden></div><p class="toast" id="toast" role="status" hidden></p></div></div>
  <div class="dock ${dock}"><div class="dtabs seg" role="tablist"><button data-dock="plan" role="tab" aria-pressed="${dock === "plan"}">${t("plan")}</button><button data-dock="news" role="tab" aria-pressed="${dock === "news"}">${t("nTab")} <span class="num"></span></button></div><div id="pnews"></div><section><div class="row"><h2>${t("plan")}</h2><div class="seg"><button data-side="1" aria-pressed="${d.side > 0}">${t("buy")}</button><button data-side="-1" aria-pressed="${d.side < 0}">${t("sell")}</button></div></div>
  ${["target", "entry", "stop"].map(level).join("")}<p class="soft two"><span id="hint">${t("hint")}</span><button class="link" id="reset">${t("reset")}</button></p></section>
  <section><div class="form"><label>${t("balance")}<input id="f-balance" inputmode="decimal" value="${cfg.balance}"></label><label>${t("ccy")}<select id="f-currency">${["USD", "EUR", "GBP", "AUD", "NZD", "CAD", "CHF", "JPY", "SGD", "HKD", "CNY"].map(c => `<option ${c === cfg.currency ? "selected" : ""}>${c}</option>`).join("")}</select></label><label>${t("risk")}<input id="f-risk" inputmode="decimal" value="${cfg.risk}"></label></div>
  <div id="out"></div><div class="save"><input id="f-note" aria-label="${t("note")}" placeholder="${t("note")}" maxlength="300" value="${h(d.note)}"><button class="btn main" id="save">${t("save")}</button></div></section>
  <section><div class="row"><h2>${t("why")}</h2><span class="soft num">RSI ${p.rsi.toFixed(1)}</span></div>${reasons(p)}<p class="soft">${record(p)}</p></section></div>`;
  if (!host) host = Object.assign(document.createElement("div"), { className: "canvas" });
  host.setAttribute("role", "img"); host.setAttribute("aria-label", t("chartOf", { a: p.name }));
  $("#plot").prepend(host);
  graph ||= priceChart(host, { hover: legend, drag: dragTo, menu: openMenu, corner, drawn, pen: penState });
  graph.ink.magnet = cfg.magnet; candles(); penState(); open(); paneNews();
  if (listed(p) && N?.ai) ensureBrief(p);
}

/* ---------- drawing tools ---------- */
const PENS = {
  move: '<path d="M4 2.3v10.4l2.8-2.6 1.7 3.7 1.8-.8-1.7-3.6h3.8z"/>',
  line: '<path d="M4.7 11.3l6.6-6.6"/><circle cx="3.6" cy="12.4" r="1.5"/><circle cx="12.4" cy="3.6" r="1.5"/>',
  ray: '<path d="M4.3 11.7l2.6-2.6M9.1 6.9l5-5"/><circle cx="3.2" cy="12.8" r="1.5"/><circle cx="8" cy="8" r="1.5"/>',
  level: '<path d="M1.5 8h4.9M9.6 8h4.9"/><circle cx="8" cy="8" r="1.5"/>',
  zone: '<path d="M4.9 4H13v6.6M11.1 12H3V5.5"/><circle cx="3" cy="4" r="1.5"/><circle cx="13" cy="12" r="1.5"/>',
  fib: '<path d="M4.6 2.8h9.9M1.5 6.3h13M1.5 9.7h13M1.5 13.2h9.9"/><circle cx="3" cy="2.8" r="1.5"/><circle cx="13" cy="13.2" r="1.5"/>',
  ruler: '<path d="M10.6 1.9l3.5 3.5-8.7 8.7-3.5-3.5zM8.4 4.1l1.5 1.5M6.2 6.3l1.5 1.5M4 8.5L5.5 10"/>',
  magnet: '<path d="M3 2.5v5.5a5 5 0 0 0 10 0V2.5h-3v5.5a2 2 0 0 1-4 0V2.5zM3 5.3h3M10 5.3h3"/>',
  trash: '<path d="M2.8 4.3h10.4M6.3 4.3V2.7h3.4v1.6M4.1 4.3l.7 9h6.400l.7-9M6.8 6.8v4M9.2 6.8v4"/>',
};
const penName = k => t("pen_" + k) + ({ line: "T", level: "H", fib: "F" }[k] ? ` (${/Mac/.test(navigator.platform) ? "⌥" : "Alt+"}${{ line: "T", level: "H", fib: "F" }[k]})` : "");
const penState = () => document.querySelectorAll("[data-pen]").forEach(b => { const k = b.dataset.pen; if (k !== "trash") b.setAttribute("aria-pressed", k === "magnet" ? graph.ink.magnet : k === (graph.ink.pen || "move")); });
function penClick(k) {
  if (k === "trash") graph.ink.erase();
  else if (k === "magnet") { cfg.magnet = graph.ink.magnet = !graph.ink.magnet; saveCfg(); penState(); }
  else graph.ink.use(k === "move" || k === graph.ink.pen ? null : k);
}
let saving = Promise.resolve(), toastTimer;
const save = (u, b) => { saving = saving.then(() => post(u, b)).catch(() => toast("notSaved")); };      // one after the other, so an older state never arrives last
const saveCfg = () => save("/api/settings", cfg);
function drawn(gone) { toast(gone && "erased", true); save("/api/drawings", { symbol: sel, items: graph.ink.sheet.items }); }
function toast(k, undo) {
  const m = $("#toast"); clearTimeout(toastTimer); if (!m) return;
  m.hidden = !k; m.innerHTML = k ? t(k) + (undo ? ` <button class="link" id="undo">${t("undo")}</button>` : "") : "";
  toastTimer = setTimeout(() => { m.hidden = true; }, 6000);
}
const corner = () => { const l = $("#leg"); return l ? [l.offsetLeft + l.offsetWidth, l.offsetTop + l.offsetHeight] : [0, 0]; };

/* What the inputs say, turned into lots, money and lines on the chart. */
function sized() {
  const p = cur(), d = drafts[sel], z = size(p, d), n = whole, ok = z.bad !== "badPlan", cash = ok && !z.bad;
  $("#out").innerHTML = z.bad ? `<p class="warn">${t(z.bad, { a: h(z.unknown) })}</p>` : `<div class="size"><b>${z.lots.toFixed(2)}</b><span>${t("lots")}</span><span class="end">${t("rr")} <b>${z.rr.toFixed(2)}</b></span></div><div class="rrbar" aria-hidden="true"><i style="flex:1"></i><b style="flex:${Math.min(z.rr, 8).toFixed(3)}"></b></div><p class="soft">${t("sizeSub", { a: money(z.loss), b: money(z.win), c: pct(1 / (1 + z.rr)) })}</p>`;
  $("#save").disabled = !!z.bad; $("#hint").hidden = !!d.own; $("#reset").hidden = !d.own;
  $("#d-stop").textContent = ok ? `${n(z.rp)} ${t("pips")}` : ""; $("#d-target").textContent = ok ? `${n(z.gp)} ${t("pips")}` : "";
  if (bars[sel + frame]) graph.plan({ entry: +d.entry, stop: +d.stop, target: +d.target, ok, atr: p.atr, pips: t("pips"), label: {
    target: t("target") + (ok ? ` +${n(z.gp)} ${t("pips")}` : "") + (cash ? ` · ${money(z.win)}` : ""), stop: t("stop") + (ok ? ` −${n(z.rp)} ${t("pips")}` : "") + (cash ? ` · −${money(z.loss)}` : ""),
    entry: t(d.side > 0 ? "buy" : "sell") + (cash ? ` ${z.lots.toFixed(2)} ${t("lots")}` : "") } });
}
function legend(b) {
  const rows = bars[sel + frame]?.bars, leg = $("#leg"); if (!rows?.length || !leg) return;
  const p = cur(), r = b || rows.at(-1), i = b ? rows.indexOf(b) : rows.length - 1, was = rows[i - 1]?.[4] ?? r[1], ch = r[4] - was, tone = ch < 0 ? "dn" : "up";
  leg.innerHTML = `<div>${["o", "hi", "lo", "c"].map((k, j) => `<span>${t(k)} <b class="${tone}">${px(p, r[j + 1])}</b></span>`).join("")}<b class="${tone}">${sgn(ch / was * 100)}%</b></div><div><span><i></i>${t("avg")} ${px(p, r[5])}</span><span><i class="area"></i>${t("band")}</span></div>`;
}
/* Draws whatever has been fetched so far. The zoom is only reset for a new pair or timeframe.
   fresh: also overwrite the box being typed in. */
function candles(fresh) {
  const p = cur(), d = drafts[sel], key = sel + frame, data = bars[key], rows = data?.bars;
  if (!d.own) Object.assign(d, defaults(p, d.side), { note: d.note });
  for (const k of ["entry", "stop", "target"]) if (fresh || document.activeElement !== $("#f-" + k)) $("#f-" + k).value = d[k];
  $("#now").textContent = px(p, p.price); $("#shut").hidden = data?.open !== false;
  if (lastPrice[sel] != null && lastPrice[sel] !== p.price) flash($("#now"), p.price > lastPrice[sel] ? "tick-up" : "tick-dn");
  const prev = rows?.length > 1 ? rows.at(-2)[4] : null, chg = prev ? (p.price - prev) / prev * 100 : null;      // against the last close of this timeframe
  $("#chg").textContent = chg == null ? "" : sgn(chg) + "%"; $("#chg").className = "chg num " + (chg > 0 ? "up" : chg < 0 ? "dn" : "");
  lastPrice[sel] = p.price;
  $("#tv").href = `https://www.tradingview.com/chart/?symbol=${sel.replace("=X", "")}&interval=${FRAMES[frame]}`;
  say(rows && !rows.length ? "noBars" : "");
  graph.ink.sheet = sheet(sel);
  if (rows) {
    graph.bars(rows, dp(p), p.pip, frame !== "W");
    graph.levels([[data.resistance, "res"], [data.support, "sup"]].filter(x => x[0]).map(([v, k]) => ({ v, name: t(k) })));
    graph.run(frame === "W" && p.run >= 3 ? { week: p.week, n: p.run, dir: p.dir } : null);
    if (!shown) tell(`ready after ${Math.round(performance.now())} ms`);
    if (shown !== key) { shown = key; graph.fit(); }
  }
  sized(); legend();
}
async function load(live) {
  const s = sel, f = frame, kept = bars, r = await get(`/api/bars?symbol=${encodeURIComponent(s)}&frame=${f}${live ? "&live=1" : ""}`).catch(() => null);
  if (!r?.bars) return;
  if (r.bars.length || live) kept[s + f] = r;                // also when the user has moved on: they may come back
  if (s !== sel || f !== frame) return;
  if (r.price) cur().price = r.price;
  if (view === "week" && $("#plot")) candles();
}
async function open() {
  const key = sel + frame, here = () => key === sel + frame, waiting = () => !bars[key] && here();
  if (waiting()) await load();
  if (waiting()) { graph.clear(); say("loading"); }          // nothing cached: do not leave the last pair on screen
  else await new Promise(done => setTimeout(done, 250));      // no live price for pairs that are only leafed past
  if (here()) await load(true);
  if (waiting()) say("noBars");
}
const say = k => { const m = $("#msg"); if (m) m.textContent = k && t(k); };
/* A level changed on the chart, in the menu or with the arrow keys. */
function put(k, v) { const p = cur(), d = drafts[sel]; d[k] = px(p, v); d.own = true; $("#f-" + k).value = d[k]; sized(); }
function dragTo(k, v) {
  const p = cur(), d = drafts[sel], e = +d.entry, gap = p.pip, lo = Math.min(+d.stop, +d.target), hi = Math.max(+d.stop, +d.target);
  if (k === "entry") return put(k, Math.min(Math.max(v, lo + gap), hi - gap));
  put(k, (k === "stop") === (d.side > 0) ? Math.min(v, e - gap) : Math.max(v, e + gap));      // a stop cannot cross the entry
}
function openMenu(v, x, y, { fib, drawing }) {
  const p = cur(), d = drafts[sel], k = d.side * (v - d.entry) > 0 ? "target" : "stop", m = $("#menu");
  m.innerHTML = [k, "entry"].map(k => `<button role="menuitem" data-set="${k}" data-at="${v}">${t("setTo", { a: t(k).toLowerCase(), b: px(p, v) + (fib == null ? "" : ` (Fib ${fib})`) })}</button>`).join("") + (drawing ? `<button role="menuitem" data-pen="trash">${t("delOne")}</button>` : "");
  m.hidden = false; m.style.left = Math.min(x, host.clientWidth - m.offsetWidth - 4) + "px"; m.style.top = Math.min(y, host.clientHeight - m.offsetHeight - 4) + "px";
  m.firstChild.focus();
}
function setAt(k, v) {
  const d = drafts[sel], by = v - d.entry, inside = (v - d.stop) * (v - d.target) < 0;
  if (k === "entry" && !inside) for (const o of ["stop", "target"]) put(o, +d[o] + by);      // move the whole plan
  put(k, v);
}
function full(on) { document.body.classList.toggle("big", on); $("#big").setAttribute("aria-pressed", on); }
function pick(s) { sel = s; if (view !== "week") { view = "week"; render(); scrollTo(0, 0); } else { document.querySelectorAll(".pair").forEach(b => b.setAttribute("aria-pressed", b.dataset.p === s)); detail(); } }

/* ---------- all pairs ---------- */
function pairsView() {
  main.innerHTML = `<div class="wide" style="gap:18px"><header style="margin:0"><h1>${t("pairs")}</h1><p class="soft">${t("exoticNote")}</p></header><div class="tools"><input id="q" type="search" aria-label="${t("search")}" placeholder="${t("search")}" value="${h(q)}"><div class="seg">${["all", "major", "cross", "exotic"].map(g => `<button data-g="${g}" aria-pressed="${g === grp}">${t(g)}</button>`).join("")}</div></div><div class="scroll" id="tbl"></div></div>`;
  pairsTable();
}
function pairsTable() {
  const key = { name: p => p.name, chance: p => S.pairs.indexOf(p), run: p => p.dir * p.run, stretch: p => Math.abs(p.stretch), rsi: p => p.rsi }[sort[0]], n = q.toUpperCase().replace(/[^A-Z]/g, "");
  const ps = S.pairs.filter(p => (grp === "all" || p.group === grp) && p.symbol.includes(n)).sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sort[1]);
  const th = (k, l) => `<th ${k === "chance" ? 'class="l"' : ""} aria-sort="${sort[0] === k ? (sort[1] > 0 ? "ascending" : "descending") : "none"}"><button data-sort="${k}">${l}${sort[0] === k ? (sort[1] > 0 ? " ↑" : " ↓") : ""}</button></th>`;
  $("#tbl").innerHTML = !ps.length ? `<p class="soft">${t("noMatch")}</p>` : `<table><thead><tr>${th("name", t("pair"))}${th("chance", t("chance"))}${th("run", t("run"))}${th("stretch", t("stretch"))}${th("rsi", "RSI")}<th>${t("price")}</th></tr></thead><tbody>${ps.map(p => `<tr data-s="${h(p.symbol)}"><td><button class="link" style="color:inherit;text-decoration:none">${h(p.name)}</button></td><td class="l">${listed(p) ? `${tag(p)}${p.over ? "" : ` &nbsp;${turn(p)}`}` : `<span class="soft">–</span>`}</td><td>${p.dir ? sgn(p.dir * p.run, 0) : "0"}</td><td>${sgn(p.stretch)}</td><td>${p.rsi.toFixed(1)}</td><td>${px(p, p.price)}</td></tr>`).join("")}</tbody></table>`;
}

/* ---------- journal ---------- */
function journalView() {
  const c = J.filter(r => r.r != null), sum = c.reduce((a, r) => a + r.r, 0);
  main.innerHTML = `<div class="wide" style="gap:24px"><h1>${t("journal")}</h1>${!J.length ? `<p class="empty">${t("jEmpty")}</p>` : `${!c.length ? "" : `<div><div class="figs"><div><b>${c.length}</b>${t("jClosed")}</div><div><b>${pct(c.filter(r => r.r > 0).length / c.length)}</b>${t("jWin")}</div><div><b>${sgn(sum / c.length)}R</b>${t("jAvg")}</div><div><b>${sgn(sum, 1)}R</b>${t("jSum")}</div></div>${c.length < 30 ? `<p class="soft" style="margin-top:10px">${t("jFew")}</p>` : ""}</div>`}
  <div class="scroll"><table><thead><tr><th>${t("pair")}</th><th class="l">${t("opened")}</th><th>${t("entry")}</th><th>${t("stop")}</th><th>${t("target")}</th><th>${t("lotsCol")}</th><th class="l">${t("result")}</th><th></th></tr></thead><tbody>${J.map(r => { const p = S.pairs.find(x => x.symbol === r.symbol) || { price: r.entry, pip: .0001 }; return `<tr><td>${h(r.name)} <span class="soft">${t(r.side > 0 ? "buy" : "sell")}</span>${r.note ? `<br><span class="soft" style="white-space:normal">${h(r.note)}</span>` : ""}</td><td class="l">${dayName(h(r.opened))}</td><td>${px(p, r.entry)}</td><td>${px(p, r.stop)}</td><td>${px(p, r.target)}</td><td>${r.lots.toFixed(2)}</td><td class="l">${t("st_" + r.status)}${r.r != null ? ` ${sgn(r.r)}R` : ""}</td><td><span class="acts">${asking === "c" + r.id ? `<input id="cp" aria-label="${t("price")}" inputmode="decimal" value="${px(p, p.price)}"><button class="link" data-close="${r.id}">${t("ok")}</button>` : r.status === "open" ? `<button class="link" data-ask="c${r.id}">${t("closeBtn")}</button>` : ""}${asking === "d" + r.id ? `<button class="link warn" data-del="${r.id}">${t("delSure")}</button>` : `<button class="link" data-ask="d${r.id}">${t("del")}</button>`}</span></td></tr>`; }).join("")}</tbody></table></div>`}</div>`;
}

/* ---------- evidence ---------- */
function evidenceView() {
  const e = S.evidence, two = [e.rule.room, e.rule.tight], name = i => t(i ? "s_tight" : "s_room", { a: e.rule.limit }), max = Math.max(...e.buckets.map(b => Math.abs(b.mean || 0)), .01);
  const num = v => v.toLocaleString("en-US"), table = (heads, rows) => `<div class="scroll"><table><thead><tr>${heads.map(x => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(x => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  main.innerHTML = `<div class="wide"><header style="margin:0"><h1>${t("eTitle")}</h1><p class="soft">${t("eSub", { a: e.from?.slice(0, 4) || "–" })}</p></header>
  <section><h2>${t("eRule")}</h2><p class="soft">${t("eRuleSub")}</p>${table([t("signal"), t("odds_rule"), t("random"), t("jWin"), t("need"), `${t("jAvg")} (R)`, t("sample"), t("tstat")], two.map((x, i) => [name(i), pct(x.hit), pct(x.luck), pct(x.win), pct(x.need), sgn(x.mean), num(x.n), sgn(x.t, 1)]))}<p class="soft" style="margin-top:8px">${t("tnote", { a: e.rule.room.t, b: e.rule.limit })}</p></section>
  <section><h2>${t("eOdds")}</h2><p class="soft">${t("eOddsSub")}</p>${table([t("signal"), t("said"), t("reached"), t("random"), t("sample")], e.check.map(([k, a, b, ...x]) => [t(!a ? "under" : b === 1 ? "above" : "from", { a: pct(a || b), b: pct(b), c: t("g_" + k) }), ...x.slice(0, 3).map(v => pct(v)), num(x[3])]))}</section>
  <section><h2>${t("eCurve")}</h2><p class="soft">${t("eCurveSub")}</p><p class="legend num" id="cleg" style="margin:10px 0"></p><svg id="curve" role="img" aria-label="${t("eCurve")}"></svg></section>
  <section><h2>${t("eRate")}</h2><p class="soft">${t("eRateSub")}</p>${table([t("signal"), t("winr"), `${t("net")} (ATR)`, t("sample"), t("tstat")], ["both", "far", "far_major", "streak_exotic", "baseline"].map(k => [k, e.rows[k]]).map(([k, x]) => [t("s_" + k), x.win == null ? "–" : pct(x.win, 1), x.net == null ? "–" : sgn(x.net), num(x.n), x.t == null ? "–" : sgn(x.t, 1)]))}</section>
  <section><h2>${t("eEra")}</h2>${table([t("era"), `${name(0)} (R)`, `${name(1)} (R)`, t("eraFar")], e.eras.map((x, i) => [`${x.from}–${x.to === "9999" ? t("now") : x.to - 1}`, ...two.map(r => sgn(r.eras[i])), x.far == null ? "–" : pct(x.far)]))}</section>
  <section><h2>${t("eBuckets")}</h2><p class="soft">${t("eBucketsSub")}</p><div class="bars">${e.buckets.map(b => `<div class="${b.lo >= 2 ? "hot" : ""}"><span>${b.hi > 9 ? `${b.lo}+` : `${b.lo}–${b.hi}`} ATR</span><i><b style="width:${Math.max(0, b.mean || 0) / max * 100}%"></b></i><span class="num">${b.mean == null ? "–" : sgn(b.mean)}</span></div>`).join("")}</div></section>
  <section><h2>${t("eLimits")}</h2><ul>${["l1", "l0", "l5", "l2", "l3", "l4"].map(k => `<li>${t(k, { a: e.rule.limit })}</li>`).join("")}</ul></section><p class="soft">Charts: TradingView Lightweight Charts™, © 2025 TradingView, Inc.</p></div>`;
  drawCurve();
}
function drawCurve() {
  const e = S.evidence.rule, svg = $("#curve"); if (!svg) return;
  const ss = [["s_room", "var(--blue)", e.room], ["s_tight", "#8a8a8a", e.tight]].map(([k, color, r]) => ({ name: t(k, { a: e.limit }), color, curve: r.sum.map((v, i) => [`${2001 + i}-12-31`, v]) }));
  const leg = i => $("#cleg").innerHTML = (i == null ? "" : `<span>${2001 + i}</span>`) + ss.map(s => `<span><i style="background:${s.color}"></i>${s.name}${i == null ? "" : ` ${sgn(s.curve[i][1], 0)}R`}</span>`).join("");
  leg(null); lineChart(svg, ss, leg);
}

/* ---------- news ---------- */
/* Every headline has been read by the AI once: impact, and which currencies it pushes up or down.
   For a pair that becomes long or short: what pushes the first currency up or the second down is long. */
let N = null, dock = "plan", nCcy = "all", nTop = true;
const MAJORS = ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "NZD"], WEIGH = { high: 3, medium: 2, low: 0 };
const legs = p => [p.symbol.slice(0, 3), p.symbol.slice(3, 6)];
const push = (x, p) => { const m = x.ai?.moves || {}, [a, b] = legs(p); return Math.sign((m[a] || 0) - (m[b] || 0)); };
const about = (x, p) => { const [a, b] = legs(p); return x.ai ? push(x, p) !== 0 : x.ccy.includes(a) || x.ccy.includes(b); };
const pairNews = p => (N?.items || []).filter(x => about(x, p));
const recent = x => x.t * 1000 > Date.now() - 7 * 86400e3;
const weight = x => WEIGH[x.ai?.impact || "low"] * (x.t * 1000 > Date.now() - 72 * 3600e3 ? 1 : .5);          // the last three days count double
const pairNet = p => pairNews(p).filter(recent).reduce((n, x) => n + push(x, p) * weight(x), 0);
const ccyNet = c => (N?.items || []).filter(recent).reduce((n, x) => n + (x.ai?.moves?.[c] || 0) * weight(x), 0);
const level = v => Math.abs(v) >= 9 ? 3 : Math.abs(v) >= 5 ? 2 : 1, leanWord = v => t("a_" + level(v));
const web = u => /^https?:\/\//.test(u || "") ? h(u) : "";
const coming = cs => (N?.calendar || []).filter(e => e.impact === "High" && e.t * 1000 > Date.now() - 1800e3 && cs.includes(e.ccy));
const soon = p => coming(legs(p)).filter(e => e.t * 1000 < Date.now() + 7 * 86400e3);
const dayTime = s => when(s, { weekday: "short", hour: "2-digit", minute: "2-digit" });
const ago = s => { const m = Math.max(1, Math.round((Date.now() / 1000 - s) / 60)); return m < 60 ? t("agoM", { a: m }) : m < 1440 ? t("agoH", { a: Math.round(m / 60) }) : dayTime(s); };
const left = s => { const m = Math.round((s - Date.now() / 1000) / 60); if (m <= 0) return t("nNow"); const d = Math.floor(m / 1440), hh = Math.floor(m % 1440 / 60), mm = m % 60; return t("inT", { a: d ? t("dh", { a: d, b: hh }) : hh ? t("hm", { a: hh, b: mm }) : t("mm", { a: mm }) }); };
const impTag = x => x.ai ? `<span class="imp ${x.ai.impact}">${t("imp_" + x.ai.impact)}</span>` : `<span class="imp">${t("nUnread")}</span>`;
const moves = x => Object.entries(x.ai?.moves || {}).map(([c, v]) => `<span class="mv ${v > 0 ? "up" : "dn"}">${c}${v > 0 ? "↑" : "↓"}</span>`).join(" ");
const whyOf = x => x.ai ? h(x.ai[LANG === "zh" ? "why_zh" : "why_en"]) : "";
const title = x => x.link ? `<a href="${web(x.link)}" target="_blank" rel="noopener">${h(x.title)}</a>` : h(x.title);
/* What went wrong with the AI, in words the user can act on. */
const aiErr = e => { const m = /^signin:(\w+)$/.exec(e || ""); return m && PROGRAM[m[1]] ? t("aiNeedSignIn", { a: PROGRAM[m[1]][0], b: `<code>${PROGRAM[m[1]][1]}</code>` }) : h(e); };
const newsState = () => N?.running ? t(N.step === "ai" ? "nReading" : "nFetching") : N?.error ? (N.error === "offline" ? t("nOffline") : t("nFail", { a: aiErr(N.error) })) : "";

/* The brief of a pair, written by the AI when the pair is opened and kept by the app until something important changes. */
const B = {};
async function ensureBrief(p, force) {
  const s = p.symbol, r = await post("/api/brief", { symbol: s, force: !!force }).catch(e => ({ error: e.message, brief: B[s]?.brief }));
  B[s] = r;
  if (sel === s && view === "week" && $("#pnews")) paneNews();
  if (r.running) setTimeout(() => { if (sel === s) ensureBrief(p); }, 2500);
}
const leanTag = (c, l) => `<span>${h(c)} <b class="${l === "bullish" ? "up" : l === "bearish" ? "dn" : "soft"}">${l === "bullish" ? "↑" : l === "bearish" ? "↓" : "–"} ${t("b_" + l)}</b></span>`;
function briefCard(p) {
  const r = B[p.symbol], b = r?.brief, [base, quote] = legs(p);
  if (!r) return listed(p) ? "" : `<p><button class="btn" data-brief="write">${t("bWrite")}</button></p>`;
  if (r.empty) return `<p class="soft">${t("bNone", { a: base, b: quote })}</p>`;
  const byId = Object.fromEntries([...(N?.items || []), ...(N?.calendar || [])].map(x => [x.id, x]));
  const src = b ? b.sources.map((id, i) => byId[id] ? (byId[id].link ? `<a class="link" href="${web(byId[id].link)}" target="_blank" rel="noopener" title="${h(byId[id].title)}">${i + 1}</a>` : `<span title="${h(byId[id].title)}">${i + 1}</span>`) : "").filter(Boolean).join(" ") : "";
  const zh = LANG === "zh", pl = b?.pair_lean;
  return `<div class="bcard ${r.running && b ? "old" : ""}"><div class="row"><h2>${t("bTitle")}</h2>${b ? `<span class="soft tiny">${h(t("aiN_" + b.channel))} · ${ago(b.at)}</span>` : ""}</div>
  ${r.running ? `${b ? `<div class="busybar" aria-hidden="true"></div>` : ""}<p class="soft">${t("bWriting", { a: h(p.name) })}</p>${b ? "" : `<div class="skel" aria-hidden="true"><i></i><i></i><i></i></div>`}` : ""}${r.error ? `<p class="warn">${t("bFail", { a: aiErr(r.error) })}</p>` : ""}
  ${b ? `<div class="bleans">${leanTag(base, b.base_lean)}${leanTag(quote, b.quote_lean)}<span>${h(p.name)} <b class="${pl === "up" ? "up" : pl === "down" ? "dn" : "soft"}">${pl === "up" ? "↑" : pl === "down" ? "↓" : "–"} ${t("pl_" + pl)}</b></span></div>
  <p>${h(zh ? b.summary_zh || b.summary_en : b.summary_en)}</p>${(zh ? b.event_risk_zh : b.event_risk_en) ? `<p class="risk"><b>${t("bRisk")}</b> ${h(zh ? b.event_risk_zh : b.event_risk_en)}</p>` : ""}
  ${src ? `<p class="soft">${t("bSrc")} ${src}</p>` : ""}` : ""}
  ${!r.running && (b || r.error) ? `<p class="soft tiny">${b ? t("newsTip") + " " : ""}<button class="link" data-brief="again">${t("bAgain")}</button></p>` : ""}</div>`;
}

const newsLean = p => { const b = B[p.symbol]?.brief; if (b) return { up: 1, down: -1 }[b.pair_lean] || 0; const v = pairNet(p); return Math.abs(v) < 3 ? 0 : Math.sign(v); };
/* The marker in the list: where this week's headlines push the pair, if they clearly do. */
function badge(p) {
  const v = pairNet(p); if (Math.abs(v) < 3 || p.over) return "";
  return `<span class="nb ${Math.sign(v) === p.side ? "ok" : ""}">${t(v > 0 ? "nbUp" : "nbDown")}</span> · `;
}
/* The news line under "why". */
function newsReason(p) {
  const b = B[p.symbol]?.brief;
  if (b) { const d = { up: 1, down: -1 }[b.pair_lean] || 0; return [d !== 0 && d === p.side, t("briefLine", { a: h(p.name), b: t("pl_" + b.pair_lean) }), h(LANG === "zh" ? b.event_risk_zh || b.event_risk_en : b.event_risk_en) + " " + t("newsTip")]; }
  if (!N?.items?.some(x => x.ai)) return null;
  const v = pairNet(p), s = Math.abs(v) < 3 ? 0 : Math.sign(v), top = pairNews(p).filter(recent).sort((a, b) => WEIGH[b.ai?.impact || "low"] - WEIGH[a.ai?.impact || "low"] || b.t - a.t)[0];
  return [s !== 0 && s === p.side, s ? t(s > 0 ? "newsUp" : "newsDown", { a: h(p.name), b: leanWord(v) }) : t("newsFlat", { a: h(p.name) }), (top ? h(top.title) + " " : "") + t("newsTip")];
}
/* The 消息 tab beside the plan: this pair's headlines, each with its impact and direction for the pair. */
function pairNewsPane(p) {
  const list = pairNews(p).slice(0, 40), next = soon(p)[0], read = N?.items?.some(x => x.ai);
  return `<section class="pnews">${next ? `<p class="count">⏱ <b>${h(next.title)}</b> (${h(next.ccy)}) · <span data-left="${next.t}">${left(next.t)}</span>${next.forecast || next.previous ? `<small>${t("fc")} ${h(next.forecast) || "–"} · ${t("pv")} ${h(next.previous) || "–"}</small>` : ""}</p>` : ""}
  ${N?.ai ? briefCard(p) : ""}${newsState() ? `<p class="${N.error && !N.running ? "warn" : "soft"}">${newsState()}</p>` : ""}${!N?.ai ? `<p class="soft">${t("nNoAiShort")} <button class="link" data-v="ai">${t("nGoAi")}</button></p>` : ""}
  ${!list.length ? `<p class="soft">${t("nNoPair", { a: h(p.name) })}</p>` : `<ul class="nlist">${list.map(x => { const d = push(x, p); return `<li class="${fresh.has(x.id) ? "fresh" : ""}"><div class="meta">${impTag(x)}${x.ai ? d ? `<span class="dir ${d > 0 ? "up" : "dn"}">${d > 0 ? "↑" : "↓"} ${t(d > 0 ? "b_bullish" : "b_bearish")}</span>` : "" : ""}<span class="soft">${ago(x.t)} · ${h(x.source)}</span></div>${title(x)}${whyOf(x) ? `<small>${whyOf(x)}</small>` : ""}</li>`; }).join("")}</ul>`}
  ${read ? `<p class="soft tiny">${t("newsTip")}</p>` : ""}</section>`;
}
let seen = null, fresh = new Set();      // headlines already shown, and those that just came in
async function loadNews() {
  const was = JSON.stringify(N); N = await get("/api/news").catch(() => N);
  const ids = (N?.items || []).map(x => x.id);
  if (seen) { fresh = new Set(ids.filter(id => !seen.has(id))); if (fresh.size) setTimeout(() => fresh.clear(), 4000); }
  seen = new Set(ids);
  if (JSON.stringify(N) !== was && S) {
    if (view === "news") newsView();
    else if (view === "week" && $("#detail")) { document.querySelectorAll(".pair").forEach(b => { const p = S.pairs.find(x => x.symbol === b.dataset.p), n = b.querySelector(".nbs"); if (p && n) n.innerHTML = badge(p); }); paneNews(); if (N?.ai && cur() && (listed(cur()) || B[sel]?.brief) && !B[sel]?.running) ensureBrief(cur()); }
  }
  if (N?.running) setTimeout(loadNews, 2000);
}
/* Renews only the news parts of the pair view, so a plan being typed is left alone. */
function paneNews() {
  const p = cur(), box = $("#pnews"), tab = $("[data-dock=news] .num"); if (!p || !box) return;
  box.innerHTML = pairNewsPane(p); if (tab) tab.textContent = pairNews(p).filter(x => x.ai && x.ai.impact !== "low" && recent(x)).length || "";
  const why = document.querySelector(".why"); if (why) why.outerHTML = reasons(p);
}
setInterval(() => document.querySelectorAll("[data-left]").forEach(e => { e.textContent = left(+e.dataset.left); }), 30000);

/* The News page: every headline as it comes in, filtered by currency and impact. */
function newsView() {
  if (!N) { main.innerHTML = ""; return loadNews(); }
  const items = (N.items || []).filter(x => (nCcy === "all" || (x.ai ? x.ai.moves[nCcy] : x.ccy.includes(nCcy))) && (!nTop || !x.ai || x.ai.impact !== "low"));          // unread headlines always show: nothing says they are unimportant
  const next = coming(MAJORS).slice(0, 6), cal = (N.calendar || []).filter(e => ["High", "Medium"].includes(e.impact) && MAJORS.includes(e.ccy)), read = N.items?.some(x => x.ai);
  main.innerHTML = `<div class="wide" style="gap:24px;max-width:1100px"><header style="margin:0"><div class="row"><h1>${t("news")}</h1><div class="acts">${N.ai ? `<button class="btn" id="nrun" ${N.running ? "disabled" : ""}>${t("nRun")}</button>` : `<button class="btn" data-v="ai">${t("nGoAi")}</button>`}</div></div>
  <p class="soft">${N.ai ? t("nSub") : t("nNoAi")}${newsState() ? ` <span class="${N.error && !N.running ? "warn" : ""}">${newsState()}</span>` : ""}${N.failed?.length ? " " + t("nMissing", { a: N.failed.map(h).join(", ") }) : ""}</p></header>
  ${read ? `<div class="tape">${MAJORS.map(c => { const v = ccyNet(c); return `<button data-nc="${c}" aria-pressed="${nCcy === c}"><b>${c}</b><span class="${v > 2 ? "up" : v < -2 ? "dn" : "soft"}">${v > 2 ? "↑" : v < -2 ? "↓" : "–"} ${Math.abs(v) > 2 ? t("s_" + level(v)) : t("b_neutral")}</span></button>`; }).join("")}</div>` : ""}
  ${next.length ? `<div class="next">${next.map(e => `<div><span class="imp high">${h(e.ccy)}</span> ${h(e.title)} <span class="soft" data-left="${e.t}">${left(e.t)}</span></div>`).join("")}</div>` : ""}
  <section><div class="tools"><div class="seg">${["all", ...MAJORS].map(c => `<button data-nc="${c}" aria-pressed="${nCcy === c}">${c === "all" ? t("all") : c}</button>`).join("")}</div><div class="seg"><button data-nt="0" aria-pressed="${!nTop}">${t("nAll")}</button><button data-nt="1" aria-pressed="${nTop}">${t("nTop")}</button></div></div>
  ${!items.length ? `<p class="soft" style="margin-top:12px">${t("nEmpty")}</p>` : `<ul class="stream">${items.slice(0, 150).map(x => `<li class="${x.ai?.impact === "high" ? "hot" : ""}${fresh.has(x.id) ? " fresh" : ""}"><span class="soft num">${ago(x.t)}</span>${impTag(x)}<div>${title(x)}<small>${moves(x)}${moves(x) ? " " : ""}${whyOf(x)}${whyOf(x) ? " · " : ""}${h(x.source)}</small></div></li>`).join("")}</ul>`}
  ${read ? `<p class="soft tiny" style="margin-top:8px">${t("newsTip")}</p>` : ""}</section>
  <section><h2>${t("nCal")}</h2><p class="soft">${t("nCalSub")}</p>${!cal.length ? `<p class="soft" style="margin-top:8px">${t("nNoCal")}</p>` : `<div class="scroll"><table><thead><tr><th>${t("nTime")}</th><th class="l">${t("nCcyCol")}</th><th class="l">${t("nImpact")}</th><th class="l">${t("nEvent")}</th><th>${t("fc")}</th><th>${t("pv")}</th></tr></thead><tbody>${cal.map(e => `<tr class="${e.t * 1000 < Date.now() ? "past" : ""}"><td>${dayTime(e.t)}</td><td class="l">${h(e.ccy)}</td><td class="l"><span class="imp ${e.impact.toLowerCase()}">${t("imp_" + e.impact.toLowerCase())}</span></td><td class="l wrap">${h(e.title)}</td><td>${h(e.forecast) || "–"}</td><td>${h(e.previous) || "–"}</td></tr>`).join("")}</tbody></table></div>`}${holidays()}</section></div>`;
}
function holidays() {
  const off = {}; for (const e of (N?.calendar || []).filter(e => e.impact === "Holiday" && MAJORS.includes(e.ccy))) (off[when(e.t, { weekday: "short", day: "numeric", month: "short" })] ||= new Set()).add(e.ccy);
  return Object.keys(off).length ? `<p class="soft" style="margin-top:10px">${t("nOff", { a: Object.entries(off).map(([d, c]) => `${d} ${[...c].join(" ")}`).join(LANG === "zh" ? "；" : " · ") })}</p>` : "";
}

/* ---------- AI channels ---------- */
let A = null, chan = null, busy = null;
const said = {}, offer = {};          // the last test of each channel, and the models it offers
const AI_GROUPS = { free: ["gemini", "groq", "openrouter"], sub: ["claude_cli", "gemini_cli", "codex_cli"], local: ["ollama", "lmstudio"], paid: ["deepseek", "openai", "anthropic", "custom"] };
const PROGRAM = { claude_cli: ["Claude Code", "claude auth login"], gemini_cli: ["Gemini CLI", "gemini"], codex_cli: ["Codex", "codex login"] };      // name, how to sign in
const aiState = c => A.active === c.id ? "aiUsed" : c.kind === "cli" ? c.ready ? "aiFound" : "aiMissing" : c.ready ? "aiReady" : "aiNone";
async function aiView() {
  if (!A) { main.innerHTML = ""; A = await get("/api/ai").catch(() => null); if (!A || view !== "ai") return; }
  const one = id => A.channels.find(c => c.id === id);
  main.innerHTML = `<div class="wide" style="gap:28px"><header style="margin:0"><h1>${t("ai")}</h1><p class="soft">${t("aiSub")}</p><p class="soft">${t("aiSafe")}</p></header>
  ${Object.entries(AI_GROUPS).map(([g, ids]) => `<section><h2>${t("aiG_" + g)}</h2><div class="chans">${ids.map(one).map(c => `<div class="chan" ${chan === c.id ? 'data-open="1"' : ""}><button class="head" data-chan="${c.id}" aria-expanded="${chan === c.id}"><span><b>${t("aiN_" + c.id)}</b><small>${t("aiD_" + c.id)}</small></span><span class="state ${aiState(c) === "aiUsed" ? "used" : c.ready ? "ok" : ""}">${t(aiState(c))}</span></button>${chan === c.id ? aiForm(c) : ""}</div>`).join("")}</div></section>`).join("")}</div>`;
}
function aiForm(c) {
  const link = c.link ? `<a class="link" href="${h(c.link)}" target="_blank" rel="noopener">${t(c.kind === "key" ? c.free ? "aiFree" : "aiGet" : "aiInstall")} ↗</a>` : "", m = offer[c.id] || [], r = said[c.id], p = PROGRAM[c.id];
  const note = p ? `<p class="soft">${t(c.ready ? "aiSignIn" : "aiNotFound", { a: p[0], b: `<code>${p[1]}</code>` })}${c.ready ? "" : " " + link}</p>` : "";
  return `<div class="body">${note}<div class="form ai">
  ${c.kind === "key" ? `<label>${t("aiKey")}<input id="ai-key" type="password" autocomplete="off" spellcheck="false" placeholder="${h(c.has_key ? t("aiKeyHave", { a: c.hint }) : t("aiKeyNew"))}"></label>` : ""}
  ${c.own_base ? `<label>${t("aiBase")}<input id="ai-base" spellcheck="false" value="${h(c.base)}" placeholder="http(s)://…/v1"></label>` : ""}
  <label>${t("aiModel")}<input id="ai-model" list="ai-models" spellcheck="false" value="${h(c.model)}" placeholder="${t(p ? "aiOwn" : "aiAuto")}"><datalist id="ai-models">${m.map(x => `<option value="${h(x)}">`).join("")}</datalist></label></div>
  <div class="acts left"><button class="btn main" data-ai="save" ${busy ? "disabled" : ""}>${t(p ? "aiTest" : "aiSave")}</button>${c.ready && c.kind !== "cli" ? `<button class="btn" data-ai="list" ${busy ? "disabled" : ""}>${t("aiList")}</button>` : ""}${c.ready && A.active !== c.id ? `<button class="btn" data-ai="use" ${busy ? "disabled" : ""}>${t("aiUse")}</button>` : ""}${c.kind === "key" && !p ? link : ""}${c.saved ? `<button class="link" data-ai="forget" ${busy ? "disabled" : ""}>${t("aiForget")}</button>` : ""}</div>
  <p class="${r && !r.ok ? "warn" : "soft"}" role="status">${busy === c.id ? t("aiAsking") : !r ? "" : r.models != null ? t("aiListed", { a: r.models }) : r.ok ? t("aiOk", { a: (r.ms / 1000).toFixed(1), b: h(r.reply) }) : t("aiFail", { a: aiErr(r.error) })}</p></div>`;
}
async function aiAct(act) {
  const id = chan, c = A.channels.find(x => x.id === id), val = s => $(s)?.value.trim();
  if (act === "use" || act === "forget") { A = await post("/api/ai", { action: act, channel: id }).catch(e => (said[id] = { ok: false, error: e.message }, A)); if (act === "forget") delete said[id]; return aiView(); }
  busy = id; delete said[id];
  if (act === "save") {
    const body = { action: "save", channel: id, model: val("#ai-model") ?? "" };
    if (val("#ai-key")) body.key = val("#ai-key");
    if (c.own_base) body.base = val("#ai-base") ?? "";
    try { A = await post("/api/ai", body); aiView(); said[id] = await post("/api/ai-test", { channel: id }); A = await get("/api/ai"); }
    catch (e) { said[id] = { ok: false, error: e.message }; }
  } else {
    const r = await post("/api/ai-models", { channel: id }).catch(e => ({ models: [], error: e.message }));
    offer[id] = r.models; said[id] = r.error ? { ok: false, error: r.error } : { ok: true, models: r.models.length };
  }
  busy = null; if (view === "ai") aiView();
}

/* ---------- events ---------- */
const go = v => { view = v; asking = null; if (v === "ai") A = null; document.body.classList.remove("big"); render(); scrollTo(0, 0); };
document.addEventListener("click", async e => {
  const b = e.target.closest("button,tr[data-s]"); if (!b) return; const d = b.dataset;
  if (d.v) go(d.v);
  else if (d.p) pick(d.p);
  else if (b.closest("tr[data-s]")) pick(b.closest("tr[data-s]").dataset.s);
  else if (d.side) { drafts[sel] = { ...defaults(cur(), +d.side), note: drafts[sel].note }; b.parentNode.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); candles(true); }
  else if (d.f) { frame = d.f; b.parentNode.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); candles(); open(); }
  else if (d.set) { $("#menu").hidden = true; setAt(d.set, +d.at); }
  else if (d.pen) { $("#menu").hidden = true; penClick(d.pen); }
  else if (b.id === "undo") graph.ink.undo();
  else if (b.id === "fit") graph.fit();
  else if (b.id === "big") full(!document.body.classList.contains("big"));
  else if (b.id === "nrun") { b.disabled = true; await post("/api/news"); N.running = true; N.step = "fetch"; newsView(); setTimeout(loadNews, 800); }
  else if (d.brief) { b.disabled = true; ensureBrief(cur(), true); }
  else if (d.dock) { dock = d.dock; const k = $(".dock"); k.classList.remove("plan", "news"); k.classList.add(dock); k.querySelectorAll("[data-dock]").forEach(x => x.setAttribute("aria-pressed", x === b)); }
  else if (d.nc) { nCcy = nCcy === d.nc ? "all" : d.nc; newsView(); }
  else if (d.nt) { nTop = d.nt === "1"; newsView(); }
  else if (d.chan) { chan = chan === d.chan ? null : d.chan; await aiView(); $("#ai-key")?.focus(); }
  else if (d.ai) aiAct(d.ai);
  else if (d.g) { grp = d.g; pairsView(); }
  else if (d.sort) { sort = [d.sort, sort[0] === d.sort ? -sort[1] : ["name", "chance"].includes(d.sort) ? 1 : -1]; pairsTable(); }
  else if (d.ask) { asking = d.ask; journalView(); $("#cp")?.select(); }
  else if (d.close) { try { J = await post("/api/journal", { action: "close", id: d.close, price: +$("#cp").value }); asking = null; render(); } catch { $("#cp").focus(); } }
  else if (d.del) { J = await post("/api/journal", { action: "delete", id: d.del }); asking = null; render(); }
  else if (b.id === "reset") { drafts[sel] = { ...defaults(cur(), drafts[sel].side), note: drafts[sel].note }; candles(true); }
  else if (b.id === "save") {
    const p = cur(), x = drafts[sel], z = size(p, x);
    b.disabled = true;
    try { J = await post("/api/journal", { action: "add", symbol: p.symbol, name: p.name, side: x.side, entry: +x.entry, stop: +x.stop, target: +x.target, lots: z.lots, note: x.note, why: p.list }); b.textContent = t("saved"); x.note = ""; $("#f-note").value = ""; shell(); } catch (err) { b.textContent = err.message; }
    setTimeout(() => { if (b.isConnected) { b.textContent = t("save"); b.disabled = false; } }, 1800);
  }
  else if (b.id === "scan") { await post("/api/scan"); st.scanning = true; shell(); tick(); }
  else if (b.id === "lang") { LANG = cfg.lang = LANG === "zh" ? "en" : "zh"; saveCfg(); render(); }
  else if (b.id === "upd") {
    const name = b.textContent;
    b.disabled = true; b.textContent = t("updating");
    const r = await post("/api/update-apply").catch(() => ({}));
    if (r.quit) return;                                          // Windows: the app closes now and the installer takes over
    if (!r.ok) { b.textContent = t("updFail"); await new Promise(done => setTimeout(done, 5000)); }
    b.textContent = name; b.disabled = false;
  }
});
document.addEventListener("input", e => {
  const k = e.target.id;
  if (k === "q") { q = e.target.value; return pairsTable(); }
  if (!k.startsWith("f-")) return; const f = k.slice(2), v = e.target.value.trim();
  if (f === "currency") cfg.currency = v; else if (f === "balance" || f === "risk") { if (+v > 0) cfg[f] = +v; } else drafts[sel][f] = v;
  if (["entry", "stop", "target"].includes(f)) drafts[sel].own = true;
  if (["currency", "balance", "risk"].includes(f)) saveCfg();
  if (f !== "note") sized();
});
document.addEventListener("pointerdown", e => { const m = $("#menu"); if (m && !m.contains(e.target)) m.hidden = true; }, true);
document.addEventListener("keydown", e => {
  if (e.key === "Enter" && /^ai-/.test(e.target.id) && !busy) { e.preventDefault(); return aiAct("save"); }
  const arrow = { ArrowUp: 1, ArrowDown: -1 }[e.key], k = /^f-(entry|stop|target)$/.exec(e.target.id)?.[1];
  if (arrow && k && +e.target.value > 0) { e.preventDefault(); return put(k, +e.target.value + arrow * cur().pip * (e.shiftKey ? 10 : 1)); }
  if (e.key === "Escape" && view === "week" && S) { if (!$("#menu").hidden) $("#menu").hidden = true; else if (!graph.ink.key(e)) full(false); return; }
  if (arrow && $("#menu")?.contains(e.target)) { e.preventDefault(); (arrow < 0 ? e.target.nextSibling : e.target.previousSibling)?.focus(); return; }
  if (/INPUT|SELECT/.test(e.target.tagName) || !S) return;
  if (view === "week" && graph.ink.key(e)) return e.preventDefault();
  if (e.metaKey || e.ctrlKey) return;
  if (e.key === "/") { e.preventDefault(); go("pairs"); $("#q").focus(); }
  if (view === "week" && arrow) { const l = LISTS.flatMap(by), i = l.findIndex(p => p.symbol === sel), n = l[i - arrow]; if (n) { e.preventDefault(); pick(n.symbol); document.querySelector(`.pair[data-p="${n.symbol}"]`)?.focus(); } }
});
let wide = 0; new ResizeObserver(() => { if (S && main.clientWidth !== wide) { wide = main.clientWidth; drawCurve(); } }).observe(main);

/* ---------- polling ---------- */
let timer;
async function tick() {
  clearTimeout(timer);
  try {
    st = await get("/api/status");
    if (st.stamp !== stamp) {
      const snap = await get("/api/snapshot");
      if (snap && snap.schema === 7) {
        stamp = st.stamp; S = snap; J = await get("/api/journal"); bars = {};
        const busy = /INPUT|SELECT/.test(document.activeElement?.tagName);
        for (const k in drafts) if (!drafts[k].own && !drafts[k].note && !(busy && k === sel)) delete drafts[k];      // plans being worked on survive a new scan
        if (busy) shell(); else render();
      }
    }
    if (S) shell(); else render();
  } catch { /* server restarting: try again */ }
  timer = setTimeout(tick, st.scanning || !S ? 1000 : 20000);
}
setInterval(() => { if (S && view === "week" && !document.hidden) load(true); }, 60000);
(async function start() {
  try {
    cfg = await get("/api/settings"); LANG = cfg.lang;
    for (const [s, items] of Object.entries(await get("/api/drawings"))) sheet(s).items = items;
  } catch { return setTimeout(start, 1000); }
  await tick();
  loadNews(); setInterval(() => { if (!N?.running) loadNews(); }, 60000);
  upd = await get("/api/update-check").catch(() => null); shell();
})();
