import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "journal-"));
process.env.JOURNAL_LOCAL_DIR = dir;
process.env.JOURNAL_PASSWORD = "correct horse battery";
const { default: api } = await import("../api/journal.js");

const call = (method, { body, key = process.env.JOURNAL_PASSWORD, query = "" } = {}) =>
  api.fetch(new Request("http://x/api/journal" + query, { method, headers: { "x-journal-key": key, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));
const trade = (id, extra = {}) => ({ id, date: "2026-12-09", time: "14:35", symbol: "XAUUSD", side: "Buy", lot: "0.01", entry: "3637.34", sl: "3630.96", tp: "3645.34", result: "TP Hit", exit: "3645.34", ...extra });
const settings = { pip: 0.1, usd: 10 };
const csvFile = join(dir, "journal/trading-journal.csv");

test("refuses without the right password", async () => {
  assert.equal((await call("GET", { key: "" })).status, 401);
  assert.equal((await call("PUT", { key: "nope", body: { trades: [] } })).status, 401);
  assert.equal(existsSync(csvFile), false);
});
test("fails closed when the server has no password configured", async () => {
  const keep = process.env.JOURNAL_PASSWORD; delete process.env.JOURNAL_PASSWORD;
  assert.equal((await call("GET", { key: "anything" })).status, 500);
  process.env.JOURNAL_PASSWORD = keep;
});
test("empty server: GET says nothing saved yet", async () => {
  const r = await (await call("GET")).json();
  assert.equal(r.exists, false); assert.deepEqual(r.trades, []);
});
let rev;
test("first save creates the CSV file", async () => {
  const res = await call("PUT", { body: { baseRev: "", trades: [trade("a")], settings, settingsChanged: true } });
  const r = await res.json();
  assert.equal(res.status, 200); assert.equal(r.count, 1); rev = r.rev;
  assert.match(readFileSync(csvFile, "utf8"), /80,8,63.8,1.25,a/);
  assert.ok(existsSync(join(dir, "journal/settings.json")));
});
test("GET returns what was saved", async () => {
  const r = await (await call("GET")).json();
  assert.equal(r.exists, true); assert.equal(r.trades.length, 1); assert.equal(r.rev, rev);
});
test("second save appends to the SAME single file and updates it", async () => {
  const res = await call("PUT", { body: { baseRev: rev, trades: [trade("a"), trade("b", { side: "Sell", exit: "3640.34" })], settings } });
  const r = await res.json(); assert.equal(res.status, 200); rev = r.rev;
  const lines = readFileSync(csvFile, "utf8").trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.deepEqual(readdirSync(join(dir, "journal")).filter((f) => f.endsWith(".csv")), ["trading-journal.csv"]);
});
test("stale save is rejected with 409 and returns the latest data (no silent overwrite)", async () => {
  const res = await call("PUT", { body: { baseRev: "old-version", trades: [trade("zzz")], settings } });
  const r = await res.json();
  assert.equal(res.status, 409); assert.equal(r.trades.length, 2); assert.equal(r.rev, rev);
  assert.equal(readFileSync(csvFile, "utf8").includes("zzz"), false);
});
test("first save of the day made a backup of the previous file", () => {
  const backups = readdirSync(join(dir, "journal/backups"));
  assert.ok(backups.some((f) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(f)), backups.join());
});
test("removing a trade makes a before-delete backup", async () => {
  const res = await call("PUT", { body: { baseRev: rev, trades: [trade("a")], settings } });
  rev = (await res.json()).rev;
  assert.ok(readdirSync(join(dir, "journal/backups")).some((f) => f.startsWith("before-delete-")));
});
test("settings are saved only when changed and come back on GET", async () => {
  const res = await call("PUT", { body: { baseRev: rev, trades: [trade("a")], settings: { pip: 0.01, usd: 1 }, settingsChanged: true } });
  assert.equal(res.status, 200);
  assert.deepEqual((await (await call("GET")).json()).settings, { pip: 0.01, usd: 1 });
});
test("CSV download endpoint returns the file", async () => {
  const res = await call("GET", { query: "?format=csv" });
  assert.match(res.headers.get("content-type"), /text\/csv/);
  assert.match(await res.text(), /Entry price/);
});
test("garbage body is rejected", async () => {
  assert.equal((await call("PUT", { body: { trades: "nope" } })).status, 400);
});
