import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, HEADER, calc, cleanTrades, fromCsv, toCsv } from "../lib/journal.js";

const example = { id: "ex1", date: "2026-12-09", time: "14:35", symbol: "XAUUSD", side: "Buy", lot: "0.01", entry: "3637.34",
  sl: "3630.96", tp: "3645.34", reason: "Swing high ka BOS, fib 0.5", result: "TP Hit", exit: "3645.34", after: "35", mistake: "None", notes: "ok" };

test("calc matches the example row in Trading_Journal.xlsx (80 pips, $8, SL 63.8, RR 1.25)", () => {
  assert.deepEqual(calc(example, DEFAULTS), { pips: 80, pl: 8, slPips: 63.8, rr: 1.25 });
});
test("calc: sell trade, losing trade, open trade", () => {
  assert.equal(calc({ ...example, side: "Sell", exit: "3640.34" }, DEFAULTS).pips, -30);
  assert.equal(calc({ ...example, exit: "" }, DEFAULTS).pips, null);
  assert.deepEqual(calc({ ...example, exit: "3630.96", lot: "0.1" }, DEFAULTS).pips, -63.8);
  assert.equal(calc({ ...example, exit: "3630.96", lot: "0.1" }, DEFAULTS).pl, -63.8);
});
test("CSV round trip keeps every field, even commas, quotes, newlines and Roman Urdu", () => {
  const tricky = { ...example, id: "t2", reason: 'He said "buy", then\nI waited — sabr rakha, theek hai', notes: "=SUM(A1:A9)", mistake: "-FOMO", symbol: "@XAU" };
  const csv = toCsv([example, tricky], DEFAULTS);
  assert.ok(csv.startsWith("\ufeff"));
  assert.equal(csv.split("\r\n")[0].replace("\ufeff", ""), HEADER.join(","));
  const back = fromCsv(csv);
  assert.equal(back.length, 2);
  assert.deepEqual(back.find((t) => t.id === "t2"), cleanTrades([tricky])[0]);
  assert.deepEqual(back.find((t) => t.id === "ex1"), cleanTrades([example])[0]);
});
test("formula-looking text is neutralised in the file but restored when read back", () => {
  const csv = toCsv([{ ...example, notes: "=HYPERLINK(1)" }], DEFAULTS);
  assert.match(csv, /'=HYPERLINK\(1\)/);
  assert.equal(fromCsv(csv)[0].notes, "=HYPERLINK(1)");
});
test("auto columns are written to the CSV", () => {
  const row = toCsv([example], DEFAULTS).split("\r\n")[1].split(",");
  assert.deepEqual(row.slice(-6), ["", "80", "8", "63.8", "1.25", "ex1"]);
});
test("trades are sorted by date and time in the file", () => {
  const a = { ...example, id: "a", date: "2026-12-10" }, b = { ...example, id: "b", date: "2026-12-01" };
  assert.deepEqual(fromCsv(toCsv([a, b], DEFAULTS)).map((t) => t.id), ["b", "a"]);
});
test("bad rows are dropped, bad values cleaned", () => {
  const out = cleanTrades([{ id: "x", date: "not a date" }, { id: "y", date: "2026-01-02", entry: "abc", side: "Hold", result: "???" }, null, { id: "y", date: "2026-01-02" }]);
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].entry, out[0].side, out[0].result], ["", "", "Open"]);
});
test("empty journal gives a header-only CSV that reads back empty", () => {
  assert.deepEqual(fromCsv(toCsv([], DEFAULTS)), []);
});
test("browser column names are identical to the server's", () => {
  const html = readFileSync(new URL("../public/assets/app.js", import.meta.url), "utf8");
  const m = html.match(/const HEAD = (\[[\s\S]*?\]);/);
  assert.deepEqual(JSON.parse(m[1]), HEADER);
});
