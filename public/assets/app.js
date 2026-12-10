"use strict";
/* Gold Journal - app. Pages: #/dashboard, #/trades, #/analytics, #/settings.
   Data: a copy in this browser (works offline) + the CSV in the signed-in user's private cloud storage. */
(async () => {
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }, del(k) { try { localStorage.removeItem(k); } catch (e) {} } };
const DEFAULTS = { pip: 0.1, usd: 10 };

/* ---------- who is signed in ---------- */
let USER = null;
try {
  const r = await fetch("/api/auth", { cache: "no-store" });
  if (r.status === 401) { location.replace("/login" + location.hash); return; }
  if (r.ok) USER = (await r.json()).user;
} catch (e) { /* offline: fall back to the last user of this device */ }
if (!USER) { try { USER = JSON.parse(store.get("gj-last-user")); } catch (e) {} }
if (!USER || !USER.id) { location.replace("/login"); return; }
store.set("gj-last-user", JSON.stringify(USER));

// Every user keeps their own copy in this browser. The owner keeps the key names used before logins existed.
const NS = USER.owner ? "gold-journal" : "gj-" + USER.id;
const ACCT_KEY = NS + "-account", ACCTS_KEY = NS + "-accounts";
const ACCOUNT = store.get(ACCT_KEY) || "main";
const SFX = ACCOUNT === "main" ? "" : ":" + ACCOUNT;
const KEY = NS + "-v1" + SFX, META_KEY = NS + "-sync-v1" + SFX;

/* ---------- local copy ---------- */
let state = (() => {
  try { const s = JSON.parse(store.get(KEY)); if (s && Array.isArray(s.trades)) return { settings: { ...DEFAULTS, ...(s.settings || {}) }, trades: s.trades }; } catch (e) {}
  return { settings: { ...DEFAULTS }, trades: [] };
})();
let persistAsked = false;
function saveLocal() {
  const ok = store.set(KEY, JSON.stringify(state));
  if (ok && !persistAsked && navigator.storage && navigator.storage.persist) { persistAsked = true; navigator.storage.persist(); }
  return ok;
}
function save(change) {
  const ok = saveLocal();
  markDirty(change || {});
  if (!ok) toast("This browser could not keep a local copy. The cloud save is still being tried.", true);
  invalidate(); renderCurrent();
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- toasts & sync status ---------- */
function toast(msg, err) {
  const t = document.createElement("div"); t.className = "toast" + (err ? " err" : ""); t.textContent = msg;
  $("#toasts").appendChild(t); setTimeout(() => t.remove(), err ? 6000 : 3200);
}
function syncState(kind, text) { const el = $("#sync"); el.className = "sync" + (kind ? " " + kind : ""); $("#syncText").textContent = text; el.title = text; }
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/* ---------- cloud sync (same protocol as before: one CSV per account, merge on conflict) ---------- */
const blankMeta = () => ({ rev: "", dirty: false, touched: [], deleted: [], settingsTouched: false });
let meta = (() => { try { return { ...blankMeta(), ...(JSON.parse(store.get(META_KEY)) || {}) }; } catch (e) { return blankMeta(); } })();
const saveMeta = () => store.set(META_KEY, JSON.stringify(meta));
let leaving = false, changeCount = 0, pushTimer = null, retryTimer = null, pushing = false, pushAgain = false;

function markDirty(c) {
  changeCount++; meta.dirty = true;
  (c.touch || []).forEach(id => { id = String(id); meta.deleted = meta.deleted.filter(x => x !== id); if (!meta.touched.includes(id)) meta.touched.push(id); });
  (c.del || []).forEach(id => { id = String(id); meta.touched = meta.touched.filter(x => x !== id); if (!meta.deleted.includes(id)) meta.deleted.push(id); });
  if (c.settings) meta.settingsTouched = true;
  saveMeta(); syncState("busy", "Saving...");
  schedulePush(400);
}
function schedulePush(ms) { clearTimeout(pushTimer); pushTimer = setTimeout(push, ms); }
function signedOut() { leaving = true; location.replace("/login" + location.hash); }

async function http(url, method = "GET", body, raw) {
  const res = await fetch(url, {
    method, cache: "no-store",
    headers: raw ? { "content-type": raw.type || "application/octet-stream" } : { "content-type": "application/json" },
    body: raw || (body ? JSON.stringify(body) : undefined),
  });
  if (res.ok && url.includes("format=csv")) return res.text();
  let data = null;
  try { if ((res.headers.get("content-type") || "").includes("json")) data = await res.json(); } catch (e) {}
  if (!res.ok) { const e = new Error((data && data.error) || "HTTP " + res.status); e.status = res.status; e.body = data; throw e; }
  return data;
}
const acctQ = "account=" + encodeURIComponent(ACCOUNT);
const api = (method, body, query = "") => http("/api/journal?" + acctQ + (query ? "&" + query : ""), method, body);
const shotUrl = f => "/api/media?" + acctQ + "&file=" + encodeURIComponent(f);

async function push() {
  clearTimeout(pushTimer); clearTimeout(retryTimer);
  if (pushing) { pushAgain = true; return; }
  pushing = true;
  const sent = changeCount;
  try {
    const r = await api("PUT", { baseRev: meta.rev, trades: state.trades, settings: state.settings, settingsChanged: meta.settingsTouched });
    meta.rev = r.rev;
    if (sent === changeCount) { meta.dirty = false; meta.touched = []; meta.deleted = []; meta.settingsTouched = false; }
    else pushAgain = true;
    saveMeta();
    syncState("", `Saved ${clock()} · ${plural(r.count, "trade")}`);
  } catch (e) {
    if (e.status === 401) return signedOut();
    if (e.status === 409 && e.body && Array.isArray(e.body.trades)) { mergeRemote(e.body); pushAgain = true; syncState("busy", "Combining changes from another device..."); }
    else if (e.status === 404) syncState("err", "Cloud saving is not available here. Trades are kept in this browser.");
    else { syncState("err", "Offline: saved in this browser, retrying..."); retryTimer = setTimeout(push, 15000); }
  } finally {
    pushing = false;
    if (pushAgain) { pushAgain = false; schedulePush(200); }
  }
}
function mergeRemote(r) {
  const del = new Set(meta.deleted), touched = new Set(meta.touched);
  const mine = new Map(state.trades.map(t => [String(t.id), t]));
  const seen = new Set(), out = [];
  for (const t of r.trades) {
    const id = String(t.id);
    if (del.has(id)) continue;
    out.push(touched.has(id) && mine.has(id) ? mine.get(id) : t);
    seen.add(id);
  }
  for (const id of touched) if (!seen.has(id) && mine.has(id)) out.push(mine.get(id));
  state.trades = out;
  if (!meta.settingsTouched && r.settings) state.settings = { ...DEFAULTS, ...r.settings };
  meta.rev = r.rev; saveMeta(); saveLocal(); invalidate(); renderCurrent();
}
async function pull(quiet) {
  try {
    const r = await api("GET");
    loadAccounts();
    if (meta.dirty) { if (r.rev !== meta.rev) mergeRemote(r); return push(); }
    meta.rev = r.rev;
    if (r.exists) {
      state = { settings: { ...DEFAULTS, ...(r.settings || {}) }, trades: r.trades };
      saveMeta(); saveLocal(); invalidate(); renderCurrent();
      syncState("", `Synced ${clock()} · ${plural(r.trades.length, "trade")}`);
    } else if (state.trades.length) {
      meta.touched = state.trades.map(t => String(t.id)); saveMeta(); markDirty({ settings: true });
    } else { saveMeta(); syncState("", "Connected · log your first trade"); }
  } catch (e) {
    if (e.status === 401) return signedOut();
    if (e.status === 404) syncState("err", "Cloud saving is not available here. Trades are kept in this browser.");
    else if (!quiet) syncState("err", "Offline: showing the copy on this device");
  }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !meta.dirty && !pushing) pull(true); });
window.addEventListener("online", () => { if (meta.dirty) push(); else pull(true); });
window.addEventListener("beforeunload", ev => { if (meta.dirty && !leaving) { ev.preventDefault(); ev.returnValue = ""; } });

/* ---------- maths ---------- */
const num = v => { if (v === "" || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r1 = x => { const v = Math.round(x * 10) / 10; return v === 0 ? 0 : v; };
const r2 = x => { const v = Math.round(x * 100) / 100; return v === 0 ? 0 : v; };
const sum = a => a.reduce((s, x) => s + x, 0);
const avg = a => a.length ? sum(a) / a.length : null;
function calc(t) {
  const pip = num(state.settings.pip) || DEFAULTS.pip, usd = num(state.settings.usd) ?? DEFAULTS.usd;
  const e = num(t.entry), s = num(t.sl), tp = num(t.tp), x = num(t.exit), lot = num(t.lot);
  const closed = x !== null && e !== null && (t.side === "Buy" || t.side === "Sell");
  const pips = closed ? r1((t.side === "Buy" ? x - e : e - x) / pip) : null;
  const pl = pips !== null && lot !== null ? r2(pips * lot * usd) : null;
  const slPips = e !== null && s !== null ? r1(Math.abs(e - s) / pip) : null;
  const rr = e !== null && s !== null && tp !== null && e !== s ? r2(Math.abs(tp - e) / Math.abs(e - s)) : null;
  return { pips, pl, slPips, rr };
}

/* ---------- formatting ---------- */
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const DOWL = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const p2 = n => String(n).padStart(2, "0");
const dstr = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const todayStr = () => dstr(new Date());
const toDate = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return dstr(d); };
const fmtDate = d => { const p = (d || "").split("-"); return p.length === 3 ? `${+p[2]} ${MON[+p[1] - 1]} ${p[0]}` : (d || ""); };
const fmtShort = d => { const p = (d || "").split("-"); return p.length === 3 ? `${+p[2]} ${MON[+p[1] - 1]}` : ""; };
const fmtMonth = m => { const p = m.split("-"); return `${MON[+p[1] - 1]} ${p[0]}`; };
const dowOf = s => toDate(s).getDay();
const money = (v, sign = true) => v === null || v === undefined ? "-" : (v < 0 ? "-" : v > 0 && sign ? "+" : "") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money0 = v => v === null || v === undefined ? "-" : (v < 0 ? "-" : v > 0 ? "+" : "") + "$" + Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 });
const signed = (v, d = 1) => v === null || v === undefined ? "-" : (v > 0 ? "+" : "") + v.toFixed(d);
const cls = v => v > 0 ? "pos" : v < 0 ? "neg" : "";
const pct = (a, b) => b ? (a / b * 100) : null;
const sortKey = t => (t.date || "") + " " + (t.time || "00:00");

const IC = {
  up: '<svg class="i" viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8"/></svg>',
  down: '<svg class="i" viewBox="0 0 24 24"><path d="M7 7l10 10M17 9v8H9"/></svg>',
  img: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 15-5-5-8 9"/></svg>',
  edit: '<svg class="i" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  del: '<svg class="i" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
  pl: '<svg class="i" viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>',
  target: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg>',
  bars: '<svg class="i" viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  shield: '<svg class="i" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>',
  check: '<svg class="i" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
  warn: '<svg class="i" viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
  sort: '<svg class="i" viewBox="0 0 24 24" style="width:12px;height:12px"><path d="m7 15 5 5 5-5M7 9l5-5 5 5"/></svg>',
  plus: '<svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  list: '<svg class="i" viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  upload: '<svg class="i" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>',
};
const resultPill = r => {
  const k = r === "TP Hit" ? "win" : r === "SL Hit" ? "loss" : r === "Open" || !r ? "info" : r === "Partial TP" ? "win" : "";
  return `<span class="pill ${k}">${esc(r || "Open")}</span>`;
};
const outcomePill = t => {
  if (t.c.pips === null) return '<span class="pill info">Open</span>';
  return t.c.pips > 0 ? `<span class="pill win">${IC.up}Win</span>` : t.c.pips < 0 ? `<span class="pill loss">${IC.down}Loss</span>` : '<span class="pill">Breakeven</span>';
};
const thumb = (t, size = "") => t.shot
  ? `<button class="thumb ${size}" type="button" data-zoom="${esc(t.shot)}" aria-label="Open chart screenshot"><img src="${esc(shotUrl(t.shot))}" alt="" loading="lazy"></button>`
  : `<span class="thumb ${size}" title="No screenshot">${IC.img}</span>`;

/* ---------- derived data (cached until the trades change) ---------- */
let _all = null;
const invalidate = () => { _all = null; };
function all() {
  if (!_all) _all = state.trades.map(t => ({ ...t, c: calc(t) })).sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || String(a.id).localeCompare(String(b.id)));
  return _all;
}
const closedOf = list => list.filter(t => t.c.pips !== null);
function inPeriod(list, days, offset = 0) {
  if (!days) return offset ? [] : list;
  const end = addDays(todayStr(), -days * offset), start = addDays(end, -(days - 1));
  return list.filter(t => t.date >= start && t.date <= end);
}
function stats(list) {
  const closed = closedOf(list);
  const wins = closed.filter(t => t.c.pips > 0), losses = closed.filter(t => t.c.pips < 0), be = closed.filter(t => t.c.pips === 0);
  const gp = sum(wins.map(t => t.c.pl || 0)), gl = sum(losses.map(t => t.c.pl || 0));
  let peak = 0, cum = 0, dd = 0, ws = 0, ls = 0, cw = 0, cl = 0;
  closed.forEach(t => {
    cum += t.c.pl || 0; peak = Math.max(peak, cum); dd = Math.max(dd, peak - cum);
    if (t.c.pips > 0) { cw++; cl = 0; } else if (t.c.pips < 0) { cl++; cw = 0; } else { cw = 0; cl = 0; }
    ws = Math.max(ws, cw); ls = Math.max(ls, cl);
  });
  const pls = closed.map(t => t.c.pl).filter(v => v !== null);
  const rrs = list.map(t => t.c.rr).filter(v => v !== null);
  return {
    n: list.length, closed: closed.length, open: list.length - closed.length,
    wins: wins.length, losses: losses.length, be: be.length,
    net: r2(sum(pls)), pips: r1(sum(closed.map(t => t.c.pips))),
    winRate: closed.length ? wins.length / closed.length * 100 : null,
    pf: gl === 0 ? (gp > 0 ? Infinity : null) : gp / Math.abs(gl),
    avgWin: wins.length ? gp / wins.length : null, avgLoss: losses.length ? gl / losses.length : null,
    avgWinPips: avg(wins.map(t => t.c.pips)), avgLossPips: avg(losses.map(t => t.c.pips)),
    expectancy: pls.length ? sum(pls) / pls.length : null,
    dd: r2(dd), maxWinStreak: ws, maxLossStreak: ls, curLoss: cl,
    best: pls.length ? closed.reduce((a, b) => (b.c.pl > a.c.pl ? b : a)) : null,
    worst: pls.length ? closed.reduce((a, b) => (b.c.pl < a.c.pl ? b : a)) : null,
    avgRR: rrs.length ? avg(rrs) : null,
  };
}
function groupNet(list, keyFn) {
  const m = new Map();
  closedOf(list).forEach(t => { const k = keyFn(t); if (k == null) return; if (!m.has(k)) m.set(k, []); m.get(k).push(t); });
  return m;
}
const SESSIONS = [["Asia", 0, 8], ["London", 8, 13], ["New York", 13, 17], ["Late", 17, 24]];
const sessionOf = t => { if (!t.time) return null; const h = +t.time.slice(0, 2); const s = SESSIONS.find(([, a, b]) => h >= a && h < b); return s ? s[0] : null; };
const mistakeOf = t => { const m = (t.mistake || "").trim(); return !m || /^none$/i.test(m) ? "No mistake" : m; };
const pfText = v => v === null ? "-" : v === Infinity ? "∞" : v.toFixed(2);

/* ---------- router ---------- */
const PAGES = { dashboard: "Dashboard", trades: "Trades", analytics: "Analytics", settings: "Settings" };
let page = "dashboard";
function route() {
  const p = (location.hash.match(/^#\/(\w+)/) || [])[1];
  page = PAGES[p] ? p : "dashboard";
  $$("[data-page-view]").forEach(s => { s.hidden = s.dataset.pageView !== page; });
  $$("#nav a").forEach(a => { if (a.dataset.page === page) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("#crumb").textContent = PAGES[page];
  document.title = `${PAGES[page]} · ${acctName()} - Gold Journal`;
  $("#sidebar").classList.remove("on");
  renderCurrent();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
function renderCurrent() {
  $("#navCount").textContent = state.trades.length || "";
  if (page === "dashboard") renderDashboard();
  else if (page === "trades") renderTrades();
  else if (page === "analytics") renderAnalytics();
  else if (page === "settings") renderSettings();
}

/* ============================== DASHBOARD ============================== */
let period = +(store.get("gj-period") ?? 30), curveMode = store.get("gj-curve") || "trade";
function segSet(sel, attr, val) { $$(sel + " button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset[attr] === String(val)))); }

function renderDashboard() {
  segSet("#periodSeg", "period", period); segSet("#curveSeg", "curve", curveMode);
  const now = new Date();
  $("#today").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const h = now.getHours();
  $("#welcome").textContent = `${h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"}, ${USER.name.split(" ")[0]}`;

  const list = inPeriod(all(), period), prev = inPeriod(all(), period, 1);
  const s = stats(list), ps = period ? stats(prev) : null;
  const label = period ? `last ${period} days` : "all time";

  const delta = (cur, before, fmt, good = 1) => {
    if (!ps || cur === null || before === null || !ps.closed) return `<span class="delta faint">${period ? "no earlier data" : ""}</span>`;
    const d = cur - before; if (!Number.isFinite(d)) return "";
    const g = d * good > 0 ? "pos" : d * good < 0 ? "neg" : "faint";
    return `<span class="delta ${g}" title="Compared with the previous ${period} days">${d > 0 ? IC.up : d < 0 ? IC.down : ""}${fmt(d)}</span>`;
  };
  let cum = 0; const sparkVals = [0, ...closedOf(list).map(t => (cum += t.c.pl || 0))];
  const kpi = (c, icon, lbl, val, valCls, dlt, sub, spark) => `<div class="glass kpi ${c}">
      <div class="ico">${icon}</div>
      <div class="lbl">${lbl}</div>
      <div class="row"><span class="val ${valCls}">${val}</span>${dlt}</div>
      <div class="sub">${sub}</div>${spark ? '<div class="spark" id="spark"></div>' : ""}</div>`;
  $("#kpis").innerHTML =
    kpi("c1", IC.pl, "Net P/L", s.closed ? money(s.net) : "$0.00", cls(s.net), delta(s.net, ps && ps.net, d => money0(d).replace(/^\+/, "+")), `${plural(s.closed, "closed trade")} · ${label}`) +
    kpi("c2", IC.target, "Win rate", s.winRate === null ? "-" : s.winRate.toFixed(1) + "%", "", delta(s.winRate, ps && ps.winRate, d => (d > 0 ? "+" : "") + d.toFixed(1) + " pts"), `${s.wins} wins · ${s.losses} losses`) +
    kpi("c3", IC.bars, "Profit factor", pfText(s.pf), "", s.pf !== null && s.pf !== Infinity && ps && ps.pf !== null && ps.pf !== Infinity ? delta(s.pf, ps.pf, d => (d > 0 ? "+" : "") + d.toFixed(2)) : '<span class="delta"></span>', `Avg win ${money0(s.avgWin)} · avg loss ${money0(s.avgLoss)}`) +
    kpi("c4", IC.shield, "Max drawdown", s.dd ? "-$" + s.dd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "$0.00", s.dd ? "neg" : "", delta(s.dd, ps && ps.dd, d => (d > 0 ? "+" : "-") + "$" + Math.abs(d).toFixed(0), -1), `Longest losing streak: ${s.maxLossStreak}`);

  renderEquity(list, label);
  renderCoach(list, s, label);
  renderOutcome(s);
  renderRecent();
}

function renderEquity(list, label) {
  const closed = closedOf(list);
  let pts = [];
  if (curveMode === "day") {
    const days = [...groupNet(list, t => t.date).entries()].sort((a, b) => a[0].localeCompare(b[0]));
    let cum = 0;
    pts = [{ v: 0, label: days.length ? fmtShort(addDays(days[0][0], -1)) : "", tip: "<div class='t'>Start</div><b>$0.00</b>" }];
    days.forEach(([d, l]) => { const day = r2(sum(l.map(t => t.c.pl || 0))); cum = r2(cum + day);
      pts.push({ v: cum, label: fmtShort(d), tip: `<div class="t">${DOW[dowOf(d)]} ${fmtDate(d)} · ${plural(l.length, "trade")}</div><b class="${cls(day)}">${money(day)}</b> day · <b>${money(cum)}</b> total` }); });
  } else {
    let cum = 0;
    pts = [{ v: 0, label: "Start", tip: "<div class='t'>Start</div><b>$0.00</b>" }];
    closed.forEach((t, i) => { cum = r2(cum + (t.c.pl || 0));
      pts.push({ v: cum, label: fmtShort(t.date), tip: `<div class="t">Trade ${i + 1} · ${fmtDate(t.date)} ${esc(t.time || "")} · ${esc(t.side)}</div><b class="${cls(t.c.pl)}">${money(t.c.pl)}</b> trade · <b>${money(cum)}</b> total` }); });
  }
  const net = pts.length ? pts[pts.length - 1].v : 0;
  $("#curveSub").innerHTML = closed.length ? `Cumulative P/L, ${label}: <b class="${cls(net)}">${money(net)}</b>` : `Cumulative profit and loss, ${label}`;
  Charts.area($("#equityChart"), pts, {
    height: 240, color: net < 0 ? Charts.css("--loss") : Charts.css("--win"), label: "Equity curve of cumulative profit and loss",
    empty: state.trades.length ? "No closed trades in this period. Try a longer period." : "Your equity curve appears after your first closed trade.",
  });
}

/* ---------- insights (rule-based coach) ---------- */
function insights(list, s) {
  const closed = closedOf(list), good = [], watch = [];
  if (!closed.length) return { quote: "Log a few closed trades and this panel will point out your strengths and the habits that cost you money.", good, watch };
  const best = (m, min = 2) => [...m.entries()].map(([k, l]) => ({ k, n: l.length, net: r2(sum(l.map(t => t.c.pl || 0))), wr: pct(l.filter(t => t.c.pips > 0).length, l.length) })).filter(x => x.n >= min);

  if (s.winRate >= 55) good.push(`Win rate of ${s.winRate.toFixed(0)}% across ${plural(s.closed, "closed trade")}.`);
  if (s.pf !== null && s.pf >= 1.5) good.push(`Profit factor ${pfText(s.pf)}: you make ${s.pf === Infinity ? "money with no losing trades" : "$" + s.pf.toFixed(2) + " for every $1 lost"}.`);
  if (s.avgWinPips !== null && s.avgLossPips !== null) {
    if (s.avgWinPips > Math.abs(s.avgLossPips)) good.push(`Winners average ${r1(s.avgWinPips)} pips against ${r1(Math.abs(s.avgLossPips))} on losers. You let profits run.`);
    else watch.push(`Losers average ${r1(Math.abs(s.avgLossPips))} pips, winners only ${r1(s.avgWinPips)}. Cut losses sooner or hold winners longer.`);
  }
  const days = best(groupNet(list, t => dowOf(t.date))).sort((a, b) => b.net - a.net);
  if (days.length > 1 && days[0].net > 0) good.push(`${DOWL[days[0].k]}s are your best day (${money0(days[0].net)} over ${plural(days[0].n, "trade")}).`);
  if (days.length > 1 && days[days.length - 1].net < 0) watch.push(`${DOWL[days[days.length - 1].k]}s cost you ${money0(days[days.length - 1].net)}. Review those sessions.`);
  const sess = best(groupNet(list, sessionOf)).sort((a, b) => b.net - a.net);
  if (sess.length > 1 && sess[0].net > 0) good.push(`The ${sess[0].k} session pays best (${money0(sess[0].net)}, ${sess[0].wr.toFixed(0)}% wins).`);
  const mis = best(groupNet(list, mistakeOf), 1).filter(x => x.k !== "No mistake").sort((a, b) => a.net - b.net);
  if (mis.length && mis[0].net < 0) watch.push(`"${mis[0].k}" trades cost you ${money0(mis[0].net)} over ${plural(mis[0].n, "trade")}.`);
  const clean = closed.filter(t => mistakeOf(t) === "No mistake"), dirty = closed.filter(t => mistakeOf(t) !== "No mistake");
  if (clean.length >= 3 && dirty.length >= 2) {
    const cw = pct(clean.filter(t => t.c.pips > 0).length, clean.length), dw = pct(dirty.filter(t => t.c.pips > 0).length, dirty.length);
    if (cw > dw) good.push(`When you follow your rules you win ${cw.toFixed(0)}% of trades, versus ${dw.toFixed(0)}% with a mistake.`);
  }
  const perDay = [...groupNet(list, t => t.date).values()].filter(l => l.length >= 4);
  const busy = r2(sum(perDay.flat().map(t => t.c.pl || 0)));
  if (perDay.length && busy < 0) watch.push(`On days with 4+ trades you lost ${money0(busy)}. Consider a daily trade limit.`);
  if (s.curLoss >= 2) watch.push(`You are on a ${s.curLoss}-trade losing streak. Lower your size until you get one back.`);
  const noSl = list.filter(t => num(t.sl) === null).length;
  if (noSl) watch.push(`${plural(noSl, "trade")} ${noSl === 1 ? "has" : "have"} no stop loss logged.`);
  const after = list.filter(t => t.result === "TP Hit" && num(t.after) !== null).map(t => num(t.after));
  if (after.length >= 3 && avg(after) > 20) watch.push(`After TP, price kept going ${r1(avg(after))} pips on average. A trailing stop could capture more.`);
  const noShot = list.filter(t => !t.shot).length;
  if (noShot && noShot >= list.length / 2) watch.push(`${plural(noShot, "trade")} ${noShot === 1 ? "has" : "have"} no chart screenshot. Screenshots make reviews much easier.`);

  const tone = s.net > 0 ? (s.winRate >= 50 ? "You traded well" : "You are profitable even with a lower win rate") : s.net < 0 ? "A tough stretch" : "Flat so far";
  const bestDay = [...groupNet(list, t => t.date).entries()].map(([d, l]) => [d, sum(l.map(t => t.c.pl || 0))]).sort((a, b) => b[1] - a[1])[0];
  const quote = `${tone}: ${money(s.net)} from ${plural(s.closed, "closed trade")} with a ${s.winRate.toFixed(0)}% win rate.` +
    (bestDay && bestDay[1] > 0 ? ` Best day was ${DOW[dowOf(bestDay[0])]} ${fmtShort(bestDay[0])} (${money0(r2(bestDay[1]))}).` : "");
  return { quote, good: good.slice(0, 3), watch: watch.slice(0, 3) };
}
function renderCoach(list, s, label) {
  const ins = insights(list, s);
  const li = a => a.map(x => `<li>${esc(x)}</li>`).join("");
  $("#coach").innerHTML = `
    <div class="coach-head"><div class="orb" aria-hidden="true"></div><div><h3 style="font-size:15px">Journal coach</h3><p class="muted" style="font-size:12px">Insights from your trades · ${esc(label)}</p></div></div>
    <div class="quote">${esc(ins.quote)}</div>
    ${ins.good.length ? `<div class="ins-group good"><h4><span style="color:var(--win)">${IC.check}</span>Strengths</h4><ul>${li(ins.good)}</ul></div>` : ""}
    ${ins.watch.length ? `<div class="ins-group watch"><h4><span style="color:var(--warn)">${IC.warn}</span>Watch outs</h4><ul>${li(ins.watch)}</ul></div>` : ""}`;
}
function renderOutcome(s) {
  const tot = s.wins + s.losses + s.be;
  const seg = (n, c) => n ? `<span style="flex:${n};background:${c}"></span>` : "";
  $("#outcome").innerHTML = `
    <div class="card-head"><div><h3>Outcomes</h3><p>Closed trades in this period</p></div></div>
    <div class="outcome-big"><b>${s.winRate === null ? "-" : s.winRate.toFixed(1) + "%"}</b><span class="muted">win rate</span></div>
    <div class="segbar" role="img" aria-label="${s.wins} wins, ${s.losses} losses, ${s.be} breakeven">${tot ? seg(s.wins, "var(--win)") + seg(s.be, "var(--faint)") + seg(s.losses, "var(--loss)") : '<span style="flex:1;background:var(--surface-3)"></span>'}</div>
    <div class="legend"><span><i class="dot" style="background:var(--win)"></i>${s.wins} wins</span><span><i class="dot" style="background:var(--faint)"></i>${s.be} breakeven</span><span><i class="dot" style="background:var(--loss)"></i>${s.losses} losses</span>${s.open ? `<span><i class="dot" style="background:var(--accent)"></i>${s.open} open</span>` : ""}</div>
    <div class="stat-grid">
      <div class="stat"><span>Best trade</span><b class="pos">${s.best && s.best.c.pl > 0 ? money(s.best.c.pl) : "-"}</b></div>
      <div class="stat"><span>Worst trade</span><b class="neg">${s.worst && s.worst.c.pl < 0 ? money(s.worst.c.pl) : "-"}</b></div>
      <div class="stat"><span>Total pips</span><b class="${cls(s.pips)}">${s.closed ? signed(s.pips) : "-"}</b></div>
      <div class="stat"><span>Avg planned RR</span><b>${s.avgRR === null ? "-" : "1 : " + s.avgRR.toFixed(2)}</b></div>
    </div>`;
}
function renderRecent() {
  const last = [...all()].reverse().slice(0, 5);
  $("#recent").innerHTML = last.length ? last.map(t => `
    <div class="mini-row" data-open="${esc(t.id)}" style="cursor:pointer">
      ${thumb(t)}
      <div class="meta"><b>${esc(t.symbol || "XAUUSD")} <span class="side ${t.side === "Sell" ? "sell" : "buy"}">${esc(t.side)}</span></b><span>${fmtDate(t.date)} ${esc(t.time || "")} · ${esc(t.lot)} lot</span></div>
      ${resultPill(t.result)}
      <b class="num ${cls(t.c.pl)}" style="min-width:84px;text-align:right">${t.c.pl === null ? '<span class="faint">open</span>' : money(t.c.pl)}</b>
    </div>`).join("")
    : `<div class="empty-state" style="padding:28px 10px"><div class="art">${IC.plus}</div><h3>No trades yet</h3><p>Log your first trade to start your journal.</p><button class="btn primary" type="button" data-action="new-trade">${IC.plus}Log a trade</button></div>`;
}

$("#periodSeg").addEventListener("click", ev => { const b = ev.target.closest("button"); if (!b) return; period = +b.dataset.period; store.set("gj-period", period); renderDashboard(); });
$("#curveSeg").addEventListener("click", ev => { const b = ev.target.closest("button"); if (!b) return; curveMode = b.dataset.curve; store.set("gj-curve", curveMode); renderDashboard(); });

/* ============================== TRADES PAGE ============================== */
const flt = { q: "", from: "", to: "", side: "", result: "", mistake: "", shot: "" };
let sortBy = { key: "date", dir: -1 }, pageNo = 0;
const PAGE_SIZE = 20;
const FLT_IDS = { q: "#fltQ", from: "#fltFrom", to: "#fltTo", side: "#fltSide", result: "#fltResult", mistake: "#fltMistake", shot: "#fltShot" };
function filtered() {
  const q = flt.q.toLowerCase();
  return all().filter(t =>
    (!flt.from || t.date >= flt.from) && (!flt.to || t.date <= flt.to) && (!flt.side || t.side === flt.side) &&
    (!flt.result || (flt.result === "win" ? t.c.pips > 0 : flt.result === "loss" ? t.c.pips < 0 : t.result === flt.result)) &&
    (!flt.mistake || mistakeOf(t) === flt.mistake) && (!flt.shot || (flt.shot === "1" ? !!t.shot : !t.shot)) &&
    (!q || [t.reason, t.notes, t.mistake, t.symbol, t.result, t.side].join(" ").toLowerCase().includes(q)));
}
function renderTrades() {
  const ms = [...new Set(all().map(mistakeOf))].sort();
  const sel = $("#fltMistake"), cur = sel.value;
  sel.innerHTML = '<option value="">Any mistake</option>' + ms.map(m => `<option>${esc(m)}</option>`).join("");
  sel.value = ms.includes(cur) ? cur : "";

  const list = filtered(), s = stats(list);
  $("#tradeSummary").innerHTML = [
    ["Trades", `${s.n}`, ""], ["Net P/L", s.closed ? money(s.net) : "-", cls(s.net)], ["Win rate", s.winRate === null ? "-" : s.winRate.toFixed(1) + "%", ""],
    ["Total pips", s.closed ? signed(s.pips) : "-", cls(s.pips)], ["Profit factor", pfText(s.pf), ""], ["Avg planned RR", s.avgRR === null ? "-" : "1 : " + s.avgRR.toFixed(2), ""],
  ].map(([k, v, c]) => `<div class="chip"><span>${k}</span><b class="num ${c}">${v}</b></div>`).join("");

  const get = { date: t => sortKey(t), pl: t => t.c.pl ?? -Infinity, rr: t => t.c.rr ?? -Infinity, lot: t => num(t.lot) ?? 0 }[sortBy.key];
  const sorted = [...list].sort((a, b) => { const x = get(a), y = get(b); return (x < y ? -1 : x > y ? 1 : 0) * sortBy.dir; });
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  pageNo = Math.min(pageNo, pages - 1);
  const rows = sorted.slice(pageNo * PAGE_SIZE, pageNo * PAGE_SIZE + PAGE_SIZE);

  const th = (key, label, right) => {
    const on = sortBy.key === key, aria = on ? (sortBy.dir > 0 ? "ascending" : "descending") : "none";
    return `<th class="${right ? "r" : ""}" aria-sort="${aria}"><button type="button" data-sort="${key}">${label}${on ? (sortBy.dir > 0 ? " ↑" : " ↓") : IC.sort}</button></th>`;
  };
  const table = $("#tradeTable");
  if (!state.trades.length) {
    table.innerHTML = `<tbody><tr><td style="height:auto;cursor:default"><div class="empty-state"><div class="art">${IC.list}</div><h3>Your journal is empty</h3><p>Every trade you log appears here with its chart screenshot.</p><button class="btn primary" type="button" data-action="new-trade">${IC.plus}Log your first trade</button></div></td></tr></tbody>`;
    $("#pager").hidden = true; return;
  }
  $("#pager").hidden = false;
  table.innerHTML = `<thead><tr>
      <th>Chart</th>${th("date", "Date")}${th("lot", "Instrument")}<th class="r">Entry / Exit</th><th class="r">SL / TP</th><th>Result</th>${th("pl", "P/L", 1)}${th("rr", "RR", 1)}<th>Review</th><th class="r"><span class="sr-only">Actions</span></th>
    </tr></thead><tbody>${rows.length ? rows.map(t => `
    <tr data-open="${esc(t.id)}" tabindex="0" aria-label="Trade on ${fmtDate(t.date)}, ${esc(t.side)}, ${t.c.pl === null ? "open" : money(t.c.pl)}">
      <td>${thumb(t, "lg")}</td>
      <td class="cell-date"><b>${fmtDate(t.date)}</b><span>${DOW[dowOf(t.date)]}${t.time ? " · " + esc(t.time) : ""}</span></td>
      <td><div class="cell-sym"><div class="sym-ico">${esc((t.symbol || "XAU").slice(0, 3).toUpperCase())}</div><div><b>${esc(t.symbol || "XAUUSD")}</b><span class="side ${t.side === "Sell" ? "sell" : "buy"}">${t.side === "Sell" ? IC.down : IC.up}${esc(t.side || "-")}</span><span class="muted num" style="font-size:12px"> · ${esc(t.lot) || "-"} lot</span></div></div></td>
      <td class="r num cell-px"><div><span>In</span>${esc(t.entry) || "-"}</div><div><span>Out</span>${esc(t.exit) || "-"}</div></td>
      <td class="r num cell-px"><div><span>SL</span>${esc(t.sl) || "-"}</div><div><span>TP</span>${esc(t.tp) || "-"}</div></td>
      <td>${resultPill(t.result)}</td>
      <td class="r cell-pl num"><b class="${cls(t.c.pl)}">${t.c.pl === null ? "-" : money(t.c.pl)}</b><span>${t.c.pips === null ? "open" : signed(t.c.pips) + " pips"}</span></td>
      <td class="r num">${t.c.rr === null ? "-" : "1:" + t.c.rr.toFixed(2)}</td>
      <td class="review">${mistakeOf(t) !== "No mistake" ? `<span class="pill warn" style="margin-bottom:4px">${esc(mistakeOf(t))}</span>` : ""}<div class="cell-note">${esc(t.reason || t.notes || "")}</div></td>
      <td class="r"><div class="row-actions"><button class="btn sm icon ghost" type="button" data-edit="${esc(t.id)}" aria-label="Edit trade">${IC.edit}</button><button class="btn sm icon ghost" type="button" data-del="${esc(t.id)}" aria-label="Delete trade" style="color:var(--loss)">${IC.del}</button></div></td>
    </tr>`).join("") : `<tr><td colspan="10" style="height:auto;cursor:default"><div class="empty-state"><h3>No trades match these filters</h3><p>Try a wider date range or reset the filters.</p></div></td></tr>`}</tbody>`;
  const from = sorted.length ? pageNo * PAGE_SIZE + 1 : 0, to = Math.min(sorted.length, (pageNo + 1) * PAGE_SIZE);
  $("#pager").innerHTML = `<span>Showing ${from}-${to} of ${sorted.length}</span>
    <div class="pages"><button class="btn sm" type="button" data-pg="-1" ${pageNo === 0 ? "disabled" : ""}>Previous</button><span style="align-self:center;padding:0 6px">Page ${pageNo + 1} of ${pages}</span><button class="btn sm" type="button" data-pg="1" ${pageNo >= pages - 1 ? "disabled" : ""}>Next</button></div>`;
}
Object.entries(FLT_IDS).forEach(([k, s]) => $(s).addEventListener("input", () => { flt[k] = $(s).value; pageNo = 0; renderTrades(); }));
$("#fltReset").addEventListener("click", () => { Object.entries(FLT_IDS).forEach(([k, s]) => { flt[k] = ""; $(s).value = ""; }); pageNo = 0; renderTrades(); });
$("#tradeTable").addEventListener("click", ev => {
  const s = ev.target.closest("[data-sort]");
  if (s) { const k = s.dataset.sort; sortBy = { key: k, dir: sortBy.key === k ? -sortBy.dir : -1 }; renderTrades(); }
});
$("#pager").addEventListener("click", ev => { const b = ev.target.closest("[data-pg]"); if (b) { pageNo += +b.dataset.pg; renderTrades(); $("#page-trades").scrollIntoView({ block: "start" }); } });

/* ============================== ANALYTICS ============================== */
let anPeriod = +(store.get("gj-an-period") ?? 0), calMonth = null, bdMode = "day";
function renderAnalytics() {
  segSet("#anPeriod", "period", anPeriod); segSet("#bdSeg", "bd", bdMode);
  const list = inPeriod(all(), anPeriod), s = stats(list);
  const m = (k, v, c, sub) => `<div><span>${k}</span><b class="num ${c || ""}">${v}</b><small>${sub || ""}</small></div>`;
  $("#anMetrics").innerHTML =
    m("Net P/L", s.closed ? money(s.net) : "-", cls(s.net), `${plural(s.closed, "closed trade")}`) +
    m("Expectancy", s.expectancy === null ? "-" : money(r2(s.expectancy)), cls(s.expectancy), "average per trade") +
    m("Profit factor", pfText(s.pf), "", "gross win ÷ gross loss") +
    m("Avg win / loss", s.avgWin === null && s.avgLoss === null ? "-" : `<span class="pos">${Charts.compact(s.avgWin || 0)}</span> / <span class="neg">${Charts.compact(Math.abs(s.avgLoss || 0))}</span>`, "", `${s.avgWinPips === null ? "-" : r1(s.avgWinPips)} / ${s.avgLossPips === null ? "-" : r1(Math.abs(s.avgLossPips))} pips`) +
    m("Max drawdown", s.dd ? "-$" + s.dd.toFixed(2) : "$0.00", s.dd ? "neg" : "", "peak to trough") +
    m("Streaks", `${s.maxWinStreak}W / ${s.maxLossStreak}L`, "", "longest win / loss run");

  renderCalendar(list);

  const months = [...groupNet(list, t => t.date.slice(0, 7)).entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  const tipFor = (title, l) => { const n = r2(sum(l.map(t => t.c.pl || 0))), w = l.filter(t => t.c.pips > 0).length;
    return `<div class="t">${esc(title)}</div><b class="${cls(n)}">${money(n)}</b> · ${plural(l.length, "trade")} · ${(w / l.length * 100).toFixed(0)}% wins`; };
  Charts.bars($("#monthChart"), months.map(([k, l]) => ({ label: MON[+k.slice(5) - 1], v: r2(sum(l.map(t => t.c.pl || 0))), tip: tipFor(fmtMonth(k), l) })), { label: "Profit and loss by month", height: 380 });

  const dows = groupNet(list, t => dowOf(t.date));
  const dayOrder = [1, 2, 3, 4, 5, ...(dows.has(6) ? [6] : []), ...(dows.has(0) ? [0] : [])];
  Charts.bars($("#dowChart"), dayOrder.map(d => { const l = dows.get(d) || []; return { label: DOW[d], v: r2(sum(l.map(t => t.c.pl || 0))), tip: l.length ? tipFor(DOWL[d], l) : `<div class="t">${DOWL[d]}</div>No trades` }; }), { label: "Profit and loss by weekday", height: 200 });

  const sess = groupNet(list, sessionOf);
  Charts.bars($("#sessionChart"), SESSIONS.map(([n, a, b]) => { const l = sess.get(n) || []; return { label: n, v: r2(sum(l.map(t => t.c.pl || 0))), tip: l.length ? tipFor(`${n} (${p2(a)}:00-${p2(b % 24)}:00)`, l) : `<div class="t">${n}</div>No trades` }; }),
    { label: "Profit and loss by session", height: 200, empty: "Log the time of your trades to see sessions." });

  const sideBox = ["Buy", "Sell"].map(sd => {
    const ss = stats(list.filter(t => t.side === sd));
    return `<div class="stat" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><span class="side ${sd === "Buy" ? "buy" : "sell"}" style="font-size:12px">${sd === "Buy" ? IC.up : IC.down}${sd}</span><span class="pill">${plural(ss.closed, "trade")}</span></div>
      <div style="display:flex;justify-content:space-between;align-items:baseline"><b class="num ${cls(ss.net)}" style="font-size:20px">${ss.closed ? money(ss.net) : "-"}</b><span class="muted" style="font-size:12.5px">${ss.winRate === null ? "-" : ss.winRate.toFixed(0) + "% wins"} · PF ${pfText(ss.pf)}</span></div>
      <div class="segbar" style="height:6px;margin:10px 0 0">${ss.closed ? `<span style="flex:${ss.wins};background:var(--win)"></span><span style="flex:${ss.be};background:var(--faint)"></span><span style="flex:${ss.losses};background:var(--loss)"></span>` : '<span style="flex:1;background:var(--surface-3)"></span>'}</div></div>`;
  }).join("");
  $("#sideCompare").innerHTML = sideBox;

  const mis = [...groupNet(list, mistakeOf).entries()].map(([k, l]) => ({ label: k, v: r2(sum(l.map(t => t.c.pl || 0))), tip: tipFor(k, l) })).sort((a, b) => a.v - b.v).slice(0, 8);
  Charts.hbars($("#mistakeChart"), mis, { label: "Net profit and loss by mistake", empty: "Tag trades with a mistake or emotion to see what they cost." });
  const res = [...groupNet(list, t => t.result || "Open").entries()].map(([k, l]) => ({ label: k, v: r2(sum(l.map(t => t.c.pl || 0))), tip: tipFor(k, l) })).sort((a, b) => b.v - a.v);
  Charts.hbars($("#resultChart"), res, { label: "Net profit and loss by result" });

  const groups = [...groupNet(list, bdMode === "day" ? t => t.date : t => t.date.slice(0, 7)).entries()].sort((a, b) => b[0].localeCompare(a[0]));
  $("#breakdown").innerHTML = groups.length ? `<table><thead><tr><th>${bdMode === "day" ? "Day" : "Month"}</th><th class="r">Trades</th><th class="r">Wins</th><th class="r">Win rate</th><th class="r">Pips</th><th class="r">P/L</th></tr></thead><tbody>` +
    groups.map(([k, l]) => { const g = stats(l); return `<tr><td>${bdMode === "day" ? `${DOW[dowOf(k)]} ${fmtDate(k)}` : fmtMonth(k)}</td><td class="r num">${g.closed}</td><td class="r num">${g.wins}</td><td class="r num">${g.winRate.toFixed(0)}%</td><td class="r num ${cls(g.pips)}">${signed(g.pips)}</td><td class="r num ${cls(g.net)}"><b>${money(g.net)}</b></td></tr>`; }).join("") + "</tbody></table>"
    : '<p class="muted" style="padding:10px 0">No closed trades in this period.</p>';
}
function renderCalendar(list) {
  if (!calMonth) { const last = closedOf(all()).slice(-1)[0]; calMonth = (last ? last.date : todayStr()).slice(0, 7); }
  const [y, mo] = calMonth.split("-").map(Number);
  $("#calMonth").textContent = `${MON[mo - 1]} ${y}`;
  const byDay = groupNet(list, t => t.date);
  const first = new Date(y, mo - 1, 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const vals = [...byDay.entries()].filter(([d]) => d.startsWith(calMonth)).map(([, l]) => Math.abs(sum(l.map(t => t.c.pl || 0))));
  const maxAbs = Math.max(1, ...vals);
  let monthNet = 0, monthDays = 0, html = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<div class="dow">${d}</div>`).join("");
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    if (i >= 35 && d.getMonth() !== mo - 1) break;
    const ds = dstr(d), l = byDay.get(ds), out = d.getMonth() !== mo - 1;
    let style = "", body = "";
    if (l) {
      const n = r2(sum(l.map(t => t.c.pl || 0))), k = 0.12 + 0.5 * Math.min(1, Math.abs(n) / maxAbs);
      if (!out) { monthNet += n; monthDays++; }
      const c = n > 0 ? "var(--win)" : n < 0 ? "var(--loss)" : "var(--faint)";
      style = `background:color-mix(in srgb,${c} ${Math.round(k * 100)}%,transparent);border-color:color-mix(in srgb,${c} 40%,transparent)`;
      body = `<b class="num">${money0(n)}</b><small>${plural(l.length, "trade")}</small>`;
    }
    html += `<div class="day${out ? " out" : ""}${ds === todayStr() ? " today" : ""}" style="${style}" ${l ? `title="${fmtDate(ds)}: ${money(r2(sum(l.map(t => t.c.pl || 0))))}"` : ""}><span class="d">${d.getDate()}</span>${body}</div>`;
  }
  $("#calendar").innerHTML = html;
  $("#calSub").innerHTML = monthDays ? `${plural(monthDays, "trading day")} · <b class="${cls(monthNet)}">${money(r2(monthNet))}</b> this month` : "No closed trades this month";
}
$("#calPrev").addEventListener("click", () => { const [y, m] = calMonth.split("-").map(Number); const d = new Date(y, m - 2, 1); calMonth = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; renderCalendar(inPeriod(all(), anPeriod)); });
$("#calNext").addEventListener("click", () => { const [y, m] = calMonth.split("-").map(Number); const d = new Date(y, m, 1); calMonth = `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; renderCalendar(inPeriod(all(), anPeriod)); });
$("#anPeriod").addEventListener("click", ev => { const b = ev.target.closest("button"); if (!b) return; anPeriod = +b.dataset.period; store.set("gj-an-period", anPeriod); renderAnalytics(); });
$("#bdSeg").addEventListener("click", ev => { const b = ev.target.closest("button"); if (!b) return; bdMode = b.dataset.bd; renderAnalytics(); });

/* ============================== SETTINGS ============================== */
function renderSettings() {
  $("#pName").value = USER.name; $("#pEmail").value = USER.email;
  $("#sPip").value = state.settings.pip; $("#sUsd").value = state.settings.usd;
  segSet("#themePick", "themeOpt", themeOpt());
  $("#acctList").innerHTML = accounts.map(a => `<div class="acct-item">
      <div class="avatar" style="width:32px;height:32px;font-size:12px;border-radius:10px">${esc(initials(a.name))}</div>
      <div class="grow"><b>${esc(a.name)}</b><span>${a.id === ACCOUNT ? "Open now · " + plural(state.trades.length, "trade") : "Switch to view its trades"}</span></div>
      ${a.id === ACCOUNT ? '<span class="pill info">Active</span>' : `<button class="btn sm" type="button" data-acct-open="${esc(a.id)}">Open</button>`}
      <button class="btn sm icon ghost" type="button" data-acct-rename="${esc(a.id)}" aria-label="Rename ${esc(a.name)}">${IC.edit}</button>
      ${accounts.length > 1 ? `<button class="btn sm icon ghost" type="button" data-acct-remove="${esc(a.id)}" aria-label="Remove ${esc(a.name)}" style="color:var(--loss)">${IC.del}</button>` : ""}
    </div>`).join("");
}
const setChanged = () => {
  const p = num($("#sPip").value), u = num($("#sUsd").value);
  if (p && p > 0) state.settings.pip = p;
  if (u !== null && u >= 0) state.settings.usd = u;
  save({ settings: true }); toast("Instrument settings saved");
};
$("#sPip").addEventListener("change", setChanged); $("#sUsd").addEventListener("change", setChanged);
$("#btnSyncNow").addEventListener("click", () => { markDirty({}); });

const formMsg = (sel, text, ok) => { const el = $(sel); el.textContent = text; el.className = "form-msg " + (ok ? "ok" : "err"); };
$("#profileForm").addEventListener("submit", async ev => {
  ev.preventDefault();
  try { const r = await http("/api/auth", "POST", { action: "profile", name: $("#pName").value }); USER = { ...USER, ...r.user }; store.set("gj-last-user", JSON.stringify(USER)); renderUser(); formMsg("#profileMsg", "Profile saved.", true); }
  catch (e) { if (e.status === 401) return signedOut(); formMsg("#profileMsg", e.message); }
});
$("#pwForm").addEventListener("submit", async ev => {
  ev.preventDefault();
  if ($("#pwNew").value !== $("#pwNew2").value) return formMsg("#pwMsg", "The two new passwords are different.");
  try { await http("/api/auth", "POST", { action: "password", current: $("#pwCur").value, password: $("#pwNew").value }); ev.target.reset(); formMsg("#pwMsg", "Password changed.", true); }
  catch (e) { if (e.status === 401) return signedOut(); formMsg("#pwMsg", e.message); }
});

/* ---------- theme ---------- */
const themeOpt = () => { const t = store.get("gj-theme"); return t === "light" || t === "dark" ? t : "system"; };
const mq = matchMedia("(prefers-color-scheme: light)");
function applyTheme() {
  const o = themeOpt(), t = o === "system" ? (mq.matches ? "light" : "dark") : o;
  document.documentElement.dataset.theme = t;
  $("#themeSwitch").setAttribute("aria-checked", String(t === "dark"));
  $('meta[name="theme-color"]').content = t === "dark" ? "#05070A" : "#EEF2F7";
  segSet("#themePick", "themeOpt", o);
  renderCurrent();
}
function setTheme(o) { o === "system" ? store.del("gj-theme") : store.set("gj-theme", o); applyTheme(); }
$("#themeSwitch").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
$("#themePick").addEventListener("click", ev => { const b = ev.target.closest("[data-theme-opt]"); if (b) setTheme(b.dataset.themeOpt); });
mq.addEventListener("change", () => { if (themeOpt() === "system") applyTheme(); });

/* ---------- user & accounts ---------- */
const initials = n => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("") || "?";
function renderUser() {
  $("#avatar").textContent = initials(USER.name);
  $("#userName").textContent = USER.name;
  $("#userEmail").textContent = USER.email;
}
let accounts = (() => { try { const a = JSON.parse(store.get(ACCTS_KEY)); if (Array.isArray(a) && a.length) return a; } catch (e) {} return [{ id: "main", name: "Main account" }]; })();
let accountsLoaded = false;
const acctName = () => (accounts.find(a => a.id === ACCOUNT) || { name: ACCOUNT }).name;
function renderAccounts() {
  const list = accounts.some(a => a.id === ACCOUNT) ? accounts : [...accounts, { id: ACCOUNT, name: ACCOUNT }];
  $("#acctSel").innerHTML = list.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("");
  $("#acctSel").value = ACCOUNT;
  if (page === "settings") renderSettings();
}
function storeAccounts(list) { accounts = list; store.set(ACCTS_KEY, JSON.stringify(list)); renderAccounts(); }
async function loadAccounts() {
  if (accountsLoaded) return;
  try {
    const r = await http("/api/accounts");
    accountsLoaded = true; storeAccounts(r.accounts);
    if (!r.accounts.some(a => a.id === ACCOUNT)) switchTo(r.accounts[0].id, true);
  } catch (e) { if (e.status === 401) signedOut(); }
}
async function switchTo(id, force) {
  if (id === ACCOUNT) return;
  if (!force && meta.dirty) {
    await push();
    if (meta.dirty && !confirm("Some changes are not saved to the cloud yet. They stay in this browser and are sent when you open this account again. Switch anyway?")) { $("#acctSel").value = ACCOUNT; return; }
  }
  leaving = true; store.set(ACCT_KEY, id); location.reload();
}
async function accountCall(method, body, query) {
  try { return await http("/api/accounts" + (query || ""), method, body); }
  catch (e) { if (e.status === 401) signedOut(); else toast(e.message, true); return null; }
}
$("#acctSel").addEventListener("change", ev => switchTo(ev.target.value));
$("#acctNew").addEventListener("click", async () => {
  const name = (prompt("Name for the new account (for example: Prop firm 50k, Live, Demo):") || "").trim();
  if (!name) return;
  const r = await accountCall("POST", { name });
  if (r) { storeAccounts(r.accounts); switchTo(r.created); }
});
$("#acctList").addEventListener("click", async ev => {
  const o = ev.target.closest("[data-acct-open]"), rn = ev.target.closest("[data-acct-rename]"), rm = ev.target.closest("[data-acct-remove]");
  if (o) switchTo(o.dataset.acctOpen);
  if (rn) {
    const a = accounts.find(x => x.id === rn.dataset.acctRename); if (!a) return;
    const name = (prompt("New name for this account:", a.name) || "").trim();
    if (!name || name === a.name) return;
    const r = await accountCall("PATCH", { id: a.id, name });
    if (r) { storeAccounts(r.accounts); toast("Account renamed"); }
  }
  if (rm) {
    const a = accounts.find(x => x.id === rm.dataset.acctRemove); if (!a) return;
    if (!confirm(`Remove "${a.name}" from the list?\n\nIts trades are NOT erased: its CSV file stays in your cloud storage.`)) return;
    const r = await accountCall("DELETE", null, "?id=" + encodeURIComponent(a.id));
    if (r) { storeAccounts(r.accounts); if (a.id === ACCOUNT) switchTo(r.accounts[0].id, true); else toast("Account removed"); }
  }
});

/* ---------- sign out ---------- */
async function logout() {
  if (meta.dirty) await push();
  if (meta.dirty && !confirm("Some changes are not saved to the cloud yet and will be lost if you sign out. Sign out anyway?")) return;
  try { await http("/api/auth", "POST", { action: "logout" }); } catch (e) {}
  // remove this user's copy from the browser so the next person cannot see it
  Object.keys(localStorage).filter(k => k.startsWith(NS + "-")).forEach(k => store.del(k));
  store.del("gj-last-user");
  leaving = true; location.replace("/login");
}

/* ============================== DRAWERS ============================== */
let openDrawer = null, lastFocus = null;
function showDrawer(id) {
  if (openDrawer && openDrawer.id !== id) hideDrawer(true);
  const d = $("#" + id); lastFocus = document.activeElement;
  d.classList.add("on"); d.setAttribute("aria-hidden", "false"); $("#overlay").classList.add("on");
  openDrawer = d; document.body.style.overflow = "hidden";
  setTimeout(() => { const f = d.querySelector("input:not([type=hidden]),button:not([data-close])"); if (f) f.focus(); }, 60);
}
function hideDrawer(silent) {
  if (!openDrawer) return;
  if (openDrawer.id === "tradeDrawer" && !silent) discardUploads();
  openDrawer.classList.remove("on"); openDrawer.setAttribute("aria-hidden", "true");
  $("#overlay").classList.remove("on"); document.body.style.overflow = "";
  openDrawer = null;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
$("#overlay").addEventListener("click", () => hideDrawer());
document.addEventListener("keydown", ev => {
  if (ev.key === "Escape") { if ($("#lightbox").classList.contains("on")) return closeLightbox(); if (openDrawer) hideDrawer(); }
  if (ev.key === "Tab" && openDrawer) {   // keep focus inside the open drawer
    const f = $$("button:not([disabled]),input:not([type=hidden]):not([hidden]),select,textarea,[tabindex='0']", openDrawer).filter(x => x.offsetParent);
    if (!f.length) return;
    if (ev.shiftKey && document.activeElement === f[0]) { ev.preventDefault(); f[f.length - 1].focus(); }
    else if (!ev.shiftKey && document.activeElement === f[f.length - 1]) { ev.preventDefault(); f[0].focus(); }
  }
  if (ev.key === "Enter" && ev.target.matches("tr[data-open]")) openDetail(ev.target.dataset.open);
  if ((ev.key === "n" || ev.key === "N") && !openDrawer && !ev.target.closest("input,textarea,select") && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); openForm(); }
});
$$("[data-close]").forEach(b => b.addEventListener("click", () => hideDrawer()));

/* ---------- lightbox ---------- */
function openLightbox(file) { $("#lbImg").src = shotUrl(file); const lb = $("#lightbox"); lb.classList.add("on"); lb.setAttribute("aria-hidden", "false"); $("#lbClose").focus(); }
function closeLightbox() { const lb = $("#lightbox"); lb.classList.remove("on"); lb.setAttribute("aria-hidden", "true"); }
$("#lightbox").addEventListener("click", ev => { if (ev.target !== $("#lbImg")) closeLightbox(); });

/* ---------- trade detail ---------- */
let detailId = null;
function openDetail(id) {
  const t = all().find(x => String(x.id) === String(id)); if (!t) return;
  detailId = t.id;
  $("#detailTitle").innerHTML = `${esc(t.symbol || "XAUUSD")} <span class="side ${t.side === "Sell" ? "sell" : "buy"}" style="font-size:13px">${esc(t.side)}</span>`;
  $("#detailSub").textContent = `${DOWL[dowOf(t.date)]}, ${fmtDate(t.date)}${t.time ? " at " + t.time : ""}`;
  const st = (k, v, c = "") => `<div class="stat"><span>${k}</span><b class="num ${c}">${v}</b></div>`;
  const txt = (h, v) => v ? `<div class="detail-text"><h4>${h}</h4><p>${esc(v)}</p></div>` : "";
  $("#detailBody").innerHTML = `
    ${t.shot ? `<button class="detail-shot" type="button" data-zoom="${esc(t.shot)}" aria-label="Open screenshot full size"><img src="${esc(shotUrl(t.shot))}" alt="Chart screenshot of this trade"></button>`
      : `<div class="drop" data-edit="${esc(t.id)}" style="margin-bottom:18px"><div class="art">${IC.img}</div><b>No screenshot yet</b><small>Edit the trade to attach your chart</small></div>`}
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">${resultPill(t.result)}${t.c.pips === null ? "" : outcomePill(t)}${mistakeOf(t) !== "No mistake" ? `<span class="pill warn">${esc(mistakeOf(t))}</span>` : ""}</div>
    <div class="detail-grid">
      ${st("Profit / loss", t.c.pl === null ? "Open" : money(t.c.pl), cls(t.c.pl))}${st("Pips", signed(t.c.pips), cls(t.c.pips))}${st("Lot size", esc(t.lot) || "-")}
      ${st("Entry", esc(t.entry) || "-")}${st("Exit", esc(t.exit) || "-")}${st("Planned RR", t.c.rr === null ? "-" : "1 : " + t.c.rr.toFixed(2))}
      ${st("Stop loss", esc(t.sl) || "-")}${st("Take profit", esc(t.tp) || "-")}${st("SL distance", t.c.slPips === null ? "-" : t.c.slPips + " pips")}
    </div>
    ${num(t.after) !== null ? `<p class="muted" style="margin:-6px 0 16px;font-size:12.5px">After TP the market moved <b class="${cls(num(t.after))}">${signed(num(t.after))} pips</b>.</p>` : ""}
    ${txt("Why I took this trade", t.reason)}${txt("Notes and lesson", t.notes)}`;
  showDrawer("detailDrawer");
}
$("#detailEdit").addEventListener("click", () => { const id = detailId; hideDrawer(true); openForm(id); });
$("#detailDel").addEventListener("click", () => { if (deleteTrade(detailId)) hideDrawer(true); });

function deleteTrade(id) {
  const t = state.trades.find(x => String(x.id) === String(id)); if (!t) return false;
  if (!confirm(`Delete the ${t.side} trade from ${fmtDate(t.date)}? This cannot be undone.`)) return false;
  state.trades = state.trades.filter(x => String(x.id) !== String(id));
  if (t.shot) removeShot(t.shot);
  save({ del: [String(id)] }); toast("Trade deleted");
  return true;
}

/* ---------- log / edit trade form ---------- */
const F = { date: "#fDate", time: "#fTime", symbol: "#fSymbol", side: "#fSide", lot: "#fLot", entry: "#fEntry", sl: "#fSl", tp: "#fTp",
            result: "#fResult", exit: "#fExit", after: "#fAfter", mistake: "#fMistake", reason: "#fReason", notes: "#fNotes" };
const formData = () => ({ ...Object.fromEntries(Object.entries(F).map(([k, s]) => [k, $(s).value.trim()])), shot: shot.file || "" });
let editId = null;
const shot = { file: "", orig: "", uploaded: [], busy: false, preview: "" };

function setSide(v) { $("#fSide").value = v; $$(".side-toggle button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === v))); updatePreview(); }
$$(".side-toggle button").forEach(b => b.addEventListener("click", () => setSide(b.dataset.v)));

function openForm(id) {
  const t = id ? state.trades.find(x => String(x.id) === String(id)) : null;
  const last = [...all()].reverse()[0];
  $("#tradeForm").reset();
  if (t) {
    Object.entries(F).forEach(([k, s]) => { $(s).value = t[k] ?? ""; });
    editId = t.id; Object.assign(shot, { file: t.shot || "", orig: t.shot || "", uploaded: [], busy: false, preview: "" });
    $("#formTitle").textContent = "Edit trade"; $("#formSub").textContent = `${fmtDate(t.date)} · ${t.side}`; $("#btnSave").textContent = "Update trade";
  } else {
    editId = null; Object.assign(shot, { file: "", orig: "", uploaded: [], busy: false, preview: "" });
    $(F.date).value = todayStr();
    $(F.time).value = `${p2(new Date().getHours())}:${p2(new Date().getMinutes())}`;
    $(F.symbol).value = last ? last.symbol || "XAUUSD" : "XAUUSD";
    if (last) $(F.lot).value = last.lot;
    $("#formTitle").textContent = "Log a trade"; $("#formSub").textContent = "Fill what you know now. You can complete it later."; $("#btnSave").textContent = "Save trade";
  }
  setSide($(F.side).value || "Buy");
  renderShot(); updatePreview(); showDrawer("tradeDrawer");
}
function updatePreview() {
  const c = calc(formData()), parts = [];
  if (c.pips !== null) parts.push(`<span class="pill ${c.pips > 0 ? "win" : c.pips < 0 ? "loss" : ""}">${signed(c.pips)} pips</span>`);
  if (c.pl !== null) parts.push(`<span class="pill ${c.pl > 0 ? "win" : c.pl < 0 ? "loss" : ""}">${money(c.pl)}</span>`);
  if (c.slPips !== null) parts.push(`<span class="pill">SL ${c.slPips} pips</span>`);
  if (c.rr !== null) parts.push(`<span class="pill info">RR 1 : ${c.rr.toFixed(2)}</span>`);
  $("#preview").innerHTML = parts.join("") || '<span class="faint">Pips, P/L and RR are worked out as you type.</span>';
}
$("#tradeForm").addEventListener("input", updatePreview);
$("#fResult").addEventListener("change", () => {
  const r = $("#fResult").value;
  if (!$("#fExit").value) {
    if (r === "TP Hit" && $("#fTp").value) $("#fExit").value = $("#fTp").value;
    if (r === "SL Hit" && $("#fSl").value) $("#fExit").value = $("#fSl").value;
    if (r === "Breakeven" && $("#fEntry").value) $("#fExit").value = $("#fEntry").value;
  }
  updatePreview();
});
$("#tradeForm").addEventListener("submit", ev => {
  ev.preventDefault();
  if (shot.busy) return toast("Please wait, the screenshot is still uploading", true);
  const d = formData();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) { $(F.date).focus(); return toast("Please pick a date", true); }
  if (!d.entry) { $(F.entry).focus(); return toast("Please type the entry price", true); }
  if (!d.lot) { $(F.lot).focus(); return toast("Please type the lot size", true); }
  let id = editId;
  if (editId) { const i = state.trades.findIndex(t => String(t.id) === String(editId)); if (i >= 0) state.trades[i] = { ...d, id: editId }; }
  else { id = newId(); state.trades.push({ ...d, id }); }
  // tidy up screenshots that were replaced or uploaded and then dropped
  if (shot.orig && shot.orig !== shot.file) removeShot(shot.orig);
  shot.uploaded.filter(f => f !== shot.file).forEach(removeShot);
  shot.uploaded = [];
  const wasEdit = !!editId;
  save({ touch: [String(id)] }); hideDrawer(true);
  toast(wasEdit ? "Trade updated" : "Trade saved");
});

/* ---------- screenshots ---------- */
function renderShot() {
  const box = $("#shotBox");
  if (shot.file || shot.busy) {
    const src = shot.preview || (shot.file ? shotUrl(shot.file) : "");
    box.innerHTML = `<div class="shot-prev">${src ? `<img src="${esc(src)}" alt="Screenshot preview">` : '<div style="height:160px"></div>'}
      ${shot.busy ? '<div class="busy"><span><span class="spinner"></span>Uploading...</span></div>' : `<div class="bar"><button class="btn sm" type="button" id="shotReplace">Replace</button><button class="btn sm" type="button" id="shotRemove">Remove</button></div>`}</div>`;
    if (!shot.busy) { $("#shotReplace").onclick = () => $("#shotFile").click(); $("#shotRemove").onclick = () => { shot.file = ""; shot.preview = ""; renderShot(); }; }
  } else {
    box.innerHTML = `<div class="drop" id="drop" role="button" tabindex="0" aria-label="Add a chart screenshot"><div class="art">${IC.upload}</div><b>Drop your chart screenshot here</b><div>or click to choose a file</div><small>PNG, JPG or WebP · paste with Ctrl+V · compressed automatically</small></div>`;
    const dz = $("#drop");
    dz.onclick = () => $("#shotFile").click();
    dz.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("#shotFile").click(); } };
    dz.ondragover = e => { e.preventDefault(); dz.classList.add("over"); };
    dz.ondragleave = () => dz.classList.remove("over");
    dz.ondrop = e => { e.preventDefault(); dz.classList.remove("over"); const f = [...e.dataTransfer.files].find(x => x.type.startsWith("image/")); if (f) attach(f); };
  }
}
$("#shotFile").addEventListener("change", ev => { const f = ev.target.files[0]; ev.target.value = ""; if (f) attach(f); });
document.addEventListener("paste", ev => {
  if (!openDrawer || openDrawer.id !== "tradeDrawer") return;
  const item = [...(ev.clipboardData || {}).items || []].find(i => i.type.startsWith("image/"));
  if (item) { ev.preventDefault(); attach(item.getAsFile()); }
});
async function compress(file) {
  const MAXW = 2200;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAXW / bmp.width), w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    cv.getContext("2d").drawImage(bmp, 0, 0, w, h);
    let blob = await new Promise(r => cv.toBlob(r, "image/webp", 0.86));
    if (!blob || blob.type !== "image/webp") blob = await new Promise(r => cv.toBlob(r, "image/jpeg", 0.88));
    if (blob && (blob.size < file.size || file.size > 3.5e6)) return blob;
  } catch (e) {}
  return file;
}
async function attach(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) && !/^image\//.test(file.type)) return toast("Please choose an image file", true);
  if (!navigator.onLine) return toast("You are offline. Screenshots need a connection to upload.", true);
  shot.busy = true; shot.preview = URL.createObjectURL(file); renderShot();
  try {
    const blob = await compress(file);
    if (blob.size > 4e6) throw new Error("This image is too large even after compression (max 4 MB)");
    const r = await http("/api/media?" + acctQ, "POST", null, blob);
    shot.file = r.file; shot.uploaded.push(r.file);
  } catch (e) {
    if (e.status === 401) return signedOut();
    toast("Screenshot not uploaded: " + e.message, true);
    shot.preview = ""; shot.file = shot.file || "";
  } finally { shot.busy = false; renderShot(); }
}
function removeShot(file) { http("/api/media?" + acctQ + "&file=" + encodeURIComponent(file), "DELETE").catch(() => {}); }
function discardUploads() { shot.uploaded.forEach(removeShot); shot.uploaded = []; }

/* ---------- global clicks ---------- */
document.addEventListener("click", ev => {
  const a = ev.target.closest("[data-action]");
  if (a) {
    const act = a.dataset.action;
    $("#exportMenu").hidden = true; $("#exportBtn").setAttribute("aria-expanded", "false");
    if (act === "new-trade") openForm();
    else if (act === "logout") logout();
    else if (act === "export-xlsx") exportXlsx();
    else if (act === "export-csv") exportCsv();
    else if (act === "export-json") exportJson();
    else if (act === "import") $("#fileImport").click();
    return;
  }
  const z = ev.target.closest("[data-zoom]"); if (z) { ev.stopPropagation(); return openLightbox(z.dataset.zoom); }
  const ed = ev.target.closest("[data-edit]"); if (ed) { ev.stopPropagation(); hideDrawer(true); return openForm(ed.dataset.edit); }
  const dl = ev.target.closest("[data-del]"); if (dl) { ev.stopPropagation(); return deleteTrade(dl.dataset.del); }
  const op = ev.target.closest("[data-open]"); if (op) return openDetail(op.dataset.open);
  if (!ev.target.closest("#exportBtn") && !ev.target.closest("#exportMenu")) { $("#exportMenu").hidden = true; $("#exportBtn").setAttribute("aria-expanded", "false"); }
});
$("#exportBtn").addEventListener("click", () => { const m = $("#exportMenu"); m.hidden = !m.hidden; $("#exportBtn").setAttribute("aria-expanded", String(!m.hidden)); });
$("#menuBtn").addEventListener("click", () => $("#sidebar").classList.toggle("on"));

/* ============================== EXPORT / IMPORT ============================== */
// Column names are identical to the CSV the server writes (lib/journal.js).
const KEYS = ["date", "time", "symbol", "side", "lot", "entry", "sl", "tp", "reason", "result", "exit", "after", "mistake", "notes", "shot"];
const HEAD = ["Date", "Time", "Symbol", "Buy / Sell", "Lot", "Entry price", "Stop Loss (SL)", "Take Profit (TP) plan", "Trade reason", "Result",
              "Exit price", "Pips moved after TP", "Mistake / Emotion", "Notes / Lesson", "Screenshot",
              "Pips (auto)", "Profit / Loss $ (auto)", "SL distance pips (auto)", "Planned RR (auto)", "ID (do not edit)"];
const ALIASES = {
  date: ["date"], time: ["time"], symbol: ["symbol"], side: ["buy / sell", "side", "buy/sell"], lot: ["lot", "lot size"],
  entry: ["entry price", "entry"], sl: ["stop loss (sl)", "stop loss", "sl"], tp: ["take profit (tp) plan", "take profit", "tp"],
  reason: ["trade reason", "reason", "trade ka reason (kis base par li)"], result: ["result", "result (kya hua)"], exit: ["exit price", "exit"],
  after: ["pips moved after tp", "after tp move (pips)", "tp ke baad market kitna aur chali (pips)"],
  mistake: ["mistake / emotion", "mistake"], notes: ["notes / lesson", "notes"], shot: ["screenshot"], id: ["id (do not edit)", "id"],
};
const tableData = () => all().map(t => [...KEYS.map(k => t[k] ?? ""), t.c.pips ?? "", t.c.pl ?? "", t.c.slPips ?? "", t.c.rr ?? "", t.id]);
function download(name, blob) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const stamp = () => (ACCOUNT === "main" ? "" : ACCOUNT + "-") + todayStr();
function exportJson() { download(`gold-journal-backup-${stamp()}.json`, new Blob([JSON.stringify(state, null, 2)], { type: "application/json" })); toast("Backup downloaded"); }
async function exportCsv() {
  let text = null;
  try { if (meta.dirty) await push(); text = await api("GET", null, "format=csv"); } catch (e) {}
  if (text === null) {
    const cell = v => { const s = String(v ?? ""); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    text = [HEAD, ...tableData()].map(r => r.map(cell).join(",")).join("\r\n");
  }
  download(`gold-journal-${stamp()}.csv`, new Blob([text.startsWith("﻿") ? text : "﻿" + text], { type: "text/csv" }));
  toast("CSV downloaded");
}
function exportXlsx() {
  if (!window.XLSX) { alert("The Excel library did not load. Use Export CSV instead, it opens in Excel too."); return; }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([HEAD, ...tableData()]);
  ws["!cols"] = [12, 8, 9, 9, 6, 10, 12, 14, 40, 13, 10, 12, 18, 36, 22, 8, 12, 12, 9, 14].map(wch => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, "Journal");
  const mk = (keyFn, label) => {
    const g = [...groupNet(all(), keyFn).entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, l]) => { const s = stats(l); return [k, s.closed, s.wins, s.closed ? s.wins / s.closed : 0, s.pips, s.net]; });
    const sh = XLSX.utils.aoa_to_sheet([[label, "Trades", "Wins", "Win rate", "Pips", "P/L ($)"], ...g]);
    sh["!cols"] = [12, 8, 8, 10, 10, 12].map(wch => ({ wch })); return sh;
  };
  XLSX.utils.book_append_sheet(wb, mk(t => t.date, "Day"), "By day");
  XLSX.utils.book_append_sheet(wb, mk(t => t.date.slice(0, 7), "Month"), "By month");
  XLSX.writeFile(wb, `gold-journal-${stamp()}.xlsx`);
  toast("Excel file downloaded");
}
$("#fileImport").addEventListener("change", async ev => {
  const f = ev.target.files[0]; ev.target.value = ""; if (!f) return;
  try {
    let incoming = [], skipped = 0, importedSettings = false;
    if (/\.json$/i.test(f.name)) {
      const j = JSON.parse(await f.text());
      incoming = Array.isArray(j) ? j : j.trades;
      if (!Array.isArray(incoming)) throw new Error("not a journal backup");
      if (j.settings && confirm("Also use the pip and dollar settings from this backup?")) { Object.assign(state.settings, j.settings); importedSettings = true; }
    } else {
      if (!window.XLSX) throw new Error("the Excel library did not load");
      const isCsv = /\.csv$/i.test(f.name);
      const wb = isCsv ? XLSX.read(await f.text(), { type: "string", raw: true }) : XLSX.read(await f.arrayBuffer(), { type: "array" });
      const data = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
      const norm = v => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
      const hi = data.findIndex(r => r.some(c => ALIASES.date.includes(norm(c))) && r.some(c => ALIASES.entry.includes(norm(c))));
      if (hi < 0) throw new Error("could not find the Date and Entry columns");
      const col = {};
      data[hi].forEach((h, i) => { for (const k in ALIASES) if (!(k in col) && ALIASES[k].includes(norm(h))) col[k] = i; });
      const toD = v => {
        if (v instanceof Date) return dstr(v);
        if (typeof v === "number") return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
        return String(v).trim().slice(0, 10);
      };
      const toT = v => {
        if (v instanceof Date) return `${p2(v.getHours())}:${p2(v.getMinutes())}`;
        if (typeof v === "number") { const m = Math.round((v % 1) * 1440); return `${p2(Math.floor(m / 60) % 24)}:${p2(m % 60)}`; }
        return String(v ?? "").trim().slice(0, 5);
      };
      data.slice(hi + 1).forEach(r => {
        if (norm(r[0]) === "ex.") return;
        if (r[col.date] === "" || r[col.entry] === "") return;
        const t = {};
        KEYS.forEach(k => { t[k] = k in col ? r[col[k]] ?? "" : ""; });
        if ("id" in col && r[col.id] !== "") t.id = String(r[col.id]);
        t.date = toD(t.date); t.time = toT(t.time);
        KEYS.forEach(k => { if (k !== "date" && k !== "time" && typeof t[k] !== "string") t[k] = String(t[k]); });
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) { skipped++; return; }
        incoming.push(t);
      });
    }
    const keyOf = t => `${t.date}|${t.time}|${t.side}|${t.entry}|${t.exit}`;
    const have = new Set(state.trades.map(t => String(t.id))), haveK = new Set(state.trades.map(keyOf));
    const fresh = incoming.filter(t => t && t.date && !have.has(String(t.id)) && !haveK.has(keyOf(t)));
    const note = skipped ? ` (${plural(skipped, "row")} skipped: date not readable)` : "";
    if (!fresh.length) { toast("Nothing new to import. Those trades are already here." + note); if (importedSettings) save({ settings: true }); return; }
    if (!confirm(`Add ${plural(fresh.length, "trade")} to "${acctName()}"?`)) return;
    const ids = [];
    fresh.forEach(t => { const id = t.id || newId(); ids.push(String(id)); state.trades.push({ ...t, id }); });
    save({ touch: ids, settings: importedSettings });
    toast(`Imported ${plural(fresh.length, "trade")}${note}`);
  } catch (e) {
    toast("Import failed: " + e.message + ". Use a backup (.json) or an Excel/CSV file exported from this journal.", true);
  }
});

/* ============================== START ============================== */
let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(renderCurrent, 150); });
renderUser(); renderAccounts();
$("#app").hidden = false;
applyTheme();     // also renders the current page
route();
pull();
})();
