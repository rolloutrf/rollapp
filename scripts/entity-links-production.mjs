// Verify owner isolation with one uncommitted, uniquely named relationship.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { productionRollsDatabase } from "./rolls-database.mjs";
import { readLinks, changeLink } from "../server/modules/planning/entity-links.js";

const {pool} = await productionRollsDatabase();
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const {rows:[a,b]} = await client.query(`SELECT DISTINCT ON (user_id) user_id,id FROM wishes
    WHERE status='active' ORDER BY user_id,id LIMIT 2`);
  assert(a && b);
  const source = "wishlist:" + a.id;
  const account = {id:a.user_id,enabledSpheres:["identity"],enabledPlanningSections:["todo"]};
  const catalog = await readLinks(client,account);
  assert(catalog.entities.some(e => e.key === "test:gallup"));
  assert(catalog.entities.some(e => e.key === "todo:main"));
  assert(!catalog.entities.some(e => e.key === "board:main" || e.kind === "medication"));
  const target = "goal:" + randomUUID();
  const edit = (id,x,y,linked,relation) => changeLink(client,{id},{source:x,target:y,linked,relation});
  const edges = async id => (await readLinks(client,{id},null,true)).edges
    .filter(edge => edge.source === target || edge.target === target);
  assert.equal(await edit(a.user_id,source,source,true),400);
  assert.equal(await edit(b.user_id,source,target,true),404);
  assert.equal(await edit(a.user_id,source,target,true),200);
  assert.equal(await edit(a.user_id,target,source,true),200);
  assert.equal((await edges(a.user_id)).length,1);
  assert.equal((await edges(a.user_id))[0].relation,"related");
  assert.equal(await edit(a.user_id,source,target,true,"other"),400);
  assert.equal(await edit(a.user_id,source,target,true,"depends"),200);
  assert.equal(await edit(a.user_id,target,source,true),200);
  assert.deepEqual(await edges(a.user_id),[{source,target,inherited:false,relation:"depends"}]);
  assert.equal(await edit(a.user_id,target,source,true,"part"),200);
  assert.deepEqual(await edges(a.user_id),[{source:target,target:source,inherited:false,relation:"part"}]);
  assert.equal((await edges(b.user_id)).length,0);
  assert.equal(await edit(b.user_id,target,source,false),404);
  assert.equal((await edges(a.user_id)).length,1);
  assert.equal(await edit(a.user_id,target,source,false),200);
  assert.equal((await edges(a.user_id)).length,0);
} finally {
  await client.query("ROLLBACK");
  client.release();
  await pool.end();
}
console.log("Entity link isolation, reverse lookup, deduplication and removal OK (rolled back)");
