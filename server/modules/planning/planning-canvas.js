import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canvasContentSchema, emptyCanvasContent } from "../../../shared/modules/planning/planning-canvas-document.js";

export const planningCanvasSchema = `
  CREATE TABLE IF NOT EXISTS planning_canvases (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    document JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS planning_canvas_documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    revision INTEGER NOT NULL CHECK (revision > 0),
    document JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_planning_canvas_documents_user_updated
    ON planning_canvas_documents(user_id,updated_at DESC,id);
`;

// Copying production data is an explicitly authorized migration, never a side
// effect of verify/startup. The former owner row becomes that owner's first canvas.
export const planningCanvasMigration = `${planningCanvasSchema}
  INSERT INTO planning_canvas_documents (id,user_id,title,revision,document,created_at,updated_at)
  SELECT user_id,user_id,'Первый холст',revision,document,updated_at,updated_at
  FROM planning_canvases
  ON CONFLICT (id) DO NOTHING;
`;

const canvasSummaryProjection = `id,title,revision,created_at AS "createdAt",updated_at AS "updatedAt"`;
const canvasProjection = `${canvasSummaryProjection},document`;
const emptyCanvas = () => ({ id: null, title: "Без названия", revision: 0, document: emptyCanvasContent(), createdAt: null, updatedAt: null });

export async function verifyPlanningCanvasSchema(client) {
  const { rows: [{ present }] } = await client.query("SELECT to_regclass('planning_canvas_documents') IS NOT NULL AS present");
  if (present) await client.query(`SELECT user_id,${canvasProjection} FROM planning_canvas_documents LIMIT 0`);
  return present;
}

// Existing planning IDs are UUIDs or legacy user IDs. Reserve a separate
// namespace for address-book and assistant documents, including on direct writes by ID.
function library(scope) {
  return scope === "contacts" ? "id LIKE 'contacts:%'" : "id NOT LIKE 'contacts:%' AND id NOT LIKE 'assistant:%'";
}

export async function listPlanningCanvases(query, userId, scope) {
  const { rows } = await query(`SELECT ${canvasSummaryProjection}
    FROM planning_canvas_documents WHERE user_id=$1 AND ${library(scope)} ORDER BY updated_at DESC,id`, [userId]);
  return rows;
}

export async function readPlanningCanvas(query, userId, id = null, scope) {
  const params = id ? [id, userId] : [userId];
  const predicate = id ? "id=$1 AND user_id=$2" : "user_id=$1 ORDER BY created_at,id LIMIT 1";
  const { rows: [canvas] } = await query(`SELECT ${canvasProjection} FROM planning_canvas_documents WHERE ${library(scope)} AND ${predicate}`, params);
  return canvas || emptyCanvas();
}

export async function createPlanningCanvas(query, userId, { title, document = emptyCanvasContent() }, id = randomUUID()) {
  const { rows: [canvas] } = await query(`INSERT INTO planning_canvas_documents (id,user_id,title,revision,document)
    VALUES ($1,$2,$3,1,$4::jsonb) RETURNING ${canvasProjection}`, [id, userId, title, JSON.stringify(document)]);
  return canvas;
}

export async function savePlanningCanvas(query, userId, { revision, document, title }, id = userId, scope) {
  if (revision === 0) {
    if (id.startsWith("assistant:") || id.startsWith("contacts:") || scope === "contacts") return undefined;
    const { rows: [canvas] } = await query(`INSERT INTO planning_canvas_documents (id,user_id,title,revision,document)
      VALUES ($1,$2,$3,1,$4::jsonb) ON CONFLICT (id) DO NOTHING RETURNING ${canvasProjection}`,
    [id, userId, title ?? "Без названия", JSON.stringify(document ?? emptyCanvasContent())]);
    return canvas;
  }
  const { rows: [canvas] } = await query(`UPDATE planning_canvas_documents
       SET document=COALESCE($4::jsonb,document), title=COALESCE($5,title), revision=revision+1, updated_at=statement_timestamp()
       WHERE id=$1 AND user_id=$2 AND revision=$3 AND ${library(scope)} RETURNING ${canvasProjection}`,
  [id, userId, revision, document === undefined ? null : JSON.stringify(document), title ?? null]);
  return canvas;
}

export async function deletePlanningCanvas(query, userId, id, revision, scope) {
  const { rows: [canvas] } = await query(`DELETE FROM planning_canvas_documents
    WHERE id=$1 AND user_id=$2 AND revision=$3 AND ${library(scope)} RETURNING id`, [id, userId, revision]);
  return canvas;
}

const canvasTitle = z.string().trim().min(1).max(200);
const canvasCreate = z.object({
  title: canvasTitle.default("Без названия"),
  document: canvasContentSchema.default(() => emptyCanvasContent()),
}).strict();
const canvasPatch = z.object({
  revision: z.number().int().min(0).max(2_147_483_646),
  document: canvasContentSchema.optional(),
  title: canvasTitle.optional(),
}).strict().refine(({ document, title }) => document !== undefined || title !== undefined);
const canvasDelete = z.object({ revision: z.number().int().min(1).max(2_147_483_647) }).strict();
export const planningCanvasPath = "/api/planning/canvas";

export function planningCanvasError(error, res) {
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Холст превышает допустимый размер." });
  }
  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Не удалось прочитать данные холста." });
  }
  console.error("[planning-canvas] Request error", error?.code || error?.name || "unknown");
  return res.status(500).json({ error: "Не удалось открыть или сохранить холст." });
}

export function registerPlanningCanvasRoutes(app, { requireAuth, asyncRoute, query, available }) {
  const ready = (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!available()) return res.status(503).json({ code: "CANVAS_UNAVAILABLE", error: "Хранилище холста пока недоступно." });
    next();
  };
  const conflict = async (res, userId, id) => {
    const current = await readPlanningCanvas(query, userId, id);
    if (!current.id) return res.status(404).json({ error: "Холст не найден." });
    return res.status(409).json({ code: "CANVAS_CONFLICT", error: "Холст изменился на другом устройстве.", canvas: current });
  };
  const save = async (req, res, id, { legacy = false } = {}) => {
    const patch = canvasPatch.safeParse(req.body);
    if (!patch.success) return res.status(400).json({ error: "Проверьте данные холста." });
    if (patch.data.revision === 0 && !legacy) return conflict(res, req.user.id, id);
    const canvas = await savePlanningCanvas(query, req.user.id, patch.data, id);
    if (canvas) return res.json({ canvas });
    return conflict(res, req.user.id, id);
  };

  app.get(planningCanvasPath, requireAuth, ready, asyncRoute(async (req, res) => {
    const canvases = await listPlanningCanvases(query, req.user.id);
    const canvas = canvases.length ? await readPlanningCanvas(query, req.user.id) : emptyCanvas();
    res.json({ canvases, canvas });
  }));
  app.post(planningCanvasPath, requireAuth, ready, asyncRoute(async (req, res) => {
    const input = canvasCreate.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Проверьте данные холста." });
    const canvas = await createPlanningCanvas(query, req.user.id, input.data);
    return res.status(201).json({ canvas });
  }));
  app.patch(planningCanvasPath, requireAuth, ready, asyncRoute(async (req, res) => {
    const current = await readPlanningCanvas(query, req.user.id);
    return save(req, res, current.id || req.user.id, { legacy: true });
  }));
  app.get(`${planningCanvasPath}/:id`, requireAuth, ready, asyncRoute(async (req, res) => {
    const canvas = await readPlanningCanvas(query, req.user.id, req.params.id);
    if (!canvas.id) return res.status(404).json({ error: "Холст не найден." });
    return res.json({ canvas });
  }));
  app.patch(`${planningCanvasPath}/:id`, requireAuth, ready, asyncRoute((req, res) => save(req, res, req.params.id)));
  app.delete(`${planningCanvasPath}/:id`, requireAuth, ready, asyncRoute(async (req, res) => {
    const input = canvasDelete.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Проверьте ревизию холста." });
    if (await deletePlanningCanvas(query, req.user.id, req.params.id, input.data.revision)) return res.status(204).end();
    return conflict(res, req.user.id, req.params.id);
  }));
}
