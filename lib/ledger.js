import {
  BUILTIN_CATEGORIES,
  DEFAULT_BUDGETS,
  METHODS,
  TYPES,
  emptyLedger,
} from "./catalog.js";
import { readJson, writeJson } from "./store.js";

const MAX_TRANSACTIONS = 5000;
const MAX_CATEGORIES = 80;

function dataPath(userId) {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId || "")) {
    throw new Error("invalid_user");
  }
  return `financas/data/${userId}.json`;
}

function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function cleanCategory(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || "").slice(0, 64);
  const name = String(raw.name || "").trim().slice(0, 28);
  if (!id || !name) return null;
  return {
    id,
    name,
    type: TYPES.includes(raw.type) ? raw.type : "expense",
    color: /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : "#64748b",
    builtin: Boolean(raw.builtin),
  };
}

function cleanTransaction(raw) {
  if (!raw || typeof raw !== "object") return null;
  const description = String(raw.description || "").trim().slice(0, 80);
  const date = String(raw.date || "").slice(0, 10);
  const amount = Number(raw.amount);
  if (!description || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount <= 0) {
    return null;
  }
  return {
    id: raw.id ? String(raw.id).slice(0, 80) : `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    date,
    description,
    categoryId: String(raw.categoryId || "outros").slice(0, 64),
    type: TYPES.includes(raw.type) ? raw.type : "expense",
    amount: round2(Math.abs(amount)),
    method: METHODS.includes(raw.method) ? raw.method : "Pix",
    status: raw.status === "pending" ? "pending" : "paid",
    recurring: Boolean(raw.recurring),
    notes: String(raw.notes || "").slice(0, 240),
  };
}

export function normalizeLedger(input) {
  const base = emptyLedger();
  const source = input && typeof input === "object" ? input : {};
  const categories = Array.isArray(source.categories)
    ? source.categories.map(cleanCategory).filter(Boolean).slice(0, MAX_CATEGORIES)
    : [];
  for (const builtin of BUILTIN_CATEGORIES) {
    if (!categories.some((category) => category.id === builtin.id)) {
      categories.push({ ...builtin });
    }
  }

  const budgets = { ...DEFAULT_BUDGETS };
  if (source.budgets && typeof source.budgets === "object") {
    for (const [key, value] of Object.entries(source.budgets)) {
      const amount = Number(value);
      if (Number.isFinite(amount) && amount >= 0) budgets[String(key).slice(0, 64)] = round2(amount);
    }
  }

  const transactions = Array.isArray(source.transactions)
    ? source.transactions.map(cleanTransaction).filter(Boolean).slice(0, MAX_TRANSACTIONS)
    : [];

  const prefs = source.preferences && typeof source.preferences === "object" ? source.preferences : source;
  const year = Number(prefs.year);
  const month = Number(prefs.month);
  const periodOptions = ["month", "quarter", "year", "custom"];
  let period = periodOptions.includes(prefs.period) ? prefs.period : prefs.annual ? "year" : "month";
  let rangeStart = /^\d{4}-\d{2}-\d{2}$/.test(prefs.rangeStart) ? prefs.rangeStart : "";
  let rangeEnd = /^\d{4}-\d{2}-\d{2}$/.test(prefs.rangeEnd) ? prefs.rangeEnd : "";
  if (period === "custom" && (!rangeStart || !rangeEnd)) period = "month";
  if (rangeStart && rangeEnd && rangeEnd < rangeStart) {
    const swap = rangeStart;
    rangeStart = rangeEnd;
    rangeEnd = swap;
  }
  return {
    version: 1,
    categories,
    budgets,
    transactions,
    preferences: {
      currency: ["BRL", "EUR", "USD"].includes(prefs.currency) ? prefs.currency : "BRL",
      theme: prefs.theme === "dark" ? "dark" : "light",
      year: Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : base.preferences.year,
      month: Number.isInteger(month) && month >= 0 && month <= 11 ? month : base.preferences.month,
      annual: period === "year",
      period,
      rangeStart,
      rangeEnd,
    },
  };
}

export async function readLedger(userId) {
  const payload = await readJson(dataPath(userId));
  if (!payload) return { exists: false, ledger: emptyLedger() };
  return { exists: true, ledger: normalizeLedger(payload) };
}

export async function writeLedger(userId, ledger) {
  const normalized = normalizeLedger(ledger);
  await writeJson(dataPath(userId), normalized);
  return normalized;
}
