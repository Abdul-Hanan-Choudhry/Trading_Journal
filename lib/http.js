import { createHash, timingSafeEqual } from "node:crypto";

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

// Returns a Response if the request must be refused, otherwise null.
export async function requirePassword(request) {
  const expected = process.env.JOURNAL_PASSWORD;
  if (!expected) {
    return json({ error: "The server has no JOURNAL_PASSWORD set. Add it in Vercel > Settings > Environment Variables, then redeploy." }, 500);
  }
  const a = createHash("sha256").update(request.headers.get("x-journal-key") || "").digest();
  const b = createHash("sha256").update(expected).digest();
  if (timingSafeEqual(a, b)) return null;
  await new Promise((r) => setTimeout(r, 400)); // slows down password guessing
  return json({ error: "Wrong password" }, 401);
}

export const failure = (e) => {
  console.error("journal api error:", e);
  const noStore = /token|store|blob/i.test(String(e?.message));
  return json({ error: noStore ? "Blob storage is not connected to this project (README step 3)." : "Server error: " + (e?.message || e) }, 500);
};
