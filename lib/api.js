import { requireIdentity } from "../cursor/identity.js";
import { sampleLedger } from "./catalog.js";
import { normalizeLedger, readLedger, writeLedger } from "./ledger.js";

const MAX_BODY = 1_000_000;

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { "cache-control": "private, no-store" },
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

function publicIdentity(identity) {
  return {
    name: identity.name || "",
    email: identity.email || "",
    kind: identity.kind,
    simulated: Boolean(identity.simulated),
  };
}

function pathId(pathname, prefix) {
  if (!pathname.startsWith(prefix)) return null;
  const id = decodeURIComponent(pathname.slice(prefix.length));
  return id && !id.includes("/") ? id : null;
}

export async function route(request) {
  const blocked = forbiddenCrossSite(request);
  if (blocked) return blocked;

  const identity = await requireIdentity(request);
  if (identity instanceof Response) return identity;

  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  try {
    if (pathname === "/api/me" && method === "GET") {
      return json(publicIdentity(identity));
    }

    if (pathname === "/api/ledger" && method === "GET") {
      const stored = await readLedger(identity);
      return json(stored);
    }

    if (pathname === "/api/ledger" && method === "PUT") {
      const body = await readJson(request);
      const ledger = await writeLedger(identity, body.ledger || body);
      return json({ ok: true, ledger });
    }

    if (pathname === "/api/sample" && method === "POST") {
      const ledger = await writeLedger(identity, sampleLedger());
      return json({ ok: true, ledger });
    }

    if (pathname === "/api/transactions" && method === "GET") {
      const stored = await readLedger(identity);
      return json({ transactions: stored.ledger.transactions });
    }

    if (pathname === "/api/transactions" && method === "POST") {
      const body = await readJson(request);
      const stored = await readLedger(identity);
      const next = normalizeLedger({
        ...stored.ledger,
        transactions: [...stored.ledger.transactions, body],
      });
      if (next.transactions.length === stored.ledger.transactions.length) {
        return json({ error: "invalid_transaction" }, 400);
      }
      await writeLedger(identity, next);
      return json({ transaction: next.transactions[next.transactions.length - 1] }, 201);
    }

    const transactionId = pathId(pathname, "/api/transactions/");
    if (transactionId && (method === "PATCH" || method === "DELETE")) {
      const stored = await readLedger(identity);
      const index = stored.ledger.transactions.findIndex((item) => item.id === transactionId);
      if (index < 0) return json({ error: "not_found" }, 404);
      if (method === "DELETE") {
        stored.ledger.transactions.splice(index, 1);
        await writeLedger(identity, stored.ledger);
        return json({ ok: true });
      }
      const body = await readJson(request);
      stored.ledger.transactions[index] = { ...stored.ledger.transactions[index], ...body, id: transactionId };
      const ledger = await writeLedger(identity, stored.ledger);
      const transaction = ledger.transactions.find((item) => item.id === transactionId);
      if (!transaction) return json({ error: "invalid_transaction" }, 400);
      return json({ transaction });
    }

    if (pathname === "/api/budgets" && method === "GET") {
      const stored = await readLedger(identity);
      return json({ budgets: stored.ledger.budgets });
    }

    if (pathname === "/api/budgets" && method === "PUT") {
      const body = await readJson(request);
      const stored = await readLedger(identity);
      const ledger = await writeLedger(identity, {
        ...stored.ledger,
        budgets: body.budgets || body,
      });
      return json({ budgets: ledger.budgets });
    }

    if (pathname === "/api/categories" && method === "GET") {
      const stored = await readLedger(identity);
      return json({ categories: stored.ledger.categories });
    }

    if (pathname === "/api/categories" && method === "POST") {
      const body = await readJson(request);
      const stored = await readLedger(identity);
      const ledger = await writeLedger(identity, {
        ...stored.ledger,
        categories: [...stored.ledger.categories, { ...body, builtin: false }],
      });
      return json({ categories: ledger.categories }, 201);
    }

    const categoryId = pathId(pathname, "/api/categories/");
    if (categoryId && method === "DELETE") {
      const stored = await readLedger(identity);
      const category = stored.ledger.categories.find((item) => item.id === categoryId);
      if (!category) return json({ error: "not_found" }, 404);
      if (category.builtin) return json({ error: "builtin_category" }, 400);
      if (stored.ledger.transactions.some((item) => item.categoryId === categoryId)) {
        return json({ error: "category_in_use" }, 409);
      }
      stored.ledger.categories = stored.ledger.categories.filter((item) => item.id !== categoryId);
      delete stored.ledger.budgets[categoryId];
      await writeLedger(identity, stored.ledger);
      return json({ ok: true });
    }

    if (pathname === "/api/preferences" && method === "GET") {
      const stored = await readLedger(identity);
      return json({ preferences: stored.ledger.preferences });
    }

    if (pathname === "/api/preferences" && method === "PUT") {
      const body = await readJson(request);
      const stored = await readLedger(identity);
      const ledger = await writeLedger(identity, {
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
