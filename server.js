import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { route } from "./lib/api.js";

const root = fileURLToPath(new URL("./public/", import.meta.url));
const port = Number(process.env.PORT || 8765);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

const PUBLIC_FILES = new Set(["/index.html", "/styles.css", "/app.js", "/favicon.svg"]);

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) {
      const error = new Error("payload_too_large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function toRequest(req) {
  const host = req.headers.host || `127.0.0.1:${port}`;
  const url = `http://${host}${req.url || "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(", "));
  }
  const method = req.method || "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
  return new Request(url, { method, headers, body });
}

async function send(res, response) {
  const headers = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function serveStatic(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") pathname = "/index.html";
  if (!PUBLIC_FILES.has(pathname)) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Não encontrado");
    return;
  }
  const filePath = normalize(join(root, pathname.slice(1)));
  if (!filePath.startsWith(root)) {
    res.writeHead(400);
    res.end("Caminho inválido");
    return;
  }
  const data = await readFile(filePath);
  res.writeHead(200, {
    "content-type": TYPES[extname(filePath)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  res.end(data);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    if (url.pathname.startsWith("/api/")) {
      await send(res, await route(await toRequest(req)));
      return;
    }
    await serveStatic(req, res);
  } catch (error) {
    const status = error && error.status === 413 ? 413 : 500;
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
    });
    res.end(JSON.stringify({ error: status === 413 ? "payload_too_large" : "server_error" }));
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`financas listening on port ${port}`);
});
