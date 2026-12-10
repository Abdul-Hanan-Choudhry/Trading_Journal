import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "journal-acc-"));
process.env.JOURNAL_LOCAL_DIR = dir;
process.env.JOURNAL_PASSWORD = "pw";
const { default: journal } = await import("../api/journal.js");
const { default: accounts } = await import("../api/accounts.js");

const req = (handler, method, { path = "", body, key = "pw" } = {}) =>
  handler.fetch(new Request("http://x/api/" + path, { method, headers: { "x-journal-key": key, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }));
const trade = (id, extra = {}) => ({ id, date: "2026-12-09", side: "Buy", lot: "0.01", entry: "3600", exit: "3610", result: "TP Hit", ...extra });
const settings = { pip: 0.1, usd: 10 };

test("accounts need the password", async () => {
  assert.equal((await req(accounts, "GET", { path: "accounts", key: "bad" })).status, 401);
});
test("a fresh install has one account called Main account", async () => {
  const r = await (await req(accounts, "GET", { path: "accounts" })).json();
  assert.deepEqual(r.accounts, [{ id: "main", name: "Main account" }]);
});
let propId, liveId;
test("create accounts; duplicate and empty names are refused", async () => {
  let res = await req(accounts, "POST", { path: "accounts", body: { name: "Prop Firm 50k" } });
  let r = await res.json(); assert.equal(res.status, 200); propId = r.created;
  assert.match(propId, /^prop-firm-50k-[a-z0-9]{4}$/);
  r = await (await req(accounts, "POST", { path: "accounts", body: { name: "Live" } })).json(); liveId = r.created;
  assert.equal(r.accounts.length, 3);
  assert.equal((await req(accounts, "POST", { path: "accounts", body: { name: "prop firm 50K" } })).status, 400);
  assert.equal((await req(accounts, "POST", { path: "accounts", body: { name: "   " } })).status, 400);
});
test("each account saves to its OWN csv file and they never mix", async () => {
  const save = (acc, trades) => req(journal, "PUT", { path: `journal?account=${acc}`, body: { baseRev: "", trades, settings } });
  assert.equal((await save("main", [trade("m1")])).status, 200);
  assert.equal((await save(propId, [trade("p1"), trade("p2")])).status, 200);
  assert.equal((await save(liveId, [trade("l1", { entry: "3700", exit: "3690" })])).status, 200);
  assert.ok(existsSync(join(dir, "journal/trading-journal.csv")));
  assert.ok(existsSync(join(dir, `journal/accounts/${propId}/trading-journal.csv`)));
  assert.ok(existsSync(join(dir, `journal/accounts/${liveId}/trading-journal.csv`)));
  const get = async (acc) => (await (await req(journal, "GET", { path: `journal?account=${acc}` })).json()).trades.map((t) => t.id);
  assert.deepEqual(await get("main"), ["m1"]);
  assert.deepEqual((await get(propId)).sort(), ["p1", "p2"]);
  assert.deepEqual(await get(liveId), ["l1"]);
  assert.equal(readFileSync(join(dir, "journal/trading-journal.csv"), "utf8").includes("p1"), false);
});
test("an account with no trades yet is empty, not an error", async () => {
  const r = await (await req(journal, "GET", { path: "journal?account=never-used" })).json();
  assert.equal(r.exists, false);
});
test("unsafe account names are refused (no path tricks)", async () => {
  for (const bad of ["../x", "a/b", "A", "x".repeat(60), "-x"]) {
    assert.equal((await req(journal, "GET", { path: `journal?account=${encodeURIComponent(bad)}` })).status, 400, bad);
  }
});
test("rename keeps the same id and file", async () => {
  const r = await (await req(accounts, "PATCH", { path: "accounts", body: { id: propId, name: "Prop 100k" } })).json();
  assert.equal(r.accounts.find((a) => a.id === propId).name, "Prop 100k");
});
test("remove only hides the account; its CSV stays in storage; last account cannot be removed", async () => {
  const r = await (await req(accounts, "DELETE", { path: `accounts?id=${liveId}` })).json();
  assert.equal(r.accounts.some((a) => a.id === liveId), false);
  assert.ok(existsSync(join(dir, `journal/accounts/${liveId}/trading-journal.csv`)));
  await req(accounts, "DELETE", { path: `accounts?id=${propId}` });
  assert.equal((await req(accounts, "DELETE", { path: "accounts?id=main" })).status, 400);
});
test("backups are kept per account", async () => {
  await req(journal, "PUT", { path: `journal?account=${liveId}`, body: { baseRev: (await (await req(journal, "GET", { path: `journal?account=${liveId}` })).json()).rev, trades: [], settings } });
  assert.ok(existsSync(join(dir, `journal/accounts/${liveId}/backups`)));
});
