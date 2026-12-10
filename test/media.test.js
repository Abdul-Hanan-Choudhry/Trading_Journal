import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setupEnv, signup, caller } from "./helpers.js";

const dir = setupEnv("journal-media-");
const { default: auth } = await import("../api/auth.js");
const { default: media } = await import("../api/media.js");
const a = await signup(auth, { email: "a@example.com" });
const b = await signup(auth, { email: "b@example.com" });
const call = caller(media, "media");

// smallest valid PNG header + some bytes
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(64, 7)]);
let file;

test("uploading needs a session", async () => {
  assert.equal((await call("POST", { path: "?account=main", raw: png })).status, 401);
});
test("only real images are accepted", async () => {
  const res = await call("POST", { path: "?account=main", raw: Buffer.from("<script>alert(1)</script>"), cookie: a.cookie });
  assert.equal(res.status, 415);
});
test("upload stores the screenshot next to the account's CSV", async () => {
  const res = await call("POST", { path: "?account=main", raw: png, cookie: a.cookie });
  assert.equal(res.status, 200);
  file = (await res.json()).file;
  assert.match(file, /^[a-z0-9]+\.png$/);
  assert.ok(existsSync(join(dir, "journal/shots", file)));
});
test("the owner can view it; another user cannot", async () => {
  const ok = await call("GET", { path: `?account=main&file=${file}`, cookie: a.cookie });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await ok.arrayBuffer()).length, png.length);
  assert.equal((await call("GET", { path: `?account=main&file=${file}`, cookie: b.cookie })).status, 404);
});
test("bad file names are refused", async () => {
  for (const bad of ["../users.json", "x.svg", "a/b.png"]) {
    assert.equal((await call("GET", { path: `?account=main&file=${encodeURIComponent(bad)}`, cookie: a.cookie })).status, 400, bad);
  }
});
test("delete removes it", async () => {
  assert.equal((await call("DELETE", { path: `?account=main&file=${file}`, cookie: a.cookie })).status, 200);
  assert.deepEqual(readdirSync(join(dir, "journal/shots")), []);
});
