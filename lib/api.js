import {
  clearSessionCookie,
  createSessionCookie,
  createUser,
  findUserByEmail,
  loginRateLimited,
  publicUser,
  userFromRequest,
  validateRegistration,
  verifyPassword,
} from "./auth.js";
import { sampleLedger } from "./catalog.js";
import { normalizeLedger, readLedger, updateLedger, writeLedger } from "./ledger.js";

const MAX_BODY = 1_000_000;

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store", ...extraHeaders },
  });
}

/** Erro com status HTTP, para abortar um updateLedger sem gravar nada. */
function httpError(status, code) {
  const error = new Error(code);
  error.status = status;
  error.code = code;
  return error;
}

function clientIp(request) {
  return (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",").pop()?.trim() ||
    "unknown"
  );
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
    if (loginRateLimited([`ip:${clientIp(request)}`, `email:${email.toLowerCase()}`])) {
      return json({ error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." }, 429);
    }
    const user = await findUserByEmail(email);
    if (!user || !(await verifyPassword(password, user.salt, user.hash))) {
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
      let created = null;
      await updateLedger(user.id, (ledger) => {
        const next = normalizeLedger({ ...ledger, transactions: [...ledger.transactions, body] });
        if (next.transactions.length === ledger.transactions.length) {
          throw httpError(400, "invalid_transaction");
        }
        created = next.transactions[next.transactions.length - 1];
        return next;
      });
      return json({ transaction: created }, 201);
    }

    const transactionId = pathId(pathname, "/api/transactions/");
    if (transactionId && (method === "PATCH" || method === "DELETE")) {
      const body = method === "PATCH" ? await readJson(request) : null;
      const ledger = await updateLedger(user.id, (current) => {
        const index = current.transactions.findIndex((item) => item.id === transactionId);
        if (index < 0) throw httpError(404, "not_found");
        if (method === "DELETE") {
          current.transactions.splice(index, 1);
        } else {
          current.transactions[index] = { ...current.transactions[index], ...body, id: transactionId };
        }
        return current;
      });
      if (method === "DELETE") return json({ ok: true });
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
      const ledger = await updateLedger(user.id, (current) => ({ ...current, budgets: body.budgets || body }));
      return json({ budgets: ledger.budgets });
    }

    if (pathname === "/api/categories" && method === "GET") {
      const stored = await readLedger(user.id);
      return json({ categories: stored.ledger.categories });
    }

    if (pathname === "/api/categories" && method === "POST") {
      const body = await readJson(request);
      const ledger = await updateLedger(user.id, (current) => ({
        ...current,
        categories: [...current.categories, { ...body, builtin: false }],
      }));
      return json({ categories: ledger.categories }, 201);
    }

    const categoryId = pathId(pathname, "/api/categories/");
    if (categoryId && method === "DELETE") {
      await updateLedger(user.id, (current) => {
        const category = current.categories.find((item) => item.id === categoryId);
        if (!category) throw httpError(404, "not_found");
        if (category.builtin) throw httpError(400, "builtin_category");
        if (current.transactions.some((item) => item.categoryId === categoryId)) {
          throw httpError(409, "category_in_use");
        }
        current.categories = current.categories.filter((item) => item.id !== categoryId);
        delete current.budgets[categoryId];
        return current;
      });
      return json({ ok: true });
    }

    if (pathname === "/api/preferences" && method === "GET") {
      const stored = await readLedger(user.id);
      return json({ preferences: stored.ledger.preferences });
    }

    if (pathname === "/api/preferences" && method === "PUT") {
      const body = await readJson(request);
      const ledger = await updateLedger(user.id, (current) => ({
        ...current,
        preferences: { ...current.preferences, ...(body.preferences || body) },
      }));
      return json({ preferences: ledger.preferences });
    }

    return json({ error: "not_found" }, 404);
  } catch (error) {
    if (error instanceof SyntaxError) return json({ error: "invalid_json" }, 400);
    if (error.status === 413) return json({ error: "payload_too_large" }, 413);
    if (error.code && error.status >= 400 && error.status < 500) return json({ error: error.code }, error.status);
    if (error.message === "write_conflict") return json({ error: "write_conflict" }, 409);
    console.error("api_error", error instanceof Error ? error.message : "unknown");
    return json({ error: "server_error" }, 500);
  }
}
