import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { get, put } from "@vercel/blob";

const DATA_DIR = join(process.cwd(), ".data");
const locks = new Map();

function useBlob() {
  if (process.env.BLOB_READ_WRITE_TOKEN?.trim()) return true;
  // On Vercel the private store can authenticate with OIDC + BLOB_STORE_ID
  // even when the long-lived read-write token is not injected.
  return Boolean(process.env.VERCEL && process.env.BLOB_STORE_ID?.trim());
}

function assertStorage() {
  if (process.env.VERCEL && !useBlob()) {
    const error = new Error("blob_not_configured");
    error.status = 500;
    throw error;
  }
}

function withLock(key, task) {
  const previous = locks.get(key) || Promise.resolve();
  const next = previous.then(task, task);
  locks.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

async function readLocal(pathname) {
  try {
    return await readFile(join(DATA_DIR, pathname), "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeLocal(pathname, text) {
  const filePath = join(DATA_DIR, pathname);
  await mkdir(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  await writeFile(tempPath, text, "utf8");
  await rename(tempPath, filePath);
}

async function readBlob(pathname) {
  // @vercel/blob 2.9: get() returns null when the private blob does not exist.
  // useCache: false reads origin storage so a save is visible immediately.
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) return null;
  return new Response(result.stream).text();
}

async function writeBlob(pathname, text) {
  await put(pathname, text, {
    access: "private",
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
}

export async function readJson(pathname) {
  assertStorage();
  const text = useBlob() ? await readBlob(pathname) : await readLocal(pathname);
  if (text == null || text === "") return null;
  return JSON.parse(text);
}

export async function writeJson(pathname, value) {
  assertStorage();
  const text = JSON.stringify(value);
  return withLock(pathname, async () => {
    if (useBlob()) await writeBlob(pathname, text);
    else await writeLocal(pathname, text);
  });
}

export async function updateJson(pathname, updater, fallback) {
  assertStorage();
  return withLock(pathname, async () => {
    const current = (useBlob() ? await readBlob(pathname) : await readLocal(pathname)) || null;
    const parsed = current ? JSON.parse(current) : fallback;
    const next = await updater(parsed);
    const text = JSON.stringify(next);
    if (useBlob()) await writeBlob(pathname, text);
    else await writeLocal(pathname, text);
    return next;
  });
}
