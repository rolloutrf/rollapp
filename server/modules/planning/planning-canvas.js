import { z } from "zod";
import { canvasContentSchema, emptyCanvasContent } from "../../../shared/modules/planning/planning-canvas-document.js";

export const planningCanvasSchema = `
  CREATE TABLE IF NOT EXISTS planning_canvases (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision > 0),
    document JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;
const canvasProjection = 'revision,document,updated_at AS "updatedAt"';

export async function verifyPlanningCanvasSchema(client) {
  const { rows: [{ present }] } = await client.query("SELECT to_regclass('planning_canvases') IS NOT NULL AS present");
  if (present) await client.query(`SELECT user_id,${canvasProjection} FROM planning_canvases LIMIT 0`);
  return present;
}

export async function readPlanningCanvas(query, userId) {
  const { rows: [canvas] } = await query(`SELECT ${canvasProjection} FROM planning_canvases WHERE user_id=$1`, [userId]);
  return canvas || { revision: 0, document: emptyCanvasContent(), updatedAt: null };
}

export async function savePlanningCanvas(query, userId, { revision, document }) {
  const params = [userId, revision, JSON.stringify(document)];
  const { rows: [canvas] } = await query(revision === 0
    ? `INSERT INTO planning_canvases (user_id,revision,document)
       VALUES ($1,$2::integer+1,$3::jsonb)
       ON CONFLICT (user_id) DO NOTHING RETURNING ${canvasProjection}`
    : `UPDATE planning_canvases SET document=$3::jsonb, revision=revision+1, updated_at=statement_timestamp()
       WHERE user_id=$1 AND revision=$2 RETURNING ${canvasProjection}`, params);
  return canvas;
}

const canvasPatch = z.object({
  revision: z.number().int().min(0).max(2_147_483_646),
  document: canvasContentSchema,
}).strict();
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
  app.get(planningCanvasPath, requireAuth, ready, asyncRoute(async (req, res) => {
    res.json({ canvas: await readPlanningCanvas(query, req.user.id) });
  }));
  app.patch(planningCanvasPath, requireAuth, ready, asyncRoute(async (req, res) => {
    const patch = canvasPatch.safeParse(req.body);
    if (!patch.success) return res.status(400).json({ error: "Проверьте данные холста." });
    const canvas = await savePlanningCanvas(query, req.user.id, patch.data);
    if (canvas) return res.json({ canvas });
    const current = await readPlanningCanvas(query, req.user.id);
    return res.status(409).json({ code: "CANVAS_CONFLICT", error: "Холст изменился на другом устройстве.", canvas: current });
  }));
}
