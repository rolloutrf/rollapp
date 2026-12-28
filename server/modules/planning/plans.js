import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isPlanningDate } from "../../../shared/modules/planning/planning.js";
import { isPlanningSectionEnabled } from "../../../shared/modules/profile/profile-planning.js";
import { namedEntity } from "../../../shared/modules/planning/entity-links.js";
import { readLinks } from "./entity-links.js";

const rating = z.enum(["","1","2","3","4","5"]).optional();
const common = {
  key: z.string().max(210).optional(),
  revision: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(100),
  archived: z.boolean(),
  cover: z
    .string()
    .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/)
    .max(185000)
    .optional(),
};
const plan = z.discriminatedUnion("kind", [
  z
    .object({
      ...common,
      kind: z.literal("goal"),
      purpose: z.string().max(3000),
      criterion: z.string().max(3000),
      deadline: z.union([z.literal(""), z.string().refine(isPlanningDate)]),
      impact:rating, alignment:rating, effort:rating, urgency:rating,
      allocation:z.number().min(0).max(1e12).nullable().optional(),
      priority: z.enum(["low", "normal", "high"]),
      progress: z.number().int().min(0).max(100),
    })
    .strict(),
  z
    .object({
      ...common,
      kind: z.literal("project"),
      status: z.enum(["planned", "active", "paused", "done"]),
      budget: z.number().nonnegative().max(1e12).nullable(),
      stages: z.array(z.object({ title: z.string().trim().min(1).max(150), done: z.boolean() }).strict()).max(100),
    })
    .strict(),
]);
const allowed = (account, kind) => isPlanningSectionEnabled(account, kind + "s");
const fields = "entity_key AS key,kind,title,details,revision,archived";

export async function savePlan(client, account, input) {
  const parsed = plan.safeParse(input);
  if (!parsed.success) return { status: 400, error: "Проверьте поля карточки" };
  const { key, kind, title, revision, archived, ...details } = parsed.data;
  if (!allowed(account, kind)) return { status: 403, error: "Включите раздел в профиле" };
  const values = [account.id, key || "plan:" + randomUUID(), kind, title, details, archived];
  // A name-only node already has its own links. Open that card to upgrade it.
  const legacyKey = kind + ":" + title;
  if (
    key !== legacyKey &&
    (
      await client.query(
        `
    SELECT 1 FROM entity_links WHERE user_id=$1 AND (source=$2 OR target=$2)
      AND NOT EXISTS (SELECT 1 FROM planning_plans WHERE user_id=$1 AND entity_key=$2)
    LIMIT 1`,
        [account.id, legacyKey],
      )
    ).rowCount
  )
    return { status: 409, error: "Такое название уже есть в графе. Откройте существующую карточку." };
  if (!revision && key) {
    if (
      namedEntity(key)?.kind !== kind ||
      !(
        await client.query("SELECT 1 FROM entity_links WHERE user_id=$1 AND (source=$2 OR target=$2) LIMIT 1", [
          account.id,
          key,
        ])
      ).rowCount
    )
      return { status: 404, error: "Связь больше недоступна" };
  }
  const result = revision
    ? await client.query(
        `UPDATE planning_plans SET title=$4,details=$5,archived=$6,
    revision=revision+1,updated_at=now() WHERE user_id=$1 AND entity_key=$2 AND kind=$3 AND revision=$7 RETURNING ${fields}`,
        [...values, revision],
      )
    : await client.query(
        `INSERT INTO planning_plans(user_id,entity_key,kind,title,details,archived)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING ${fields}`,
        values,
      );
  return result.rowCount
    ? { status: 200, item: result.rows[0] }
    : { status: 409, error: "Название уже занято или карточка изменилась. Обновите список." };
}

export async function listPlans(client, account, kind, labResultsPayload) {
  if (!allowed(account, kind)) return [];
  const { rows } = await client.query(
    `SELECT ${fields} FROM planning_plans WHERE user_id=$1 AND kind=$2 ORDER BY updated_at DESC`,
    [account.id, kind],
  );
  const { entities, edges } = await readLinks(client, account, labResultsPayload, true);
  const byKey = new Map(entities.map((item) => [item.key, item]));
  const records = new Map(rows.map((row) => [row.key, { ...row, links: [] }]));
  for (const item of entities)
    if (item.kind === kind && !records.has(item.key))
      records.set(item.key, { ...item, revision: 0, archived: false, details: {}, links: [] });
  for (const { source, target } of edges) {
    records.get(source)?.links.push(byKey.get(target));
    records.get(target)?.links.push(byKey.get(source));
  }
  return [...records.values()].map(record=>{
    const entity = byKey.get(record.key);
    return {...record,progress:entity?.progress,progressCount:entity?.progressCount};
  });
}

export function registerPlans(app, { requireAuth, asyncRoute, transaction, labResultsPayload }) {
  const path = "/api/planning/plans";
  app.get(
    path,
    requireAuth,
    asyncRoute(async (req, res) => {
      const kind = req.query.kind;
      if (!["goal", "project"].includes(kind) || !allowed(req.user, kind))
        return res.status(403).json({ error: "Раздел выключен" });
      const items = await transaction((client) => listPlans(client, req.user, kind, labResultsPayload));
      res.set("Cache-Control", "private, no-store").json({ items });
    }),
  );
  app.post(
    path,
    requireAuth,
    asyncRoute(async (req, res) => {
      try {
        const result = await transaction((client) => savePlan(client, req.user, req.body));
        res.status(result.status).json(result);
      } catch (err) {
        if (err.code !== "23505") throw err;
        res.status(409).json({ error: "Это название уже занято" });
      }
    }),
  );
}
