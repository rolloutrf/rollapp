import { readContactMarkings } from "./contact-markings.js";
import { activeContacts } from "./contacts.js";
import { canViewFacebookContactGraph, readFacebookContactGraph } from "./facebook-graph.js";
import { loadReviewedFacebookNonPersonProfiles } from "./facebook-non-person.js";

export async function readContactsExport(client, user) {
  await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const { rows } = await client.query(
    `SELECT contact.contact_id, contact.name, contact.company, contact.role, contact.category,
            contact.status, contact.avatar_url, contact.links_json, contact.notes, contact.updated_at,
            EXISTS (SELECT 1 FROM contact_favorites AS favorite
                     WHERE favorite.user_id=contact.user_id AND favorite.contact_id=contact.contact_id) AS favorite,
            CASE WHEN image.id IS NOT NULL THEN contact.avatar_url END AS "graphAvatarUrl"
       FROM contact_overrides AS contact
       LEFT JOIN wish_images AS image
         ON contact.avatar_url='/api/media/' || image.id AND image.user_id=contact.user_id
      WHERE contact.user_id=$1 AND contact.deleted_at IS NULL
      ORDER BY contact.source_order ASC NULLS FIRST, contact.updated_at DESC, contact.contact_id`,
    [user.id],
  );

  const hasImportedGraph = canViewFacebookContactGraph(user);
  const reviewedNonPersonProfiles = hasImportedGraph ? await loadReviewedFacebookNonPersonProfiles() : undefined;
  const markings = hasImportedGraph ? await readContactMarkings(client.query.bind(client)) : null;
  const favorites = new Set(rows.filter(row => row.favorite).map(row => row.contact_id));
  const contacts = activeContacts(rows, reviewedNonPersonProfiles).map(({ deletedAt, ...contact }) => ({
    ...contact, favorite: favorites.has(contact.id),
    ...(markings && { marking: markings.get(contact.id) }),
  }));

  let graph = null;
  if (hasImportedGraph) {
    const contactRows = rows.map(row => ({ ...row, avatar_url: row.graphAvatarUrl }));
    const snapshot = await readFacebookContactGraph(client, user.id, { contactRows, reviewedNonPersonProfiles });
    if (!snapshot) return null;
    graph = {
      ...(snapshot.ownerId != null && { ownerId: snapshot.ownerId }),
      nodes: snapshot.nodes.map(({ id, contactId, name, url, degree, mutual, marking }) => ({
        id, contactId: contactId ?? null, name, url: url ?? null, degree,
        ...(mutual != null && { mutual }),
        ...(marking !== undefined && { marking }),
      })),
      links: snapshot.links,
    };
  }
  return { format: "rollapp-contacts-export", version: 1, exportedAt: new Date().toISOString(), contacts, graph };
}

export function registerContactsExport(app, { requireAuth, requireSphereReadAccess, asyncRoute, transaction }) {
  app.get("/api/contacts/export", requireAuth, requireSphereReadAccess("career", "contacts"), asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (req.sphereViewer.id !== req.user.id) {
      return res.status(403).json({ error: "Выгрузка доступна только владельцу контактов.", code: "SPHERE_READ_ONLY" });
    }
    const snapshot = await transaction(client => readContactsExport(client, req.user));
    if (!snapshot) {
      return res.status(404).json({ error: "Не удалось выгрузить контакты: данные графа ещё не импортированы.", code: "FB_GRAPH_NOT_IMPORTED" });
    }
    res.attachment("rollapp-contacts.json");
    return res.json(snapshot);
  }));
}
