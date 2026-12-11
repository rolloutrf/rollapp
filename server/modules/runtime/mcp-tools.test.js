import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createRollappMcp } from "./mcp-tools.js";
import { agentInstruction, mcpSetupBundle, rollappMcpUrl } from "../../../shared/modules/profile/mcp-setup.js";

test("the setup text works across clients and includes the key only once at the end", () => {
  const token = "rwmcp_read_" + "z".repeat(43);
  assert(!agentInstruction.includes("Codex"));
  assert(agentInstruction.includes("get_account"));
  assert.equal(rollappMcpUrl, new URL("https://роллапп.рф/mcp").href);
  for (const origin of [undefined, "https://example.com", "http://127.0.0.1:5172", "https://127.0.0.1.example.org"]) {
    const message = mcpSetupBundle(token, origin);
    assert(message.includes(rollappMcpUrl) && message.endsWith(token));
    if (origin) assert(!message.includes(origin));
    assert.equal(message.split(token).length, 2);
    assert(!rollappMcpUrl.includes(token));
  }
});

// SDK protocol transport only. REST responses are explicit contract examples.
async function connect(t, respond, options = { access: "all", allowWrite: true }) {
  const calls = [];
  const server = createRollappMcp({ call: async (path, { method = "GET", body, query }) => {
    calls.push({ path, method, body, query });
    return respond(path, method, body, query);
  } }, options);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await server.connect(a);
  await client.connect(b);
  t.after(async () => { await client.close(); await server.close(); });
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const run = async (name, args) => {
    const result = await call(name, args);
    assert(!result.isError, name + " " + result.content[0].text);
    assert.equal(JSON.stringify(result.structuredContent), result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  return { calls, call, run, client };
}

test("the documented tool reference matches discovery, with independent read, write and section grants", async t => {
  const { readFile } = await import("node:fs/promises");
  const reference = (await readFile(new URL("../../../docs/mcp.md", import.meta.url), "utf8"))
    .split("## Справочник инструментов")[1].split("## Проверка")[0];
  const names = new Set([...reference.matchAll(/`([a-z]+_[a-z_]+)`/g)].map(match => match[1]));
  for (const access of ["workspace", "all"]) {
    const discover = async allowWrite => {
      const { client } = await connect(t, () => {}, { access, allowWrite });
      return (await client.listTools()).tools;
    };
    const read = await discover(false);
    const write = await discover(true);
    assert.deepEqual(read.map(t => t.name).sort(), write.filter(t => t.annotations.readOnlyHint).map(t => t.name).sort());
    assert.equal(read.some(t => t.name === "list_marketplace"), access === "all");
    assert.equal(write.some(t => t.name === "create_listing_draft"), access === "all");
    assert(write.some(t => t.name === "append_note"));
    if (access === "all") assert.deepEqual(new Set(write.map(t => t.name)), names);
  }
});

test("ordinary tasks use the first open column and never create invitations or expand an unbounded interval", async t => {
  const { run, call, calls } = await connect(t, (path, method, body) => method === "GET" ? {
    columns: [{ id: "done", complete: true }, { id: "backlog", complete: false }],
    tasks: [
      { id: "daily", title: "Утро", dueOn: "2026-01-01", recurrence: { frequency: "daily" }, recurrenceCompletedDates: ["2026-12-11"] },
      { id: "shared", title: "Встреча", shared: true, dueOn: "2026-12-12", startTime: "10:00", completed: false },
      { id: "archive", archived: true, dueOn: "2026-12-12" },
    ],
  } : { body });
  assert.equal((await run("create_task", { title: "Задача" })).body.columnId, "backlog");
  assert.deepEqual(calls.at(-1).query, { space: "main" });
  const result = await run("list_agenda", { from: "2026-12-11", to: "2026-12-12", completed: false });
  assert.deepEqual(calls.at(-1).query, { space: "main", view: "calendar" });
  assert.deepEqual(result.items.map(item => [item.taskId, item.dueOn, item.shared]), [
    ["daily", "2026-12-12", false], ["shared", "2026-12-12", true],
  ]);
  const before = calls.length;
  assert((await call("list_agenda", { from: "2026-01-01", to: "2026-12-31" })).isError);
  assert((await call("create_task", { title: "Задача", attendeeUserIds: ["someone"] })).isError);
  assert((await call("update_task", { spaceId: "main", taskId: "t", patch: { attendeeUserIds: [] } })).isError);
  assert.equal(calls.length, before);
});

test("profile slots and marketplace entries omit private payloads, and listings cannot be published", async t => {
  const { run, call, calls } = await connect(t, (path, method, body) => {
    if (path === "/api/me") return { user: { username: "me" } };
    if (path === "/api/profile/me/calendar") return { isOwner: true, slots: [{ id: "one", paymentQr: "private", guestName: "private" }] };
    if (path === "/api/profile/me/announcements") return { isOwner: false, announcements: [{ title: "private" }] };
    if (path === "/api/wishes/item/marketplace-offers") return { snapshot: null, personalKeyConfigured: true };
    if (path === "/api/wishes/item/media-note") return { note: { content: "Текст", summary: "old" } };
    if (path === "/api/wishlist-business/products/offers") return { items: [{ id: "x", personalOffer: { priceRolls: 15, private: true } }] };
    if (method === "POST") return { id: "draft", item: body };
  });
  assert.deepEqual((await run("list_profile_publications", { section: "calendar" })).items, [{ id: "one" }]);
  assert((await call("list_profile_publications", { section: "announcements" })).isError);
  assert.deepEqual(await run("get_wish_offers", { wishId: "item" }), { snapshot: null });
  assert.deepEqual(await run("get_media_note", { wishId: "item" }), { content: "Текст" });
  assert.deepEqual((await run("list_marketplace", { section: "offers" })).items, [{ id: "x", priceRolls: 15 }]);
  const draft = { section: "items", title: "Книга" };
  assert.equal((await run("create_listing_draft", draft)).active, false);
  assert.equal(calls.at(-1).path, "/api/wishlist-business/products/items");
  assert((await call("create_listing_draft", { ...draft, active: true })).isError);
});

test("all account collections preserve fields on a partial edit and reject a missing owner record", async t => {
  const records = [
    ["course", "courses", "/api/education/courses", { title: "Новый", provider: "Школа" }, { status: "completed" }],
    ["conference", "conferences", "/api/education/conferences", { title: "Форум", format: "offline" }, { status: "attended" }],
    ["coaching_session", "sessions", "/api/education/coaching-sessions", { title: "Сессия", format: "online" }, { status: "completed" }],
    ["workout", "workouts", "/api/health/workouts", { title: "Парк", workoutType: "walking", workoutOn: "2026-12-09", intensity: "light", status: "planned" }, { durationMinutes: 45 }],
    ["medication", "medications", "/api/health/medications", { name: "Запись", medicationForm: "other", dosage: "", frequency: "as_needed", scheduleTimes: [], status: "planned" }, { notes: "Запись обновлена" }],
    ["meal", "entries", "/api/health/trackers/nutrition", { date: "2026-12-09", time: "09:00", mealType: "breakfast", title: "Каша", calories: 300, completed: false }, { notes: "Дополнение" }],
    ["sleep", "entries", "/api/health/trackers/sleep", { date: "2026-12-09", bedtime: "23:00", wakeTime: "07:00", quality: 4, notes: "Текст" }, { quality: 5 }],
  ];
  let source;
  const { run, call, calls } = await connect(t, (_path, method, body) => method === "GET" ? source : { saved: body });
  for (const [name, field, path, input, patch] of records) {
    const { saved } = await run("create_" + name, input);
    assert.equal(calls.at(-1).path, path);
    assert.equal(calls.at(-1).method, "POST");
    source = { [field]: [{ ...saved, id: "own", updatedAt: "read-only", sortOrder: 6 }] };
    const list = { sleep: "sleep_entries", meal: "meals", coaching_session: "coaching_sessions" }[name] ?? field;
    assert.equal((await run("list_" + list)).items[0].id, "own");
    assert.deepEqual((await run("update_" + name, { id: "own", patch })).saved, { ...saved, ...patch });
    assert.equal(calls.at(-1).method, "PATCH");
    assert.equal(calls.at(-1).path, path + "/own");
    assert((await call("update_" + name, { id: "absent", patch })).isError);
    assert.equal(calls.at(-1).method, "GET");
  }
});

test("notes, contacts, documents, lists, reminders and orders use only approved data", async t => {
  const updatedAt = "2026-12-01T10:00:00.000Z";
  const { run, call, calls } = await connect(t, (path, method, body) => {
    if (path === "/api/lists") return { list: { id: "abc", shareToken: "private", ...body } };
    if (method !== "GET") return { body };
    if (path === "/api/planning/notes/n") return { note: { title: "Заголовок", content: "Текст", updatedAt } };
    if (path === "/api/contacts/c") return { contact: { name: "Имя", notes: "Текст", avatarUrl: "/preview", avatarSourceUrl: "/original", meetingNotes: ["private"] } };
    if (path === "/api/notifications") return { notifications: [], reminders: [], delivery: { pushPublicKey: "secret" } };
    if (path === "/api/rolls/orders") return { orders: [{ productTitle: "Товар", delivery: { address: "private" } }] };
  });
  const stale = await call("update_note", { noteId: "n", updatedAt: "2026-11-01T00:00:00.000Z", title: "Правка" });
  assert(stale.isError);
  assert.equal(calls.length, 1);
  assert.deepEqual((await run("update_note", { noteId: "n", updatedAt, title: "Новое" })).body,
    { title: "Новое", content: "Текст", expectedUpdatedAt: updatedAt });
  const contact = (await run("update_contact", { id: "c", patch: { name: "Новое имя" } })).body;
  assert.equal(contact.avatarUrl, "/original");
  assert.equal(contact.notes, "Текст");
  assert(!Object.hasOwn(contact, "meetingNotes"));
  const doc = await run("update_document", { section: "about", content: "Текст", updatedAt: null });
  assert.equal(calls.at(-1).path, "/api/career/content/about");
  assert.equal(doc.body.expectedUpdatedAt, null);
  assert((await call("update_document", { section: "cv", content: "Текст", updatedAt })).isError);
  const list = await run("create_wishlist", { title: "Моё" });
  assert.equal(list.list.privacy, "private");
  assert(!Object.hasOwn(list.list, "shareToken"));
  assert.deepEqual((await run("list_orders")).items, [{ productTitle: "Товар" }]);
  assert.deepEqual(await run("list_notifications"), { notifications: [], reminders: [] });
  const reminder = await run("create_reminder", { title: "Перерыв", timeZone: "Europe/Moscow", startOn: "2026-12-15", remindAt: "12:30" });
  assert.match(reminder.body.id, /^[0-9a-f-]{36}$/);
  assert.equal(reminder.body.repeatsDaily, false);
});
