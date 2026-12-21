import {
  clearSessionCookie,
  createSessionCookie,
  createUser,
  findUserByEmail,
  publicUser,
  userFromRequest,
  validateRegistration,
  verifyPassword,
} from "./auth.js";
import { sampleLedger } from "./catalog.js";
import { normalizeLedger, readLedger, writeLedger } from "./ledger.js";

const MAX_BODY = 1_000_000;

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store", ...extraHeaders },
  });
}

function forbiddenCrossSite(request) {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return json({ error: "forbidden" }, 403);
  }
  return null;
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) {
    const error = new Error("payload_too_large");
    error.status = 413;
    throw error;
  }
  if (!text) return {};
  return JSON.parse(text);
}

function pathId(pathname, prefix) {
  if (!pathname.startsWith(prefix)) return null;
  const id = decodeURIComponent(pathname.slice(prefix.length));
  return id && !id.includes("/") ? id : null;
}

function normalizePathname(pathname) {
  const trimmed = String(pathname || "").split("?")[0].replace(/\/+$/, "");
  return trimmed || "/";
}

function pathFromHeader(value, origin) {
  if (!value) return "";
  try {
    return normalizePathname(new URL(value, origin).pathname);
  } catch {
    return normalizePathname(value);
  }
}

export function resolvePathname(request) {
  const url = new URL(request.url);
  const rawPath = url.searchParams.get("__path");
  if (rawPath) {
    return normalizePathname(`/api/${rawPath.replace(/^\/+/, "")}`);
  }

  let pathname = normalizePathname(url.pathname);
  if (pathname === "/api/index.js" || pathname === "/api/index" || pathname === "/api") {
    const forwarded =
      request.headers.get("x-forwarded-uri") ||
      request.headers.get("x-invoke-path") ||
      request.headers.get("x-matched-path");
    const recovered = pathFromHeader(forwarded, url.origin);
    if (recovered.startsWith("/api/") && recovered !== "/api/index" && recovered !== "/api/index.js") {
      return recovered;
    }
  }
  return pathname;
}

async function handleAuth(request, pathname, method) {
  if (pathname === "/api/auth/register" && method === "POST") {
    const body = await readJson(request);
    const checked = validateRegistration(body);
    if (checked.error) return json({ error: checked.error }, 400);
    try {
      const user = await createUser(checked);
      return json(publicUser(user), 201, { "set-cookie": createSessionCookie(user.id) });
    } catch (error) {
      if (error && error.code === "email_taken") {
        return json({ error: "Este e-mail já está cadastrado." }, 409);
      }
      throw error;
    }
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    const body = await readJson(request);
    const email = String(body.email || "").trim();
    const password = String(body.password || "");
    if (!email || !password) return json({ error: "Informe e-mail e senha." }, 400);
    const user = await findUserByEmail(email);
    if (!user || !verifyPassword(password, user.salt, user.hash)) {
      return json({ error: "E-mail ou senha incorretos." }, 401);
    }
    return json(publicUser(user), 200, { "set-cookie": createSessionCookie(user.id) });
  }

  if (pathname === "/api/auth/logout" && method === "POST") {
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
  }

  return null;
}

export async function route(request) {
  const blocked = forbiddenCrossSite(request);
  if (blocked) return blocked;

  const pathname = resolvePathname(request);
  const method = request.method;

  try {
    const authResponse = await handleAuth(request, pathname, method);
    if (authResponse) return authResponse;

    if (pathname === "/api/me" && method === "GET") {
      const current = await userFromRequest(request);
      if (!current) return json({ authenticated: false });
      return json({ authenticated: true, ...publicUser(current) });
    }

    const user = await userFromRequest(request);
    if (!user) return json({ error: "unauthorized" }, 401);

    if ((pathname === "/api/ledger" || pathname === "/api/state") && method === "GET") {
      return json(await readLedger(user.id));
    }

    if ((pathname === "/api/ledger" || pathname === "/api/state") && method === "PUT") {
      const body = await readJson(request);
      const ledger = await writeLedger(user.id, body.ledger || body);
      return json({ ok: true, ledger });
    }

    if (pathname === "/api/sample" && method === "POST") {
      const ledger = await writeLedger(user.id, sampleLedger());
      return json({ ok: true, ledger });
    }

    if (pathname === "/api/transactions" && method === "GET") {
      const stored = await readLedger(user.id);
      return json({ transactions: stored.ledger.transactions });
    }

    if (pathname === "/api/transactions" && method === "POST") {
      const body = await readJson(request);
      const stored = await readLedger(user.id);
      const next = normalizeLedger({
        ...stored.ledger,
        transactions: [...stored.ledger.transactions, body],
      });
      if (next.transactions.length === stored.ledger.transactions.length) {
        return json({ error: "invalid_transaction" }, 400);
      }
      await writeLedger(user.id, next);
      return json({ transaction: next.transactions[next.transactions.length - 1] }, 201);
    }

    const transactionId = pathId(pathname, "/api/transactions/");
    if (transactionId && (method === "PATCH" || method === "DELETE")) {
      const stored = await readLedger(user.id);
      const index = stored.ledger.transactions.findIndex((item) => item.id === transactionId);
      if (index < 0) return json({ error: "not_found" }, 404);
      if (method === "DELETE") {
        stored.ledger.transactions.splice(index, 1);
        await writeLedger(user.id, stored.ledger);
        return json({ ok: true });
      }
      const body = await readJson(request);
      stored.ledger.transactions[index] = { ...stored.ledger.transactions[index], ...body, id: transactionId };
      const ledger = await writeLedger(user.id, stored.ledger);
      const transaction = ledger.transactions.find((item) => item.id === transactionId);
      if (!transaction) return json({ error: "invalid_transaction" }, 400);
      return json({ transaction });
    }

    if (pathname === "/api/budgets" && method === "GET") {
      const stored = await readLedger(user.id);
      return json({ budgets: stored.ledger.budgets });
    }

    if (pathname === "/api/budgets" && method === "PUT") {
      const body = await readJson(request);
      const stored = await readLedger(user.id);
      const ledger = await writeLedger(user.id, {
        ...stored.ledger,
        budgets: body.budgets || body,
      });
      return json({ budgets: ledger.budgets });
    }

    if (pathname === "/api/categories" && method === "GET") {
      const stored = await readLedger(user.id);
      return json({ categories: stored.ledger.categories });
    }

    if (pathname === "/api/categories" && method === "POST") {
      const body = await readJson(request);
      const stored = await readLedger(user.id);
      const ledger = await writeLedger(user.id, {
        ...stored.ledger,
        categories: [...stored.ledger.categories, { ...body, builtin: false }],
      });
      return json({ categories: ledger.categories }, 201);
    }

    const categoryId = pathId(pathname, "/api/categories/");
    if (categoryId && method === "DELETE") {
      const stored = await readLedger(user.id);
      const category = stored.ledger.categories.find((item) => item.id === categoryId);
      if (!category) return json({ error: "not_found" }, 404);
      if (category.builtin) return json({ error: "builtin_category" }, 400);
      if (stored.ledger.transactions.some((item) => item.categoryId === categoryId)) {
        return json({ error: "category_in_use" }, 409);
      }
      stored.ledger.categories = stored.ledger.categories.filter((item) => item.id !== categoryId);
      delete stored.ledger.budgets[categoryId];
      await writeLedger(user.id, stored.ledger);
      return json({ ok: true });
    }

    if (pathname === "/api/preferences" && method === "GET") {
      const stored = await readLedger(user.id);
      return json({ preferences: stored.ledger.preferences });
    }

    if (pathname === "/api/preferences" && method === "PUT") {
      const body = await readJson(request);
      const stored = await readLedger(user.id);
      const ledger = await writeLedger(user.id, {
        ...stored.ledger,
        preferences: { ...stored.ledger.preferences, ...(body.preferences || body) },
      });
      return json({ preferences: ledger.preferences });
    }

    return json({ error: "not_found" }, 404);
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "invalid_json" }, 400);
    if (error.status === 413) return json({ error: "payload_too_large" }, 413);
    console.error("api_error", error instanceof Error ? error.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
}
