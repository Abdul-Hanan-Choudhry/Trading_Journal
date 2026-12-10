// Tiny local server for testing without Vercel:
//   JOURNAL_PASSWORD=test JOURNAL_LOCAL_DIR=./.data npm run local
// Serves ./public and routes /api/journal and /api/accounts to the same handlers Vercel runs. The CSV appears in ./.data/journal/.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import journal from "../api/journal.js";
import accounts from "../api/accounts.js";

const routes = { "/api/journal": journal, "/api/accounts": accounts };

const root = join(fileURLToPath(new URL("..", import.meta.url)), "public");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain" };
const port = Number(process.env.PORT || 3000);
if (!process.env.JOURNAL_LOCAL_DIR) process.env.JOURNAL_LOCAL_DIR = "./.data";

createServer(async (req, res) => {
  try {
    const route = routes[req.url.split("?")[0]];
    if (route) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const request = new Request("http://localhost" + req.url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
      });
      const r = await route.fetch(request);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const path = normalize(req.url.split("?")[0]).replace(/^(\.\.[/\\])+/, "");
    const file = join(root, path === "/" ? "index.html" : path);
    const data = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404); res.end("Not found");
  }
}).listen(port, () => console.log(`Journal running at http://localhost:${port}  (CSV folder: ${process.env.JOURNAL_LOCAL_DIR})`));
