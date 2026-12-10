// Storage layer. On Vercel this is a PRIVATE Vercel Blob store (the filesystem there is read-only).
// For testing on your own computer without Vercel, set JOURNAL_LOCAL_DIR=./.data and files go to that folder instead.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";

export class ConflictError extends Error {}   // file changed since the version the caller knew
export class ExistsError extends Error {}     // file already exists and overwrite was not allowed

const etagOf = (text) => createHash("sha1").update(text).digest("hex");

/* ---------- local folder (testing only) ---------- */
function localPath(path) {
  const root = process.env.JOURNAL_LOCAL_DIR;
  const full = normalize(join(root, path));
  if (!full.startsWith(normalize(root))) throw new Error("Bad path");
  return full;
}
const local = {
  async read(path) {
    try {
      const text = await readFile(localPath(path), "utf8");
      return { text, etag: etagOf(text) };
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  },
  async write(path, text, { ifMatch, overwrite = true } = {}) {
    const cur = await local.read(path);
    if (cur && ifMatch && cur.etag !== ifMatch) throw new ConflictError("etag mismatch");
    if (cur && !overwrite && !ifMatch) throw new ExistsError("exists");
    await mkdir(dirname(localPath(path)), { recursive: true });
    await writeFile(localPath(path), text, "utf8");
    return { etag: etagOf(text) };
  },
};

/* ---------- Vercel Blob (production) ---------- */
const blob = {
  async read(path) {
    const { get } = await import("@vercel/blob");
    // useCache:false = always read the latest write (the default cache can serve the previous version for ~60s)
    const r = await get(path, { access: "private", useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return { text: await new Response(r.stream).text(), etag: r.blob.etag };
  },
  async write(path, text, { ifMatch, overwrite = true, contentType } = {}) {
    const { put, BlobPreconditionFailedError } = await import("@vercel/blob");
    try {
      const b = await put(path, text, {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: ifMatch ? true : overwrite,
        contentType,
        cacheControlMaxAge: 60,
        ...(ifMatch ? { ifMatch } : {}),
      });
      return { etag: b.etag };
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError) throw new ConflictError("etag mismatch");
      if (/already exists/i.test(String(e?.message))) throw new ExistsError("exists");
      throw e;
    }
  },
};

const backend = () => (process.env.JOURNAL_LOCAL_DIR ? local : blob);
export const readText = (path) => backend().read(path);
export const writeText = (path, text, opts) => backend().write(path, text, opts);
