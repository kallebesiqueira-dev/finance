import { route } from "../lib/api.js";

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

function originalPath(req) {
  const raw = req.url || "/";
  const pathOnly = raw.split("?")[0];
  const rewritten = pathOnly === "/api/index" || pathOnly === "/api/index.js" || pathOnly === "/api";
  if (!rewritten) return raw;

  try {
    const parsed = new URL(raw, "http://localhost");
    const rawPath = parsed.searchParams.get("__path");
    if (rawPath) {
      const pathname = `/api/${rawPath.replace(/^\/+/, "").replace(/\/+$/, "")}`;
      parsed.searchParams.delete("__path");
      const query = parsed.searchParams.toString();
      return query ? `${pathname}?${query}` : pathname;
    }
  } catch {
    // Keep looking at the forwarded path headers.
  }

  const forwarded = req.headers["x-forwarded-uri"] || req.headers["x-invoke-path"] || req.headers["x-matched-path"];
  if (typeof forwarded === "string" && forwarded.startsWith("/api/") && !forwarded.startsWith("/api/index")) {
    return forwarded;
  }
  return raw;
}

async function requestBody(req) {
  const method = req.method || "GET";
  if (method === "GET" || method === "HEAD") return undefined;
  if (Object.prototype.hasOwnProperty.call(req, "body") && req.body !== undefined) {
    if (Buffer.isBuffer(req.body) || typeof req.body === "string") return req.body;
    return JSON.stringify(req.body);
  }
  return readBody(req);
}

async function toRequest(req) {
  if (req instanceof Request) return req;
  const host = req.headers.host || "localhost";
  const proto = req.headers["x-forwarded-proto"] || "https";
  const url = `${proto}://${host}${originalPath(req)}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) headers.set(key, value.join(", "));
  }
  const method = req.method || "GET";
  const body = await requestBody(req);
  return new Request(url, { method, headers, body });
}

async function sendNode(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.end(Buffer.from(await response.arrayBuffer()));
}

export default async function handler(req, res) {
  if (req instanceof Request) return route(req);
  try {
    const response = await route(await toRequest(req));
    await sendNode(res, response);
  } catch (error) {
    const status = error && error.status === 413 ? 413 : 500;
    res.statusCode = status;
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "private, no-store");
    res.end(JSON.stringify({ error: status === 413 ? "payload_too_large" : "server_error" }));
  }
}

export function GET(request) {
  return route(request);
}

export function POST(request) {
  return route(request);
}

export function PUT(request) {
  return route(request);
}

export function PATCH(request) {
  return route(request);
}

export function DELETE(request) {
  return route(request);
}
