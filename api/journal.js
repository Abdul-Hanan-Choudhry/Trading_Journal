// /api/journal?account=<id>      (account defaults to "main")
//   GET                 -> { exists, trades, settings, rev }   (your saved journal)
//   GET ?format=csv     -> the CSV file itself (download)
//   PUT {baseRev, trades, settings, settingsChanged} -> overwrites journal/trading-journal.csv
//
// Every request must come from a signed-in browser (session cookie, see /api/auth). Each user only reaches their own files.
import { backupDir, csvPath, settingsPath, validId, validRoot, MAIN } from "../lib/accounts.js";
import { requireUser } from "../lib/auth.js";
import { failure, json } from "../lib/http.js";
import { DEFAULTS, cleanSettings, cleanTrades, fromCsv, toCsv } from "../lib/journal.js";
import { ConflictError, readText, writeText } from "../lib/storage.js";
const MAX_BODY = 4_000_000; // Vercel rejects bodies above ~4.5 MB

async function readSettings(root, account) {
  try {
    const f = await readText(settingsPath(root, account));
    return f ? cleanSettings(JSON.parse(f.text)) : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

async function snapshot(root, account, existing) {
  return { exists: true, trades: fromCsv(existing.text), settings: await readSettings(root, account), rev: existing.etag };
}

// Safety copies of the file as it was BEFORE a save: the first save of each day, and any save that removes trades.
const backedUp = new Set();
async function backupBefore(root, account, existing, newCount) {
  if (!existing) return;
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const oldCount = fromCsv(existing.text).length;
  const jobs = [];
  if (!backedUp.has(root + account + day)) {
    backedUp.add(root + account + day);
    jobs.push(writeText(`${backupDir(root, account)}/${day}.csv`, existing.text, { overwrite: false, contentType: "text/csv; charset=utf-8" }));
  }
  if (newCount < oldCount) {
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    jobs.push(writeText(`${backupDir(root, account)}/before-delete-${stamp}.csv`, existing.text, { overwrite: false, contentType: "text/csv; charset=utf-8" }));
  }
  await Promise.allSettled(jobs); // a backup problem (e.g. today's file already exists) must never block a save
}

async function handle(request) {
  const { session, refused } = requireUser(request);
  if (refused) return refused;
  const root = session.root;
  if (!validRoot(root)) return json({ error: "Please sign in" }, 401);

  const url = new URL(request.url);
  const account = url.searchParams.get("account") || MAIN;
  if (!validId(account)) return json({ error: "Bad account name" }, 400);

  if (request.method === "GET") {
    const csv = await readText(csvPath(root, account));
    if (url.searchParams.get("format") === "csv") {
      const text = csv ? csv.text : toCsv([], DEFAULTS);
      return new Response(text, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="trading-journal-${account}.csv"`,
          "cache-control": "no-store",
        },
      });
    }
    if (!csv) return json({ exists: false, trades: [], settings: await readSettings(root, account), rev: "" });
    return json(await snapshot(root, account, csv));
  }

  if (request.method === "PUT") {
    if (Number(request.headers.get("content-length") || 0) > MAX_BODY) return json({ error: "Journal is too large to save" }, 413);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

    const trades = cleanTrades(body?.trades);
    if (!trades) return json({ error: "trades must be a list" }, 400);
    const settings = cleanSettings(body?.settings);
    const baseRev = typeof body?.baseRev === "string" ? body.baseRev : "";

    const existing = await readText(csvPath(root, account));
    // The caller must have seen the latest file. Otherwise merge on their side first (409).
    if (existing && existing.etag !== baseRev) return json({ error: "conflict", ...(await snapshot(root, account, existing)) }, 409);

    await backupBefore(root, account, existing, trades.length);

    let out;
    try {
      out = await writeText(csvPath(root, account), toCsv(trades, settings), {
        ifMatch: existing?.etag, // atomic: fails if someone saved between our read and this write
        contentType: "text/csv; charset=utf-8",
      });
    } catch (e) {
      if (e instanceof ConflictError) {
        const fresh = await readText(csvPath(root, account));
        return json({ error: "conflict", ...(fresh ? await snapshot(root, account, fresh) : { exists: false, trades: [], settings, rev: "" }) }, 409);
      }
      throw e;
    }
    if (body?.settingsChanged || !existing) {
      await writeText(settingsPath(root, account), JSON.stringify(settings), { contentType: "application/json" });
    }
    return json({ ok: true, rev: out.etag, count: trades.length });
  }

  return json({ error: "Method not allowed" }, 405);
}

export default {
  async fetch(request) {
    try { return await handle(request); } catch (e) { return failure(e); }
  },
};
