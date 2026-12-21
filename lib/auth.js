import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readJson, updateJson } from "./store.js";

const USERS_PATH = "financas/users.json";
const COOKIE = "financas_session";
const SESSION_DAYS = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sessionSecret() {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) return explicit;
  const blobToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  if (blobToken) return createHmac("sha256", "financas-session").update(blobToken).digest("hex");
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

export function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyPassword(password, salt, expectedHash) {
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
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

async function loadUsers() {
  const data = await readJson(USERS_PATH);
  return Array.isArray(data?.users) ? data.users : [];
}

export async function findUserByEmail(email) {
  const users = await loadUsers();
  return users.find((user) => user.email === normalizeEmail(email)) || null;
}

export async function findUserById(id) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id || "")) return null;
  const users = await loadUsers();
  return users.find((user) => user.id === id) || null;
}

export async function createUser({ name, email, password }) {
  const credentials = hashPassword(password);
  const user = {
    id: `usr_${randomBytes(12).toString("hex")}`,
    name,
    email,
    salt: credentials.salt,
    hash: credentials.hash,
    createdAt: new Date().toISOString(),
  };

  let created = null;
  await updateJson(
    USERS_PATH,
    (current) => {
      const users = Array.isArray(current?.users) ? current.users : [];
      if (users.some((item) => item.email === email)) {
        const error = new Error("email_taken");
        error.code = "email_taken";
        throw error;
      }
      created = user;
      return { users: [...users, user] };
    },
    { users: [] },
  );
  return created;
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
