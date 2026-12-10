// Tiny local server for testing without Vercel:
//   AUTH_SECRET=some-long-random-text SIGNUP_CODE=test npm run local
// Serves ./public and routes /api/* to the same handlers Vercel runs. Files appear in ./.data/.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import journal from "../api/journal.js";
import accounts from "../api/accounts.js";
import auth from "../api/auth.js";
import media from "../api/media.js";

const routes = { "/api/journal": journal, "/api/accounts": accounts, "/api/auth": auth, "/api/media": media };

const root = join(fileURLToPath(new URL("..", import.meta.url)), "public");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };
const port = Number(process.env.PORT || 3000);
if (!process.env.JOURNAL_LOCAL_DIR) process.env.JOURNAL_LOCAL_DIR = "./.data";
if (!process.env.AUTH_SECRET && !process.env.JOURNAL_PASSWORD) process.env.AUTH_SECRET = "local-testing-only-secret";
if (!process.env.SIGNUP_CODE && !process.env.JOURNAL_PASSWORD && !process.env.OPEN_SIGNUP) process.env.OPEN_SIGNUP = "true";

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
    const pretty = { "/": "index.html", "/login": "login.html" }[path.replace(/\\/g, "/")];
    const file = join(root, pretty || path);
    const data = await readFile(file);
    res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404); res.end("Not found");
  }
}).listen(port, () => console.log(`Journal running at http://localhost:${port}  (data folder: ${process.env.JOURNAL_LOCAL_DIR})`));
