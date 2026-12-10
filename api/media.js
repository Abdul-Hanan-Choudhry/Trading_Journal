// /api/media?account=<id>
//   POST   (body = image bytes: webp, jpeg or png, max 4 MB) -> { file }   saves a trade screenshot
//   GET    &file=<file>                                       -> the image (private, only for its owner)
//   DELETE &file=<file>                                       -> removes it
// Screenshots live next to the account's CSV:  <account folder>/shots/<file>
import { randomBytes } from "node:crypto";
import { MAIN, shotPath, validId, validRoot, validShot } from "../lib/accounts.js";
import { requireUser } from "../lib/auth.js";
import { failure, json } from "../lib/http.js";
import { readBytes, removeFile, writeBytes } from "../lib/storage.js";

const MAX = 4_000_000;
const TYPES = { webp: "image/webp", jpg: "image/jpeg", png: "image/png" };

// Trust the bytes, not the header: only real images are accepted.
function sniff(b) {
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 8 && b.toString("hex", 0, 8) === "89504e470d0a1a0a") return "png";
  return null;
}

async function handle(request) {
  const { session, refused } = requireUser(request);
  if (refused) return refused;
  if (!validRoot(session.root)) return json({ error: "Please sign in" }, 401);
  const url = new URL(request.url);
  const account = url.searchParams.get("account") || MAIN;
  if (!validId(account)) return json({ error: "Bad account name" }, 400);

  if (request.method === "POST") {
    if (Number(request.headers.get("content-length") || 0) > MAX) return json({ error: "Image is too large (max 4 MB)" }, 413);
    const bytes = Buffer.from(await request.arrayBuffer());
    if (!bytes.length || bytes.length > MAX) return json({ error: "Image is too large (max 4 MB)" }, 413);
    const ext = sniff(bytes);
    if (!ext) return json({ error: "Only PNG, JPG or WebP images can be attached" }, 415);
    const file = `${Date.now().toString(36)}${randomBytes(6).toString("hex")}.${ext}`;
    await writeBytes(shotPath(session.root, account, file), bytes, TYPES[ext]);
    return json({ file });
  }

  const file = url.searchParams.get("file");
  if (!validShot(file)) return json({ error: "Bad file name" }, 400);
  const path = shotPath(session.root, account, file);

  if (request.method === "GET") {
    const f = await readBytes(path);
    if (!f) return json({ error: "Not found" }, 404);
    return new Response(f.body, {
      headers: {
        "content-type": TYPES[file.split(".").pop()],
        "cache-control": "private, max-age=31536000, immutable", // file names are never reused
        "content-security-policy": "default-src 'none'",
      },
    });
  }

  if (request.method === "DELETE") {
    await removeFile(path);
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
}

export default {
  async fetch(request) {
    try { return await handle(request); } catch (e) { return failure(e); }
  },
};
