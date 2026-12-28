import { BIRTHDAY_CALENDAR_ID, BIRTHDAY_CALENDAR_TITLE } from "../../../shared/modules/calendar/birthday-calendar.js";
import { BOOKING_CALENDAR_ID, BOOKING_CALENDAR_TITLE } from "../../../shared/modules/calendar/booking-calendar.js";
import { SUBSCRIPTION_CALENDAR_ID, SUBSCRIPTION_CALENDAR_TITLE } from "../../../shared/modules/calendar/subscription-calendar.js";
import { isSphereEnabled } from "../../../shared/modules/profile/profile-spheres.js";
import { isPlanningSectionEnabled } from "../../../shared/modules/profile/profile-planning.js";
import { namedEntity, relationLabels, directedRelation } from "../../../shared/modules/planning/entity-links.js";

import { attachProgress } from "../../../shared/modules/planning/plan-progress.js";
import { isCommerceFeatureEnabled } from "../../../shared/modules/profile/profile-commerce.js";

import { diagnose } from "./diagnostics.js";
import { strategicScore } from "../../../shared/modules/planning/strategy.js";

const spheres = {
  course:"education", coaching:"education", conference:"education", "education-list":"education",
  "education-group":"education", "course-group":"education", test:"identity", review:"career",
  workout:"health", "lab-result":"health", medication:"health", "medication-group":"health",
};
const sections = { board:"kanban", column:"kanban", calendar:"calendar", todo:"todo", canvas:"canvas", note:"notes", "note-group":"notes" };

// Every branch is scoped independently. A public profile or a shared sphere
// never grants access to the owner's personal graph.
const directory = `
 SELECT 'wishlist' kind,id,title FROM wishes WHERE user_id=$1 AND status IN ('active','fulfilled','sold')
 UNION ALL SELECT 'list',id,title FROM wishlists WHERE user_id=$1 AND NOT (title='Мои желания' AND description IS NOT DISTINCT FROM 'Всё, чему я буду рад')
 UNION ALL SELECT 'group',g.id,g.title FROM wish_groups g JOIN wishlists l ON g.wishlist_id=l.id WHERE l.user_id=$1
 UNION ALL SELECT 'fundraiser',f.id,COALESCE(NULLIF(f.title,''),g.title) FROM wish_group_fundraisers f
   JOIN wish_groups g ON g.id=f.group_id JOIN wishlists l ON l.id=g.wishlist_id WHERE f.owner_id=$1 AND l.user_id=$1
 UNION ALL SELECT CASE kind WHEN 'kanban' THEN 'board' ELSE kind END,id,title FROM planning_spaces WHERE user_id=$1
 UNION ALL SELECT 'column',id || ':' || (col->>'id'),title || ' · ' || (col->>'title') FROM planning_spaces
   CROSS JOIN LATERAL jsonb_array_elements(columns_json) col WHERE user_id=$1 AND kind='kanban' AND col->>'id' IS NOT NULL
 UNION ALL SELECT 'contact',contact_id,name FROM contact_overrides WHERE user_id=$1 AND deleted_at IS NULL
 UNION ALL SELECT 'friend',u.id,u.name FROM users u JOIN follows a ON a.following_id=u.id
   JOIN follows b ON b.follower_id=u.id WHERE a.follower_id=$1 AND b.following_id=$1 AND u.id<>$1
 UNION ALL SELECT 'note',id,title FROM planning_notes WHERE user_id=$1
 UNION ALL SELECT 'education-list',id,title FROM education_lists WHERE user_id=$1
 UNION ALL SELECT 'education-group',id,title FROM education_item_groups WHERE user_id=$1
 UNION ALL SELECT 'course-group',id,title FROM education_course_groups WHERE user_id=$1
 UNION ALL SELECT 'medication-group',id,title FROM health_medication_groups WHERE user_id=$1
 UNION ALL SELECT 'canvas',id,title FROM planning_canvas_documents WHERE user_id=$1 AND id NOT LIKE 'assistant:%' AND id NOT LIKE 'contacts:%'
 UNION ALL SELECT 'note-group',g->>'id',g->>'title' FROM planning_note_layouts
   CROSS JOIN LATERAL jsonb_array_elements(layout->'groups') g WHERE user_id=$1 AND g->>'id' IS NOT NULL
 UNION ALL SELECT 'test',section,report_json::jsonb->>'title' FROM identity_generated_reports WHERE user_id=$1 AND section LIKE 'custom-%'
 UNION ALL SELECT 'review',c->>'id',concat_ws(' ',c->>'season',c->>'year') FROM career_content
   CROSS JOIN LATERAL jsonb_array_elements(content_json::jsonb->'cycles') c WHERE user_id=$1 AND section='performance' AND c->>'id' IS NOT NULL
 UNION ALL SELECT 'course',id,title FROM education_courses WHERE user_id=$1
 UNION ALL SELECT 'conference',id,title FROM education_conferences WHERE user_id=$1
 UNION ALL SELECT 'coaching',id,title FROM education_coaching_sessions WHERE user_id=$1
 UNION ALL SELECT 'workout',id,title FROM health_workouts WHERE user_id=$1
 UNION ALL SELECT 'medication',id,name FROM health_medications WHERE user_id=$1`;

export async function readLinks(client, account, labResultsPayload, graphOnly = false, endpoints = null, diagnostic = false) {
  const userId = account.id;
  const stored = endpoints ? [] : (await client.query("SELECT source,target,relation,reversed,created_at FROM entity_links WHERE user_id=$1", [userId])).rows;
  const { rows: tasks } = await client.query(`SELECT t.id,t.title,t.updated_at,to_char(t.due_on,'YYYY-MM-DD') AS deadline,COALESCE(t.completed,t.status='done') AS completed,t.start_time,t.space_id,t.related_items,t.contact_ids,s.kind
    FROM planning_tasks t LEFT JOIN planning_spaces s ON s.id=t.space_id AND s.user_id=t.user_id
    WHERE t.user_id=$1 AND NOT t.archived AND (t.space_id IN ('main','birthdays','subscriptions') OR s.id IS NOT NULL)
    ${endpoints ? "AND 'task:' || t.id = ANY($2::text[])" : graphOnly
      ? "AND (t.related_items <> '[]'::jsonb OR t.contact_ids <> '[]'::jsonb OR 'task:' || t.id = ANY($2::text[]))" : ""}`,
    endpoints ? [userId,endpoints] : graphOnly ? [userId,stored.flatMap(e => [e.source,e.target])] : [userId]);
  const enabledTasks = tasks.filter(t => {
    if (t.space_id === "main") return ["calendar","todo"].some(section => isPlanningSectionEnabled(account, section));
    return isPlanningSectionEnabled(account, t.kind || "calendar");
  });
  const refs = [];
  for (const task of enabledTasks) {
    const source = "task:" + task.id;
    for (const {kind,id} of task.related_items || []) refs.push({source,target:kind + ":" + id});
    for (const id of task.contact_ids || []) refs.push({source,target:"contact:" + id});
  }
  const keys = new Set(endpoints || [...stored, ...refs].flatMap(({source,target}) => [source,target]));

  const entities = new Map();
  function add(kind, id, title, key = kind + ":" + id) {
    if (spheres[kind] && !isSphereEnabled(account, spheres[kind])) return;
    if (sections[kind] && !isPlanningSectionEnabled(account, sections[kind])) return;
    if ((!graphOnly && !endpoints) || keys.has(key)) entities.set(key, { key, kind, title: title?.trim() || "Без названия" });
  }
  const scoped = graphOnly || endpoints;
  const { rows } = await client.query(scoped
    ? "SELECT * FROM (" + directory + ") AS objects WHERE kind || ':' || id = ANY($2::text[])"
    : directory, scoped ? [userId, [...keys]] : [userId]);
  for (const row of rows) add(row.kind, row.id, row.title);
  add("test","gallup","Gallup");
  add("test","hogan","Hogan");
  add("calendar","main","Основной календарь");
  add("calendar",BIRTHDAY_CALENDAR_ID,BIRTHDAY_CALENDAR_TITLE);
  add("calendar",BOOKING_CALENDAR_ID,BOOKING_CALENDAR_TITLE);
  add("calendar",SUBSCRIPTION_CALENDAR_ID,SUBSCRIPTION_CALENDAR_TITLE);
  if (isCommerceFeatureEnabled(account,"finance") && (!scoped || keys.has("wallet:main")) &&
    (await client.query("SELECT 1 FROM roll_wallets WHERE user_id=$1",[userId])).rowCount)
    add("wallet","main","Мой кошелёк");
  add("todo","main","Основной список");
  for (const t of enabledTasks) add(t.kind === "calendar" || t.start_time || ["birthdays","subscriptions"].includes(t.space_id) ? "event" : "task", t.id, t.title, "task:" + t.id);
  if (graphOnly) for (const task of enabledTasks) {
    const node = entities.get("task:"+task.id);
    if (node) Object.assign(node,{deadline:task.deadline,updatedAt:task.updated_at});
  }
  if (isSphereEnabled(account,"health") && (!scoped || [...keys].some(key => key.startsWith("lab-result:")))) {
    const { reports } = await labResultsPayload(userId, "", client);
    for (const r of reports) add("lab-result", r.id, [r.dateLabel || r.date, r.lab].filter(Boolean).join(" · "));
  }
  for (const key of keys) {
    const entity = namedEntity(key);
    if (entity) entities.set(key, entity);
  }
  // A saved card can keep a legacy name-based key after renaming.
  const plans = await client.query("SELECT entity_key,kind,title,archived,updated_at,details - 'cover' AS details FROM planning_plans WHERE user_id=$1" +
    (endpoints ? " AND entity_key=ANY($2::text[])" : ""), endpoints ? [userId,[...keys]] : [userId]);
  const saved = new Set();
  for (const row of plans.rows) {
    saved.add(row.entity_key);
    entities.delete(row.entity_key);
    if (isPlanningSectionEnabled(account,row.kind+"s")) {
      if (!row.archived) keys.add(row.entity_key);
      add(row.kind,null,row.title,row.entity_key);
      const node = entities.get(row.entity_key);
      if (graphOnly && node) Object.assign(node,{deadline:row.details.deadline,updatedAt:row.updated_at,archived:row.archived});
      if (node && !row.archived) {
        node.plan = true;
        if (row.kind==="goal") node.score = strategicScore(row.details);
      }
    }
  }
  const unique = new Map();
  function connect({source,target,relation = "related",reversed}, inherited) {
    if (reversed && directedRelation(relation)) [source,target] = [target,source];
    if (source === target || !entities.has(source) || !entities.has(target)) return;
    unique.set(JSON.stringify([source,target].sort()), {source,target,inherited,relation});
  }
  stored.forEach(edge => connect(edge, false));
  refs.forEach(edge => connect(edge, true));
  const edges = [...unique.values()];
  attachProgress(entities, edges, enabledTasks, plans.rows);
  if (diagnostic) return diagnose(entities,edges,plans.rows,enabledTasks,stored);
  const visible = new Set(edges.flatMap(({source,target}) => [source,target]));
  return { edges, entities: [...entities.values()].filter(item => item.plan || visible.has(item.key) || (!graphOnly && (!namedEntity(item.key) || saved.has(item.key) || endpoints))) };
}

export async function changeLink(client, account, input, labResultsPayload) {
  const userId = account.id;
  const {source,target,linked,relation = "related"} = input || {};
  if (typeof relation !== "string" || !Object.hasOwn(relationLabels, relation)) return 400;
  if (typeof linked !== "boolean" || source === target || ![source,target].every(key =>
    typeof key === "string" && !key.includes("\0") && Buffer.byteLength(key) <= 1000)) return 400;
  const {entities,edges} = await readLinks(client, account, labResultsPayload, false, [source,target]);
  if (![source,target].every(key => entities.some(item => item.key === key))) return 404;
  if (edges.some(e => e.inherited && [source,target].includes(e.source) && [source,target].includes(e.target))) return 409;
  const pair = [source,target].sort((a,b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  if (linked) {
    // Old clients may repeat a link without specifying a type. Keep its meaning.
    const conflict = input.relation === undefined ? "DO NOTHING" :
      "DO UPDATE SET relation=EXCLUDED.relation, reversed=EXCLUDED.reversed";
    await client.query(`INSERT INTO entity_links(user_id,source,target,relation,reversed)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,source,target) ${conflict}`,
      [userId,...pair,relation,directedRelation(relation) && source !== pair[0]]);
  } else {
    await client.query("DELETE FROM entity_links WHERE user_id=$1 AND source=$2 AND target=$3", [userId,...pair]);
  }
  return 200;
}

export function registerEntityLinks(app, {requireAuth, asyncRoute, transaction, labResultsPayload}) {
  const path = "/api/planning/entity-links";
  app.get(path, requireAuth, asyncRoute(async (req,res) => {
    res.set("Cache-Control","private, no-store");
    res.json(await transaction(c => readLinks(c, req.user, labResultsPayload, req.query.graph === "1" && req.query.diagnostics !== "1", null, req.query.diagnostics === "1")));
  }));
  app.patch(path, requireAuth, asyncRoute(async (req,res) => {
    const status = await transaction(c => changeLink(c, req.user, req.body, labResultsPayload));
    res.status(status).json(status === 200 ? {ok:true} : {error:"Проверьте доступ к обоим объектам и обновите список связей."});
  }));
}
