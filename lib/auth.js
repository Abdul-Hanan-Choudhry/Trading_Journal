// User accounts and sessions.
//   - Users are kept in one private file: auth/users.json  (password hashes only, never plain passwords).
//   - A signed-in browser holds an HttpOnly cookie "gj_session" signed with AUTH_SECRET (falls back to JOURNAL_PASSWORD).
//   - Every user has a private storage root. The FIRST user ever created (the owner) uses the original "journal"
//     folder, so a journal saved before logins existed stays exactly where it is.
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { json } from "./http.js";
import { ConflictError, ExistsError, readText, writeText } from "./storage.js";

const scrypt = promisify(scryptCb);
export const USERS_PATH = "auth/users.json";
export const OWNER_ROOT = "journal";
const COOKIE = "gj_session";
const SESSION_DAYS = 30;

const b64u = (buf) => Buffer.from(buf).toString("base64url");

export function secret() {
  return process.env.AUTH_SECRET || process.env.JOURNAL_PASSWORD || "";
}
export function signupCode() {
  if (String(process.env.OPEN_SIGNUP).toLowerCase() === "true") return null;      // anyone may sign up
  return process.env.SIGNUP_CODE || process.env.JOURNAL_PASSWORD || "";            // "" = sign-up closed
}

/* ---------- passwords ---------- */
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${b64u(salt)}$${b64u(key)}`;
}
export async function checkPassword(pw, stored) {
  const [kind, salt, key] = String(stored || "").split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const want = Buffer.from(key, "base64url");
  const got = await scrypt(pw, Buffer.from(salt, "base64url"), want.length);
  return timingSafeEqual(want, got);
}
export const safeEqual = (a, b) => {
  const x = createHmac("sha256", "cmp").update(String(a)).digest();
  const y = createHmac("sha256", "cmp").update(String(b)).digest();
  return timingSafeEqual(x, y);
};

/* ---------- users file ---------- */
export const cleanEmail = (e) => String(e ?? "").trim().toLowerCase().slice(0, 120);
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
export const cleanDisplayName = (n) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, 40);

export async function loadUsers() {
  const f = await readText(USERS_PATH);
  let users = [];
  if (f) { try { users = JSON.parse(f.text).users || []; } catch { users = []; } }
  return { users, etag: f?.etag };
}
// Read, change, write back; retry if someone else saved in between.
export async function changeUsers(fn) {
  for (let i = 0; i < 4; i++) {
    const { users, etag } = await loadUsers();
    const r = await fn(users);
    if (r.error) return r;
    try {
      await writeText(USERS_PATH, JSON.stringify({ users: r.users }), etag ? { ifMatch: etag, contentType: "application/json" } : { overwrite: false, contentType: "application/json" });
      return r;
    } catch (e) {
      if (!(e instanceof ConflictError) && !(e instanceof ExistsError)) throw e;
    }
  }
  throw new Error("Could not save, please try again");
}
export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, owner: u.root === OWNER_ROOT });

/* ---------- sessions ---------- */
function sign(data) {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}
export function makeToken(user) {
  const payload = b64u(JSON.stringify({ uid: user.id, root: user.root, exp: Date.now() + SESSION_DAYS * 864e5 }));
  return `${payload}.${sign(payload)}`;
}
export function readToken(token) {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig || !secret()) return null;
  const want = Buffer.from(sign(payload)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!p.uid || !p.root || !(p.exp > Date.now())) return null;
    return p;
  } catch { return null; }
}
const cookies = (request) =>
  Object.fromEntries((request.headers.get("cookie") || "").split(/;\s*/).filter(Boolean).map((c) => {
    const i = c.indexOf("="); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))];
  }));
const isHttps = (request) => request.url.startsWith("https:") || request.headers.get("x-forwarded-proto") === "https";
export function sessionCookie(request, token) {
  const parts = [`${COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${token ? SESSION_DAYS * 86400 : 0}`];
  if (isHttps(request)) parts.push("Secure");
  return parts.join("; ");
}

// State-changing requests must come from this site (blocks cross-site form posts).
function sameOrigin(request) {
  if (["GET", "HEAD"].includes(request.method)) return true;
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser clients and same-origin fetches in some browsers
  try {
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || new URL(request.url).host;
    return new URL(origin).host === host;
  } catch { return false; }
}

// Returns { session } when signed in, otherwise { refused: Response }.
export function requireUser(request) {
  if (!secret()) {
    return { refused: json({ error: "The server has no AUTH_SECRET set. Add it in Vercel > Settings > Environment Variables, then redeploy." }, 500) };
  }
  if (!sameOrigin(request)) return { refused: json({ error: "Cross-site request refused" }, 403) };
  const session = readToken(cookies(request)[COOKIE]);
  if (!session) return { refused: json({ error: "Please sign in" }, 401) };
  return { session };
}
