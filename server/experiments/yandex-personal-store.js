import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { DiskNotesError, NOTE_MAX_BYTES } from "../modules/runtime/yandex-disk.js";

export const PERSONAL_STORE_FOLDER = "app:/rollapp-personal-v1";
const FORMAT = "rollapp-personal-commit";
const VERSION = 1;
const COMMIT_PREFIX = "commit-";
const COMMIT_SUFFIX = ".json";
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const MAX_COMMITS = 200;
const MAX_PARENTS = 16;
const MAX_MARKDOWN_BYTES = NOTE_MAX_BYTES - 16_384;

const profileSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(160),
  bio: z.string().max(300),
  avatarUrl: z.string().max(2_048),
}).strict();

export const personalDocumentSchema = z.object({
  profile: profileSchema,
  notes: z.object({
    markdown: z.string().refine((value) => value.isWellFormed() && Buffer.byteLength(value) <= MAX_MARKDOWN_BYTES),
  }).strict(),
}).strict();

const commitSchema = z.object({
  format: z.literal(FORMAT),
  version: z.literal(VERSION),
  ownerId: z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/),
  createdAt: z.string().datetime({ offset: true }),
  nonce: z.string().uuid(),
  parents: z.array(z.string().regex(HASH_PATTERN)).max(MAX_PARENTS),
  document: personalDocumentSchema,
  hash: z.string().regex(HASH_PATTERN),
}).strict();

export class PersonalStoreError extends Error {
  constructor(code, message, status = 409, details) {
    super(message);
    this.name = "PersonalStoreError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const storeDamaged = () => new PersonalStoreError(
  "PERSONAL_STORE_DAMAGED",
  "Данные personal-mode на Яндекс Диске повреждены или изменены вручную.",
  409,
);

const tooManyCommits = () => new PersonalStoreError(
  "PERSONAL_STORE_COMPACTION_REQUIRED",
  "Экспериментальное хранилище достигло лимита версий. Нужна компактизация.",
  507,
);

function coreOf(commit) {
  return {
    format: FORMAT,
    version: VERSION,
    ownerId: commit.ownerId,
    createdAt: commit.createdAt,
    nonce: commit.nonce,
    parents: [...commit.parents].sort(),
    document: personalDocumentSchema.parse(commit.document),
  };
}

function hashCore(core) {
  return createHash("sha256").update(JSON.stringify(core)).digest("hex");
}

export function createPersonalCommit({ ownerId, parents, document, now = new Date(), nonce = randomUUID() }) {
  const core = coreOf({ ownerId, parents, document, createdAt: now.toISOString(), nonce });
  return commitSchema.parse({ ...core, hash: hashCore(core) });
}

function commitPath(hash) {
  return `${PERSONAL_STORE_FOLDER}/${COMMIT_PREFIX}${hash}${COMMIT_SUFFIX}`;
}

function hashFromItem(item) {
  if (item.type !== "file" || !item.name.startsWith(COMMIT_PREFIX) || !item.name.endsWith(COMMIT_SUFFIX)) return null;
  const hash = item.name.slice(COMMIT_PREFIX.length, -COMMIT_SUFFIX.length);
  return HASH_PATTERN.test(hash) ? hash : null;
}

function parseCommit(text, expectedHash, ownerId) {
  let parsed;
  try { parsed = commitSchema.parse(JSON.parse(text)); }
  catch { throw storeDamaged(); }
  const core = coreOf(parsed);
  if (parsed.ownerId !== ownerId || parsed.hash !== expectedHash || hashCore(core) !== expectedHash) throw storeDamaged();
  return parsed;
}

function sameHashes(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function conflictState(commits, heads) {
  const sortedHeads = [...heads].sort();
  return {
    conflict: true,
    heads: sortedHeads,
    versions: sortedHeads.map((hash) => ({ head: hash, document: commits.get(hash).document })),
  };
}

export function reducePersonalCommits(commits, ownerId) {
  const byHash = new Map();
  for (const commit of commits) {
    const validated = commitSchema.parse(commit);
    const core = coreOf(validated);
    if (validated.ownerId !== ownerId || hashCore(core) !== validated.hash || byHash.has(validated.hash)) throw storeDamaged();
    byHash.set(validated.hash, validated);
  }
  if (!byHash.size) return { empty: true, conflict: false, head: null, heads: [], document: null };
  const parents = new Set();
  for (const commit of byHash.values()) {
    for (const parent of commit.parents) {
      if (!byHash.has(parent) || parent === commit.hash) throw storeDamaged();
      parents.add(parent);
    }
  }
  const heads = [...byHash.keys()].filter((hash) => !parents.has(hash)).sort();
  if (!heads.length) throw storeDamaged();
  if (heads.length > 1) return conflictState(byHash, heads);
  const head = heads[0];
  return { empty: false, conflict: false, head, heads, document: byHash.get(head).document };
}

export function createYandexPersonalStore({ disk, token, ownerId, now = () => new Date(), uuid = randomUUID }) {
  if (!disk || !token || !ownerId) throw new TypeError("disk, token and ownerId are required");

  async function listCommitHashes() {
    const hashes = [];
    let offset = 0;
    for (;;) {
      const page = await disk.list(token, PERSONAL_STORE_FOLDER, { limit: 100, offset });
      for (const item of page.items) {
        const hash = hashFromItem(item);
        if (hash) hashes.push(hash);
      }
      if (page.total > MAX_COMMITS || hashes.length > MAX_COMMITS) throw tooManyCommits();
      offset += page.items.length;
      if (!page.items.length || offset >= page.total) break;
    }
    return [...new Set(hashes)].sort();
  }

  async function load() {
    await disk.ensureFolder(token, PERSONAL_STORE_FOLDER);
    const hashes = await listCommitHashes();
    const commits = await Promise.all(hashes.map(async (hash) => (
      parseCommit(await disk.read(token, commitPath(hash), { maxBytes: NOTE_MAX_BYTES }), hash, ownerId)
    )));
    return reducePersonalCommits(commits, ownerId);
  }

  async function write(parents, document) {
    const commit = createPersonalCommit({ ownerId, parents, document, now: now(), nonce: uuid() });
    const text = JSON.stringify(commit);
    if (Buffer.byteLength(text) > NOTE_MAX_BYTES) {
      throw new PersonalStoreError("PERSONAL_STORE_TOO_LARGE", "Документ слишком большой для эксперимента.", 413);
    }
    await disk.write(token, commitPath(commit.hash), text, {
      contentType: "application/json; charset=utf-8",
      maxBytes: NOTE_MAX_BYTES,
    });
    const current = await load();
    if (current.conflict) {
      throw new PersonalStoreError(
        "PERSONAL_STORE_CONFLICT",
        "На другом устройстве появилась параллельная версия.",
        409,
        current,
      );
    }
    if (current.head !== commit.hash) throw storeDamaged();
    return current;
  }

  return {
    load,
    async save({ expectedHead = null, document }) {
      const current = await load();
      if (current.conflict) {
        throw new PersonalStoreError("PERSONAL_STORE_CONFLICT", "Сначала объедините параллельные версии.", 409, current);
      }
      if (expectedHead !== current.head) {
        throw new PersonalStoreError("PERSONAL_STORE_CONFLICT", "Данные изменились на другом устройстве.", 409, current);
      }
      return write(current.head ? [current.head] : [], personalDocumentSchema.parse(document));
    },
    async resolve({ expectedHeads, document }) {
      const current = await load();
      const requested = Array.isArray(expectedHeads) ? [...new Set(expectedHeads)].sort() : [];
      if (!current.conflict || !sameHashes(requested, current.heads)) {
        throw new PersonalStoreError("PERSONAL_STORE_CONFLICT", "Набор конфликтующих версий уже изменился.", 409, current);
      }
      return write(current.heads, personalDocumentSchema.parse(document));
    },
  };
}

export function personalStoreHttpError(error) {
  if (error instanceof PersonalStoreError || error instanceof DiskNotesError) {
    return { status: error.status, body: { error: error.message, code: error.code, ...(error.details && { state: error.details }) } };
  }
  if (error instanceof z.ZodError) {
    return { status: 400, body: { error: "Некорректный формат personal-mode документа.", code: "PERSONAL_STORE_VALIDATION" } };
  }
  throw error;
}
