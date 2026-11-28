import assert from "node:assert/strict";
import test from "node:test";
import { DiskNotesError } from "../modules/runtime/yandex-disk.js";
import {
  createYandexPersonalStore,
  PERSONAL_STORE_FOLDER,
} from "./yandex-personal-store.js";

const ownerId = "yandex-owner";
const initialDocument = {
  profile: { name: "Яна", email: "yana@example.com", bio: "", avatarUrl: "" },
  notes: { markdown: "Первая версия" },
};

function memoryDisk() {
  const files = new Map();
  let revoked = false;
  let barrier = null;
  const requireAccess = () => {
    if (revoked) throw new DiskNotesError("DISK_RECONNECT", "Доступ отозван", 409);
  };
  return {
    files,
    revoke() { revoked = true; },
    release() { revoked = false; },
    blockNextWrites(count) { barrier = { count, arrivals: 0, releases: [] }; },
    async ensureFolder(_token, path) {
      requireAccess();
      assert.equal(path, PERSONAL_STORE_FOLDER);
    },
    async list(_token, path, { limit, offset }) {
      requireAccess();
      assert.equal(path, PERSONAL_STORE_FOLDER);
      const names = [...files.keys()].filter((key) => key.startsWith(`${path}/`)).sort();
      return {
        items: names.slice(offset, offset + limit).map((itemPath) => ({
          name: itemPath.slice(path.length + 1), path: itemPath, type: "file",
        })),
        total: names.length,
        limit,
        offset,
      };
    },
    async read(_token, path) {
      requireAccess();
      if (!files.has(path)) throw new DiskNotesError("DISK_NOTES_MISSING", "Нет файла", 409);
      return files.get(path);
    },
    async write(_token, path, text) {
      requireAccess();
      assert.equal(files.has(path), false, "commits are create-only");
      files.set(path, text);
      if (barrier) {
        const current = barrier;
        current.arrivals += 1;
        if (current.arrivals === current.count) {
          barrier = null;
          current.releases.splice(0).forEach((release) => release());
        } else {
          await new Promise((resolve) => current.releases.push(resolve));
        }
      }
    },
  };
}

function fixture(disk = memoryDisk(), id = ownerId) {
  let sequence = 0;
  const store = createYandexPersonalStore({
    disk,
    token: "access-token",
    ownerId: id,
    now: () => new Date(1_800_000_000_000 + sequence++ * 1_000),
    uuid: () => `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
  });
  return { disk, store };
}

test("personal store starts empty and persists sequential immutable commits without a database", async () => {
  const { disk, store } = fixture();
  assert.deepEqual(await store.load(), { empty: true, conflict: false, head: null, heads: [], document: null });
  const first = await store.save({ expectedHead: null, document: initialDocument });
  assert.equal(first.conflict, false);
  assert.deepEqual(first.document, initialDocument);
  const secondDocument = { ...initialDocument, notes: { markdown: "Вторая версия" } };
  const second = await store.save({ expectedHead: first.head, document: secondDocument });
  assert.notEqual(second.head, first.head);
  assert.deepEqual((await store.load()).document, secondDocument);
  assert.equal(disk.files.size, 2);
  assert([...disk.files.keys()].every((path) => /^app:\/rollapp-personal-v1\/commit-[0-9a-f]{64}\.json$/.test(path)));
});

test("a stale writer is rejected and two simultaneous writers form explicit mergeable branches", async () => {
  const disk = memoryDisk();
  const firstStore = fixture(disk).store;
  const base = await firstStore.save({ expectedHead: null, document: initialDocument });
  await assert.rejects(firstStore.save({ expectedHead: null, document: initialDocument }), {
    code: "PERSONAL_STORE_CONFLICT",
  });

  const secondStore = fixture(disk).store;
  disk.blockNextWrites(2);
  const results = await Promise.allSettled([
    firstStore.save({ expectedHead: base.head, document: { ...initialDocument, notes: { markdown: "Устройство A" } } }),
    secondStore.save({ expectedHead: base.head, document: { ...initialDocument, notes: { markdown: "Устройство B" } } }),
  ]);
  assert(results.every((result) => result.status === "rejected"));
  assert(results.every((result) => result.reason.code === "PERSONAL_STORE_CONFLICT"));
  const conflict = await firstStore.load();
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.heads.length, 2);
  assert.deepEqual(new Set(conflict.versions.map(({ document }) => document.notes.markdown)), new Set(["Устройство A", "Устройство B"]));

  const mergedDocument = { ...initialDocument, notes: { markdown: "Объединённая версия" } };
  const merged = await firstStore.resolve({ expectedHeads: conflict.heads, document: mergedDocument });
  assert.equal(merged.conflict, false);
  assert.deepEqual(merged.document, mergedDocument);
  await assert.rejects(firstStore.resolve({ expectedHeads: conflict.heads, document: mergedDocument }), {
    code: "PERSONAL_STORE_CONFLICT",
  });
});

test("tampering, a missing parent and opening another Yandex account fail closed", async () => {
  for (const mode of ["tampered", "missing-parent", "wrong-owner"]) {
    const { disk, store } = fixture();
    const first = await store.save({ expectedHead: null, document: initialDocument });
    const second = await store.save({
      expectedHead: first.head,
      document: { ...initialDocument, notes: { markdown: "Следующая" } },
    });
    if (mode === "tampered") {
      const path = [...disk.files.keys()].find((key) => key.includes(second.head));
      disk.files.set(path, disk.files.get(path).replace("Следующая", "Подмена"));
      await assert.rejects(store.load(), { code: "PERSONAL_STORE_DAMAGED" });
    } else if (mode === "missing-parent") {
      const path = [...disk.files.keys()].find((key) => key.includes(first.head));
      disk.files.delete(path);
      await assert.rejects(store.load(), { code: "PERSONAL_STORE_DAMAGED" });
    } else {
      await assert.rejects(fixture(disk, "another-yandex-owner").store.load(), { code: "PERSONAL_STORE_DAMAGED" });
    }
  }
});

test("revoked Yandex Disk access stays visible and never falls back to another store", async () => {
  const { disk, store } = fixture();
  await store.save({ expectedHead: null, document: initialDocument });
  disk.revoke();
  await assert.rejects(store.load(), { code: "DISK_RECONNECT" });
  disk.release();
  assert.deepEqual((await store.load()).document, initialDocument);
});

test("document validation rejects oversized and unknown account data", async () => {
  const { store } = fixture();
  await assert.rejects(store.save({
    expectedHead: null,
    document: { ...initialDocument, unexpected: true },
  }), (error) => error.name === "ZodError");
  await assert.rejects(store.save({
    expectedHead: null,
    document: { ...initialDocument, notes: { markdown: "x".repeat(200_000) } },
  }), (error) => error.name === "ZodError");
});
