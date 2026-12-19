import { randomUUID } from "node:crypto";
import { z } from "zod";
import { activeContacts, contactAvatarPath } from "./contacts.js";
import { canViewFacebookContactGraph } from "./facebook-graph.js";
import { loadReviewedFacebookNonPersonProfiles } from "./facebook-non-person.js";
import { createPlanningCanvas, deletePlanningCanvas, listPlanningCanvases, readPlanningCanvas, savePlanningCanvas } from "../planning/planning-canvas.js";
import { isSphereEnabled } from "../../../shared/modules/profile/profile-spheres.js";

const id = z.string().min(1).max(160).regex(/^[^\x00-\x1f]+$/);
const coordinate = z.number().min(-100000).max(100000);
const node = z.object({ id, x: coordinate, y: coordinate }).strict();
const link = z.object({
  from: id, to: id, label: z.string().trim().max(60).regex(/^[^\x00-\x1f]*$/),
  direction: z.enum(["none", "forward", "reverse", "both"]),
  color: z.enum(["neutral", "amber", "blue", "green", "rose"]),
}).strict();

export const contactCanvasDocument = z.object({
  nodes: z.array(node).max(1500), links: z.array(link).max(3000),
}).strict().refine(({ nodes, links }) => {
  const ids = new Set(nodes.map(n => n.id));
  const pairs = new Set();
  if (ids.size !== nodes.length) return false;
  for (const { from, to } of links) {
    const key = JSON.stringify([from, to].sort());
    if (!ids.has(from) || !ids.has(to) || from === to || pairs.has(key)) return false;
    pairs.add(key);
  }
  return true;
});
const create = z.object({ title: z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f]+$/) }).strict();
const version = z.object({ revision: z.number().int().positive().max(2147483646) }).strict();
const update = version.extend({ title: create.shape.title.optional(), document: contactCanvasDocument.optional() })
  .refine(data => data.title !== undefined || data.document !== undefined);

export function visibleDocument(document, contacts) {
  const ids = new Set(contacts.map(c => c.id));
  return {
    nodes: document.nodes.filter(n => ids.has(n.id)),
    links: document.links.filter(l => ids.has(l.from) && ids.has(l.to)),
  };
}

export function registerContactCanvases(app, { requireAuth, requirePrivateSphereOwner, asyncRoute, query, canvasAvailable }) {
  const path = "/api/contacts/canvases";
  const guards = [requireAuth, requirePrivateSphereOwner, (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!isSphereEnabled(req.user, "career")) return res.sendStatus(403);
    if (!canvasAvailable()) return res.status(503).json({ error: "Хранилище холстов недоступно." });
    next();
  }];
  async function resolveContacts(user, document) {
    if (!document.nodes.length) return [];
    const { rows } = await query(`SELECT contact_id,name,company,role,links_json,avatar_url,updated_at
      FROM contact_overrides WHERE user_id=$1 AND deleted_at IS NULL AND contact_id=ANY($2::text[])`,
    [user.id, document.nodes.map(n => n.id)]);
    const excluded = canViewFacebookContactGraph(user) ? await loadReviewedFacebookNonPersonProfiles() : undefined;
    return activeContacts(rows, excluded).map(c => ({
      id: c.id, name: c.name, company: c.company, role: c.role, avatarUrl: contactAvatarPath(c),
    }));
  }
  const missing = res => res.status(404).json({ error: "Холст не найден." });
  const conflict = res => res.status(409).json({ error: "Холст изменён или удалён. Откройте его заново." });
  app.get(path, ...guards, asyncRoute(async (req, res) => {
    res.json({ canvases: await listPlanningCanvases(query, req.user.id, "contacts") });
  }));
  app.post(path, ...guards, asyncRoute(async (req, res) => {
    const input = create.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Проверьте название холста." });
    const canvas = await createPlanningCanvas(query, req.user.id, {
      title: input.data.title, document: { nodes: [], links: [] },
    }, `contacts:${randomUUID()}`);
    res.status(201).json({ canvas, contacts: [] });
  }));
  const item = path + "/:id";
  app.get(item, ...guards, asyncRoute(async (req, res) => {
    const canvas = await readPlanningCanvas(query, req.user.id, req.params.id, "contacts");
    if (!canvas.id) return missing(res);
    const contacts = await resolveContacts(req.user, canvas.document);
    res.json({ canvas: { ...canvas, document: visibleDocument(canvas.document, contacts) }, contacts });
  }));
  app.patch(item, ...guards, asyncRoute(async (req, res) => {
    const input = update.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Проверьте название, точки и связи холста." });
    const { document } = input.data;
    if (document && (await resolveContacts(req.user, document)).length !== document.nodes.length) {
      return res.status(409).json({ error: "Один из контактов недоступен. Откройте холст заново." });
    }
    const canvas = await savePlanningCanvas(query, req.user.id, input.data, req.params.id, "contacts");
    if (!canvas) return conflict(res);
    res.json({ revision: canvas.revision, title: canvas.title });
  }));
  app.delete(item, ...guards, asyncRoute(async (req, res) => {
    const input = version.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Проверьте версию холста." });
    if (!await deletePlanningCanvas(query, req.user.id, req.params.id, input.data.revision, "contacts")) return conflict(res);
    res.status(204).end();
  }));
}
