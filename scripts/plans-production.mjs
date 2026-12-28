import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { productionRollsDatabase } from "./rolls-database.mjs";
import { readLinks, changeLink } from "../server/modules/planning/entity-links.js";
import { savePlan, listPlans } from "../server/modules/planning/plans.js";

const { pool } = await productionRollsDatabase();
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const { rows } = await client.query("SELECT id FROM users LIMIT 2");
  const [owner, other] = rows.map((row) => ({ ...row, enabledPlanningSections: ["projects", "goals"] }));
  assert(owner && other);
  const goal = {
    kind: "goal",
    title: randomUUID(),
    priority: "high",
    progress: 20,
    purpose: "",
    criterion: "",
    deadline: "2027-10-12",
    archived: false,
    revision: 0,
  };
  const project = {
    kind: "project",
    title: randomUUID(),
    budget: 100,
    status: "active",
    stages: [{ title: "Начало", done: true }],
    archived: false,
    revision: 0,
  };
  const save = async (data) => {
    const result = await savePlan(client, owner, data);
    assert.equal(result.status, 200, result.error);
    return result.item.key;
  };
  assert.equal((await savePlan(client, { id: owner.id }, goal)).status, 403);
  const source = await save(project);
  const target = "goal:" + goal.title;
  const link = { source, target, linked: true };
  assert.equal(await changeLink(client, owner, link), 200);
  assert.equal(await changeLink(client, other, link), 404);
  const legacy = (await listPlans(client, owner, "goal")).find((e) => e.key === target);
  assert.equal(legacy.revision, 0);
  assert.equal(legacy.links[0].key, source);
  assert.equal((await savePlan(client, owner, goal)).status, 409);
  assert.equal(await save({ ...goal, key: target }), target);
  const edit = { ...goal, key: target, revision: 1, title: randomUUID() };
  assert.equal((await savePlan(client, other, edit)).status, 409);
  await save(edit);
  assert.equal((await savePlan(client, owner, edit)).status, 409);
  const graph = await readLinks(client, owner, null, true);
  assert.equal(graph.entities.find((e) => e.key === target)?.title, edit.title);
  assert(!(await readLinks(client, other)).entities.some((e) => [source, target].includes(e.key)));
  await save({ ...edit, archived: true, revision: 2 });
  assert((await listPlans(client, owner, "goal")).find((e) => e.key === target).archived);
  assert(!(await listPlans(client, other, "goal")).some((e) => e.key === target));
  assert.equal(
    (await listPlans(client, owner, "project")).find((e) => e.key === source).links[0].title,
    edit.title,
  );
  await save({ ...edit, revision: 3 });
  console.log("Plans, legacy link upgrade, rename, archive, revision and owner isolation OK");
} finally {
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}
