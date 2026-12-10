// Shared test helpers: a temp storage folder and signed-in users.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function setupEnv(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.JOURNAL_LOCAL_DIR = dir;
  process.env.AUTH_SECRET = "test-secret-" + prefix;
  process.env.SIGNUP_CODE = "invite";
  delete process.env.JOURNAL_PASSWORD;
  delete process.env.OPEN_SIGNUP;
  return dir;
}

export async function signup(auth, { email, name = "Trader", password = "password123", code = "invite" }) {
  const res = await auth.fetch(new Request("http://x/api/auth", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "signup", email, name, password, code }),
  }));
  const cookie = (res.headers.get("set-cookie") || "").split(";")[0];
  return { res, cookie, body: await res.json() };
}

export const caller = (handler, base) => (method, { path = "", body, cookie = "", raw, headers = {} } = {}) =>
  handler.fetch(new Request("http://x/api/" + base + path, {
    method,
    headers: { cookie, "content-type": raw ? "application/octet-stream" : "application/json", ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  }));
