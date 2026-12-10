import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setupEnv, signup, caller } from "./helpers.js";

const dir = setupEnv("journal-auth-");
const { default: auth } = await import("../api/auth.js");
const { default: journal } = await import("../api/journal.js");
const { default: accounts } = await import("../api/accounts.js");
const call = caller(auth, "auth");
const post = (body, cookie = "") => call("POST", { body, cookie });

test("sign-up info tells the form it is the first user and needs a code", async () => {
  const r = await (await call("GET", { path: "?info=1" })).json();
  assert.deepEqual(r, { firstUser: true, needsCode: true, signupClosed: false });
});
test("sign-up needs the right invite code, a valid email and an 8+ character password", async () => {
  assert.equal((await signup(auth, { email: "a@example.com", code: "wrong" })).res.status, 403);
  assert.equal((await signup(auth, { email: "not-an-email" })).res.status, 400);
  assert.equal((await signup(auth, { email: "a@example.com", password: "short" })).res.status, 400);
});
let owner, other;
test("first user becomes the owner; the next user gets a private folder", async () => {
  owner = await signup(auth, { email: "Owner@Example.com", name: "Owner" });
  assert.equal(owner.res.status, 200);
  assert.equal(owner.body.user.owner, true);
  assert.equal(owner.body.user.email, "owner@example.com");
  assert.match(owner.res.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  other = await signup(auth, { email: "friend@example.com", name: "Friend" });
  assert.equal(other.body.user.owner, false);
  assert.equal((await signup(auth, { email: "friend@example.com" })).res.status, 400, "duplicate email refused");
});
test("passwords are stored hashed, never in plain text", () => {
  const text = readFileSync(join(dir, "auth/users.json"), "utf8");
  assert.equal(text.includes("password123"), false);
  assert.match(text, /scrypt\$/);
});
test("login works with the right password only", async () => {
  assert.equal((await post({ action: "login", email: "owner@example.com", password: "nope-nope" })).status, 401);
  const res = await post({ action: "login", email: "OWNER@example.com", password: "password123" });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie"), /^gj_session=/);
});
test("GET returns the signed-in user", async () => {
  const r = await (await call("GET", { cookie: owner.cookie })).json();
  assert.equal(r.user.name, "Owner");
  assert.equal((await call("GET")).status, 401);
});
test("users never see each other's trades or accounts", async () => {
  const j = caller(journal, "journal"), a = caller(accounts, "accounts");
  const t = { id: "x1", date: "2026-12-09", side: "Buy", lot: "1", entry: "1", exit: "2" };
  assert.equal((await j("PUT", { cookie: owner.cookie, body: { baseRev: "", trades: [t], settings: {} } })).status, 200);
  const mine = await (await j("GET", { cookie: other.cookie })).json();
  assert.equal(mine.exists, false);
  await a("POST", { cookie: other.cookie, body: { name: "Friend live" } });
  const ownerAccts = await (await a("GET", { cookie: owner.cookie })).json();
  assert.equal(ownerAccts.accounts.length, 1);
  assert.ok(existsSync(join(dir, `users/${other.body.user.id}/accounts.json`)));
});
test("profile name and password can be changed", async () => {
  const r = await (await post({ action: "profile", name: "New Name" }, owner.cookie)).json();
  assert.equal(r.user.name, "New Name");
  assert.equal((await post({ action: "password", current: "wrong-one", password: "newpassword1" }, owner.cookie)).status, 403);
  assert.equal((await post({ action: "password", current: "password123", password: "newpassword1" }, owner.cookie)).status, 200);
  assert.equal((await post({ action: "login", email: "owner@example.com", password: "newpassword1" })).status, 200);
});
test("a token signed with another secret is refused", async () => {
  const keep = process.env.AUTH_SECRET; process.env.AUTH_SECRET = "different";
  assert.equal((await call("GET", { cookie: owner.cookie })).status, 401);
  process.env.AUTH_SECRET = keep;
});
test("logout clears the cookie", async () => {
  const res = await post({ action: "logout" }, owner.cookie);
  assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
});
test("old JOURNAL_PASSWORD works as the invite code and secret when nothing else is set", async () => {
  delete process.env.SIGNUP_CODE; delete process.env.AUTH_SECRET; process.env.JOURNAL_PASSWORD = "old-password";
  assert.equal((await signup(auth, { email: "x@example.com", code: "old-password" })).res.status, 200);
  process.env.OPEN_SIGNUP = "true";
  assert.equal((await signup(auth, { email: "y@example.com", code: "" })).res.status, 200);
});
