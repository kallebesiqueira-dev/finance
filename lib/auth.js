import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { readJson, writeJsonIfAbsent } from "./store.js";

const scryptAsync = promisify(scrypt);

// Legado: todos os usuários num único arquivo. Continua sendo lido para quem
// se cadastrou antes; cadastros novos vão para um arquivo por usuário, então
// dois cadastros simultâneos (em instâncias diferentes) não se sobrescrevem.
const USERS_PATH = "financas/users.json";
const USER_BY_ID = (id) => `financas/users/by-id/${id}.json`;
const USER_BY_EMAIL = (email) =>
  `financas/users/by-email/${createHash("sha256").update(email).digest("hex")}.json`;
const COOKIE = "financas_session";
const SESSION_DAYS = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sessionSecret() {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (blobToken) return createHmac("sha256", "financas-session").update(blobToken).digest("hex");
  // A chave fixa abaixo é pública (está no repositório). Em produção, sem
  // SESSION_SECRET nem token do Blob, qualquer um forjaria sessões: recusa.
  if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    const error = new Error("session_secret_missing");
    error.status = 500;
    throw error;
  }
  return "financas-local-dev-session-key";
}

function b64url(value) {
  return Buffer.from(value).toString("base64url");
}

function sign(payload) {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

function safeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// scrypt assíncrono: a versão síncrona travava o servidor inteiro a cada login.
export async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = (await scryptAsync(password, salt, 64)).toString("hex");
  return { salt, hash };
}

export async function verifyPassword(password, salt, expectedHash) {
  const actual = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

// Limite simples de tentativas de login por e-mail e por IP (em memória, por
// instância): 10 tentativas a cada 15 minutos.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX = 10;
const loginAttempts = new Map();

export function loginRateLimited(keys) {
  const now = Date.now();
  if (loginAttempts.size > 5000) {
    for (const [key, entry] of loginAttempts) if (entry.reset < now) loginAttempts.delete(key);
  }
  let limited = false;
  for (const key of keys) {
    const entry = loginAttempts.get(key);
    if (!entry || entry.reset < now) {
      loginAttempts.set(key, { count: 1, reset: now + LOGIN_WINDOW_MS });
    } else {
      entry.count += 1;
      if (entry.count > LOGIN_MAX) limited = true;
    }
  }
  return limited;
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function validateRegistration({ name, email, password }) {
  const cleanName = String(name || "").trim();
  const cleanEmail = normalizeEmail(email);
  const cleanPassword = String(password || "");
  if (cleanName.length < 2) return { error: "Informe seu nome, com pelo menos 2 caracteres." };
  if (cleanName.length > 60) return { error: "O nome pode ter no máximo 60 caracteres." };
  if (!EMAIL_RE.test(cleanEmail)) return { error: "Informe um e-mail válido." };
  if (cleanPassword.length < 8) return { error: "A senha precisa ter pelo menos 8 caracteres." };
  if (cleanPassword.length > 128) return { error: "A senha pode ter no máximo 128 caracteres." };
  return { name: cleanName, email: cleanEmail, password: cleanPassword };
}

async function loadLegacyUsers() {
  const data = await readJson(USERS_PATH);
  return Array.isArray(data?.users) ? data.users : [];
}

export async function findUserByEmail(email) {
  const clean = normalizeEmail(email);
  const own = await readJson(USER_BY_EMAIL(clean));
  if (own?.id) return own;
  const users = await loadLegacyUsers();
  return users.find((user) => user.email === clean) || null;
}

export async function findUserById(id) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id || "")) return null;
  const own = await readJson(USER_BY_ID(id));
  if (own?.id) return own;
  const users = await loadLegacyUsers();
  return users.find((user) => user.id === id) || null;
}

function emailTaken() {
  const error = new Error("email_taken");
  error.code = "email_taken";
  return error;
}

export async function createUser({ name, email, password }) {
  if (await findUserByEmail(email)) throw emailTaken();
  const credentials = await hashPassword(password);
  const user = {
    id: `usr_${randomBytes(12).toString("hex")}`,
    name,
    email,
    salt: credentials.salt,
    hash: credentials.hash,
    createdAt: new Date().toISOString(),
  };
  // O arquivo do e-mail é a "trava" do cadastro: só é criado se ainda não
  // existir, então o mesmo e-mail não vira duas contas.
  const claimed = await writeJsonIfAbsent(USER_BY_EMAIL(email), user);
  if (!claimed) throw emailTaken();
  await writeJsonIfAbsent(USER_BY_ID(user.id), user);
  return user;
}

export function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function cookieSecure() {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

export function createSessionCookie(userId) {
  const payload = b64url(JSON.stringify({ uid: userId, exp: Date.now() + SESSION_DAYS * 86400000 }));
  const token = `${payload}.${sign(payload)}`;
  const parts = [
    `${COOKIE}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${SESSION_DAYS * 86400}`,
  ];
  if (cookieSecure()) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie() {
  const parts = [`${COOKIE}=`, "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (cookieSecure()) parts.push("Secure");
  return parts.join("; ");
}

function readCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

export async function userFromRequest(request) {
  const token = readCookie(request, COOKIE);
  const [payload, signature] = token.split(".");
  if (!payload || !signature || !safeEqual(signature, sign(payload))) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data?.uid || !data.exp || Date.now() > data.exp) return null;
  return findUserById(data.uid);
}
