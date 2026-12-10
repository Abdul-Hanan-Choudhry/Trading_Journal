export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const failure = (e) => {
  console.error("journal api error:", e);
  const noStore = /token|store|blob/i.test(String(e?.message));
  return json({ error: noStore ? "Blob storage is not connected to this project (README step 3)." : "Server error: " + (e?.message || e) }, 500);
};
