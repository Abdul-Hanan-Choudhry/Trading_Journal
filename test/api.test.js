import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setupEnv, signup, caller } from "./helpers.js";

const dir = setupEnv("journal-");
const { default: auth } = await import("../api/auth.js");
const { default: api } = await import("../api/journal.js");
const owner = await signup(auth, { email: "owner@example.com" });
const call = (method, { body, cookie = owner.cookie, query = "" } = {}) => caller(api, "journal")(method, { path: query, body, cookie });

const trade = (id, extra = {}) => ({ id, date: "2026-12-09", time: "14:35", symbol: "XAUUSD", side: "Buy", lot: "0.01", entry: "3637.34", sl: "3630.96", tp: "3645.34", result: "TP Hit", exit: "3645.34", ...extra });
const settings = { pip: 0.1, usd: 10 };
const csvFile = join(dir, "journal/trading-journal.csv");

test("refuses without a session", async () => {
  assert.equal((await call("GET", { cookie: "" })).status, 401);
  assert.equal((await call("PUT", { cookie: "gj_session=forged.token", body: { trades: [] } })).status, 401);
  assert.equal(existsSync(csvFile), false);
});
test("fails closed when the server has no secret configured", async () => {
  const keep = process.env.AUTH_SECRET; delete process.env.AUTH_SECRET;
  assert.equal((await call("GET")).status, 500);
  process.env.AUTH_SECRET = keep;
});
test("refuses cross-site writes", async () => {
  const res = await api.fetch(new Request("http://x/api/journal", { method: "PUT", headers: { cookie: owner.cookie, origin: "https://evil.example", host: "x", "content-type": "application/json" }, body: JSON.stringify({ trades: [] }) }));
  assert.equal(res.status, 403);
});
test("empty server: GET says nothing saved yet", async () => {
  const r = await (await call("GET")).json();
  assert.equal(r.exists, false); assert.deepEqual(r.trades, []);
});
let rev;
test("first save creates the CSV file (the owner keeps the original journal/ folder)", async () => {
  const res = await call("PUT", { body: { baseRev: "", trades: [trade("a", { shot: "abcdef1234.webp" })], settings, settingsChanged: true } });
  const r = await res.json();
  assert.equal(res.status, 200); assert.equal(r.count, 1); rev = r.rev;
  assert.match(readFileSync(csvFile, "utf8"), /abcdef1234\.webp,80,8,63.8,1.25,a/);
  assert.ok(existsSync(join(dir, "journal/settings.json")));
});
test("GET returns what was saved, including the screenshot name", async () => {
  const r = await (await call("GET")).json();
  assert.equal(r.exists, true); assert.equal(r.trades.length, 1); assert.equal(r.rev, rev);
  assert.equal(r.trades[0].shot, "abcdef1234.webp");
});
test("second save updates the SAME single file", async () => {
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
