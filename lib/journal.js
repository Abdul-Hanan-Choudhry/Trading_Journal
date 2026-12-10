// Shared journal logic used by the API: calculations, CSV writing/reading, validation.
// The CSV is the single sheet. Column order below is the column order in the file.

export const DEFAULTS = { pip: 0.1, usd: 10 };

// [key, column label]. Inputs first, then auto-calculated columns, then the row ID.
export const INPUT_COLUMNS = [
  ["date", "Date"],
  ["time", "Time"],
  ["symbol", "Symbol"],
  ["side", "Buy / Sell"],
  ["lot", "Lot"],
  ["entry", "Entry price"],
  ["sl", "Stop Loss (SL)"],
  ["tp", "Take Profit (TP) plan"],
  ["reason", "Trade reason"],
  ["result", "Result"],
  ["exit", "Exit price"],
  ["after", "Pips moved after TP"],
  ["mistake", "Mistake / Emotion"],
  ["notes", "Notes / Lesson"],
  ["shot", "Screenshot"],
];
export const AUTO_COLUMNS = [
  ["pips", "Pips (auto)"],
  ["pl", "Profit / Loss $ (auto)"],
  ["slPips", "SL distance pips (auto)"],
  ["rr", "Planned RR (auto)"],
];
export const ID_COLUMN = ["id", "ID (do not edit)"];
export const HEADER = [...INPUT_COLUMNS, ...AUTO_COLUMNS, ID_COLUMN].map((c) => c[1]);

export const RESULTS = ["Open", "TP Hit", "SL Hit", "Partial TP", "Breakeven", "Manual Close"];
const NUMERIC = new Set(["lot", "entry", "sl", "tp", "exit", "after"]);
const TEXT = new Set(["symbol", "reason", "mistake", "notes"]);

/* ---------- maths (same formulas as the browser and the original Excel file) ---------- */
const num = (v) => {
  if (v === "" || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const r1 = (x) => { const v = Math.round(x * 10) / 10; return v === 0 ? 0 : v; };
const r2 = (x) => { const v = Math.round(x * 100) / 100; return v === 0 ? 0 : v; };

export function calc(t, settings) {
  const pip = num(settings.pip) || DEFAULTS.pip;
  const usd = num(settings.usd) ?? DEFAULTS.usd;
  const e = num(t.entry), s = num(t.sl), tp = num(t.tp), x = num(t.exit), lot = num(t.lot);
  const closed = x !== null && e !== null && (t.side === "Buy" || t.side === "Sell");
  const pips = closed ? r1((t.side === "Buy" ? x - e : e - x) / pip) : null;
  const pl = pips !== null && lot !== null ? r2(pips * lot * usd) : null;
  const slPips = e !== null && s !== null ? r1(Math.abs(e - s) / pip) : null;
  const rr = e !== null && s !== null && tp !== null && e !== s ? r2(Math.abs(tp - e) / Math.abs(e - s)) : null;
  return { pips, pl, slPips, rr };
}

/* ---------- validation / cleaning ---------- */
const str = (v, max = 4000) => String(v ?? "").replace(/\r\n?/g, "\n").trim().slice(0, max);

export function cleanSettings(s) {
  const pip = num(s?.pip), usd = num(s?.usd);
  return { pip: pip && pip > 0 ? pip : DEFAULTS.pip, usd: usd !== null && usd >= 0 ? usd : DEFAULTS.usd };
}

export function cleanTrades(list) {
  if (!Array.isArray(list) || list.length > 20000) return null;
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const t = {};
    t.id = str(raw.id, 64) || Math.random().toString(36).slice(2, 12);
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    t.date = str(raw.date, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date)) continue; // a trade without a valid date cannot be placed in the journal
    t.time = /^\d{2}:\d{2}$/.test(str(raw.time, 5)) ? str(raw.time, 5) : "";
    t.side = raw.side === "Buy" || raw.side === "Sell" ? raw.side : "";
    t.result = RESULTS.includes(raw.result) ? raw.result : "Open";
    t.shot = /^[a-z0-9]{8,40}\.(webp|jpg|png)$/.test(str(raw.shot, 60)) ? str(raw.shot, 60) : "";
    for (const [k] of INPUT_COLUMNS) {
      if (k in t) continue;
      const v = str(raw[k], k === "reason" || k === "notes" ? 4000 : 200);
      t[k] = NUMERIC.has(k) ? (num(v) === null ? "" : v) : v;
    }
    out.push(t);
  }
  return out;
}

/* ---------- CSV ---------- */
// Spreadsheet apps run text that starts with = + - @ as a formula. Prefix it with ' on write, strip on read.
const guard = (s) => (/^[=+\-@\t\r]/.test(s) ? "'" + s : s);
const unguard = (s) => (/^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s);
const cell = (v) => {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const sortKey = (t) => `${t.date} ${t.time || "00:00"}`;

export function toCsv(trades, settings) {
  const sorted = [...trades].sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.id.localeCompare(b.id));
  const lines = [HEADER.map(cell).join(",")];
  for (const t of sorted) {
    const c = calc(t, settings);
    const row = [
      ...INPUT_COLUMNS.map(([k]) => (TEXT.has(k) ? guard(t[k] ?? "") : t[k] ?? "")),
      c.pips ?? "", c.pl ?? "", c.slPips ?? "", c.rr ?? "",
      t.id,
    ];
    lines.push(row.map(cell).join(","));
  }
  return "\ufeff" + lines.join("\r\n") + "\r\n"; // BOM so Excel reads UTF-8 correctly
}

function parseRows(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  const src = text.replace(/^\ufeff/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}

export function fromCsv(text) {
  const rows = parseRows(text || "");
  if (!rows.length) return [];
  const labelToKey = new Map([...INPUT_COLUMNS, ID_COLUMN].map(([k, l]) => [l.toLowerCase(), k]));
  const cols = rows[0].map((h) => labelToKey.get(h.trim().toLowerCase()) || null);
  const trades = rows.slice(1).map((r) => {
    const t = {};
    cols.forEach((k, i) => { if (k) t[k] = TEXT.has(k) ? unguard(r[i] ?? "") : r[i] ?? ""; });
    return t;
  });
  return cleanTrades(trades) || [];
}
