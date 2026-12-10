// /api/auth
//   GET                                         -> { user } of the signed-in browser, or 401
//   GET  ?info=1                                -> { needsCode, firstUser }  (what the sign-up form must ask for)
//   POST {action:"signup", name, email, password, code}
//   POST {action:"login", email, password}
//   POST {action:"logout"}
//   POST {action:"profile", name}               -> change display name
//   POST {action:"password", current, password} -> change password
import { randomBytes } from "node:crypto";
import {
  OWNER_ROOT, changeUsers, checkPassword, cleanDisplayName, cleanEmail, hashPassword, loadUsers,
  makeToken, publicUser, requireUser, safeEqual, secret, sessionCookie, signupCode, validEmail,
} from "../lib/auth.js";
import { failure, json } from "../lib/http.js";

const slow = () => new Promise((r) => setTimeout(r, 400)); // slows down password guessing
const signedIn = (request, user) => json({ user: publicUser(user) }, 200, { "set-cookie": sessionCookie(request, makeToken(user)) });
const pwProblem = (pw) => (typeof pw !== "string" || pw.length < 8 ? "Use a password of at least 8 characters" : pw.length > 200 ? "Password is too long" : null);

async function handle(request) {
  if (!secret()) return json({ error: "The server has no AUTH_SECRET set. Add it in Vercel > Settings > Environment Variables, then redeploy." }, 500);
  const url = new URL(request.url);

  if (request.method === "GET") {
    if (url.searchParams.get("info")) {
      const { users } = await loadUsers();
      const code = signupCode();
      return json({ firstUser: users.length === 0, needsCode: code !== null, signupClosed: code === "" });
    }
    const { session, refused } = requireUser(request);
    if (refused) return refused;
    const { users } = await loadUsers();
    const u = users.find((x) => x.id === session.uid);
    if (!u) return json({ error: "Please sign in" }, 401, { "set-cookie": sessionCookie(request, "") });
    return json({ user: publicUser(u) });
  }

  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  if (body.action === "logout") return json({ ok: true }, 200, { "set-cookie": sessionCookie(request, "") });

  if (body.action === "login") {
    const email = cleanEmail(body.email);
    const { users } = await loadUsers();
    const u = users.find((x) => x.email === email);
    if (!u || !(await checkPassword(String(body.password || ""), u.hash))) {
      await slow();
      return json({ error: "Email or password is not correct" }, 401);
    }
    return signedIn(request, u);
  }

  if (body.action === "signup") {
    const email = cleanEmail(body.email), name = cleanDisplayName(body.name);
    if (!name) return json({ error: "Please type your name" }, 400);
    if (!validEmail(email)) return json({ error: "Please type a valid email address" }, 400);
    const bad = pwProblem(body.password);
    if (bad) return json({ error: bad }, 400);
    const code = signupCode();
    if (code === "") return json({ error: "Sign-up is closed on this journal" }, 403);
    if (code !== null && !safeEqual(String(body.code || ""), code)) { await slow(); return json({ error: "That invite code is not correct" }, 403); }
    const hash = await hashPassword(body.password);
    const r = await changeUsers((users) => {
      if (users.length >= 500) return { error: "This journal has reached its user limit" };
      if (users.some((x) => x.email === email)) return { error: "An account with this email already exists. Sign in instead." };
      const id = randomBytes(10).toString("hex");
      // The very first user owns the journal that existed before logins were added.
      const user = { id, email, name, hash, root: users.length === 0 ? OWNER_ROOT : `users/${id}`, created: new Date().toISOString() };
      return { users: [...users, user], user };
    });
    return r.error ? json({ error: r.error }, 400) : signedIn(request, r.user);
  }

  // the rest needs a signed-in user
  const { session, refused } = requireUser(request);
  if (refused) return refused;

  if (body.action === "profile") {
    const name = cleanDisplayName(body.name);
    if (!name) return json({ error: "Please type your name" }, 400);
    let user;
    const r = await changeUsers((users) => {
      if (!users.some((x) => x.id === session.uid)) return { error: "Account not found" };
      const list = users.map((x) => (x.id === session.uid ? (user = { ...x, name }) : x));
      return { users: list };
    });
    return r.error ? json({ error: r.error }, 400) : json({ user: publicUser(user) });
  }

  if (body.action === "password") {
    const bad = pwProblem(body.password);
    if (bad) return json({ error: bad }, 400);
    const { users } = await loadUsers();
    const u = users.find((x) => x.id === session.uid);
    if (!u || !(await checkPassword(String(body.current || ""), u.hash))) { await slow(); return json({ error: "Your current password is not correct" }, 403); }
    const hash = await hashPassword(body.password);
    const r = await changeUsers((list) => ({ users: list.map((x) => (x.id === session.uid ? { ...x, hash } : x)) }));
    return r.error ? json({ error: r.error }, 400) : json({ ok: true });
  }

  return json({ error: "Unknown action" }, 400);
}

export default {
  async fetch(request) {
    try { return await handle(request); } catch (e) { return failure(e); }
  },
};
