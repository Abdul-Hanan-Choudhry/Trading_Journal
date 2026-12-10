// /api/accounts
//   GET                       -> { accounts: [{id, name}] }
//   POST   {name}             -> creates an account            -> { accounts, created }
//   PATCH  {id, name}         -> renames an account            -> { accounts }
//   DELETE ?id=<id>           -> removes it from the list (its CSV file stays in storage, nothing is erased)
import { DEFAULT_ACCOUNTS, accountsPath, cleanName, makeId, parseAccounts, validId, validRoot } from "../lib/accounts.js";
import { requireUser } from "../lib/auth.js";
import { failure, json } from "../lib/http.js";
import { ConflictError, readText, writeText } from "../lib/storage.js";

async function load(root) {
  const f = await readText(accountsPath(root));
  return { list: f ? parseAccounts(f.text) : [...DEFAULT_ACCOUNTS], etag: f?.etag };
}

// Read, change, write back. If someone else saved in between, read again and retry.
async function change(root, fn) {
  for (let i = 0; i < 4; i++) {
    const { list, etag } = await load(root);
    const r = fn(list);
    if (r.error) return r;
    try {
      await writeText(accountsPath(root), JSON.stringify({ accounts: r.list }), { ifMatch: etag, contentType: "application/json" });
      return r;
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
    }
  }
  throw new Error("Could not save the account list, please try again");
}

const sameName = (list, name, exceptId) => list.some((a) => a.id !== exceptId && a.name.toLowerCase() === name.toLowerCase());

async function handle(request) {
  const { session, refused } = requireUser(request);
  if (refused) return refused;
  const root = session.root;
  if (!validRoot(root)) return json({ error: "Please sign in" }, 401);

  if (request.method === "GET") return json({ accounts: (await load(root)).list });

  let body = {};
  if (request.method === "POST" || request.method === "PATCH") {
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  }

  if (request.method === "POST") {
    const name = cleanName(body.name);
    if (!name) return json({ error: "Please type a name for the account" }, 400);
    let created;
    const r = await change(root, (list) => {
      if (list.length >= 50) return { error: "Too many accounts (limit 50)" };
      if (sameName(list, name)) return { error: "You already have an account with that name" };
      created = makeId(name, list.map((a) => a.id));
      return { list: [...list, { id: created, name }] };
    });
    return r.error ? json({ error: r.error }, 400) : json({ accounts: r.list, created });
  }

  if (request.method === "PATCH") {
    const name = cleanName(body.name);
    if (!validId(body.id)) return json({ error: "Unknown account" }, 400);
    if (!name) return json({ error: "Please type a name for the account" }, 400);
    const r = await change(root, (list) => {
      if (!list.some((a) => a.id === body.id)) return { error: "Unknown account" };
      if (sameName(list, name, body.id)) return { error: "You already have an account with that name" };
      return { list: list.map((a) => (a.id === body.id ? { ...a, name } : a)) };
    });
    return r.error ? json({ error: r.error }, 400) : json({ accounts: r.list });
  }

  if (request.method === "DELETE") {
    const id = new URL(request.url).searchParams.get("id");
    const r = await change(root, (list) => {
      if (!list.some((a) => a.id === id)) return { error: "Unknown account" };
      if (list.length === 1) return { error: "You need at least one account" };
      return { list: list.filter((a) => a.id !== id) };
    });
    return r.error ? json({ error: r.error }, 400) : json({ accounts: r.list });
  }

  return json({ error: "Method not allowed" }, 405);
}

export default {
  async fetch(request) {
    try { return await handle(request); } catch (e) { return failure(e); }
  },
};
