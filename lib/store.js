import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";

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

async function readBlobWithEtag(pathname) {
  // @vercel/blob 2.9: get() returns null when the private blob does not exist.
  // useCache: false reads origin storage so a save is visible immediately.
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) return { text: null, etag: null };
  return { text: await new Response(result.stream).text(), etag: result.blob?.etag || null };
}

async function readBlob(pathname) {
  return (await readBlobWithEtag(pathname)).text;
}

const BLOB_OPTIONS = {
  access: "private",
  addRandomSuffix: false,
  contentType: "application/json",
  cacheControlMaxAge: 60,
};

async function writeBlob(pathname, text) {
  await put(pathname, text, { ...BLOB_OPTIONS, allowOverwrite: true });
}

class WriteConflict extends Error {}

/** Grava só se o blob não mudou desde a leitura (etag) ou, se não existia, só se continuar não existindo. */
async function writeBlobConditional(pathname, text, etag) {
  try {
    if (etag) await put(pathname, text, { ...BLOB_OPTIONS, ifMatch: etag });
    else await put(pathname, text, { ...BLOB_OPTIONS, allowOverwrite: false });
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError) throw new WriteConflict();
    // Sem etag, um erro de "já existe" = outro pedido criou o arquivo primeiro.
    if (!etag && (await readBlob(pathname)) != null) throw new WriteConflict();
    throw error;
  }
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

/**
 * Lê, aplica `updater` e grava. No Blob a gravação é condicional (etag): se
 * outra instância/aba gravou no meio, relê e reaplica, em vez de sobrescrever
 * a alteração alheia (o lock em memória só vale dentro de uma instância).
 */
export async function updateJson(pathname, updater, fallback) {
  assertStorage();
  return withLock(pathname, async () => {
    if (!useBlob()) {
      const current = await readLocal(pathname);
      const next = await updater(current ? JSON.parse(current) : fallback);
      await writeLocal(pathname, JSON.stringify(next));
      return next;
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { text, etag } = await readBlobWithEtag(pathname);
      const next = await updater(text ? JSON.parse(text) : fallback);
      try {
        await writeBlobConditional(pathname, JSON.stringify(next), etag);
        return next;
      } catch (error) {
        if (!(error instanceof WriteConflict)) throw error;
      }
    }
    const error = new Error("write_conflict");
    error.status = 409;
    throw error;
  });
}

/** Cria o arquivo só se ainda não existir. Devolve false se já existia. */
export async function writeJsonIfAbsent(pathname, value) {
  assertStorage();
  const text = JSON.stringify(value);
  return withLock(pathname, async () => {
    if (useBlob()) {
      try {
        await writeBlobConditional(pathname, text, null);
        return true;
      } catch (error) {
        if (error instanceof WriteConflict) return false;
        throw error;
      }
    }
    const filePath = join(DATA_DIR, pathname);
    await mkdir(dirname(filePath), { recursive: true });
    try {
      await writeFile(filePath, text, { encoding: "utf8", flag: "wx" });
      return true;
    } catch (error) {
      if (error && error.code === "EEXIST") return false;
      throw error;
    }
  });
}
