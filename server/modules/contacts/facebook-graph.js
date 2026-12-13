import { randomUUID } from "node:crypto";
import { z } from "zod";
import { contactUpdateSchema } from "./entry-schema.js";
import { contactFromOverride, saveContactFields } from "./contacts.js";
import { facebookProfileKey, loadFacebookGraphAvatar } from "./contact-avatars.js";
import { MetadataFetchError } from "../media-import/metadata-fetch.js";

// The imported snapshot is tied to its original owner's immutable account ID.
const facebookGraphOwnerId = "bbd4e87d-520b-44c7-8091-d453c771bdbb";

const groupLabel = /(?:^|[^\p{L}\p{N}])(?:group|группа|community|сообщество|club|клуб|fan[\s-]+page|connected\s+page)(?=$|[^\p{L}\p{N}])/iu;
const facebookGroupPath = /^\/(?:(?:groups|communities|share\/g)(?:\/|$)|groups?\.php(?:\/|$))/iu;

function hasFacebookGroupUrl(value) {
  try {
    const url = new URL(value, "https://www.facebook.com");
    const host = url.hostname;
    const isFacebook = host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com" || host === "www.fb.com";
    return isFacebook && facebookGroupPath.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

export function excludeFacebookGroups(snapshot) {
  // Older imports flatten group links into profile-style URLs and do not
  // retain an entity type. The display label is the only remaining signal.
  const people = snapshot.nodes.filter(({ url, name }) => !hasFacebookGroupUrl(url) && !groupLabel.test(name));
  if (people.length === snapshot.nodes.length) return snapshot;

  const neighbors = new Map(people.map(({ id }) => [id, new Set()]));
  const links = snapshot.links.filter(({ source, target }) => {
    const a = neighbors.get(source);
    const b = neighbors.get(target);
    if (!a || !b || source === target) return false;
    a.add(target);
    b.add(source);
    return true;
  });
  const nodes = people.map((node) => ({ ...node, degree: neighbors.get(node.id).size }));
  nodes.sort((a, b) => b.degree - a.degree);
  return {
    ...snapshot,
    nodes,
    links,
    ...(snapshot.meta && { meta: { ...snapshot.meta, nodes: String(nodes.length), edges: String(links.length) } }),
  };
}

export function reuseSavedFacebookGraphPhotos(snapshot, contactRows) {
  const photosByProfile = new Map();
  for (const row of contactRows) {
    const contact = contactFromOverride(row);
    if (!contact?.avatarUrl) continue;
    for (const { url } of contact.links) {
      const profile = facebookProfileKey(url);
      if (!profile) continue;
      if (!photosByProfile.has(profile)) photosByProfile.set(profile, new Set());
      photosByProfile.get(profile).add(contact.avatarUrl);
    }
  }
  const nodes = snapshot.nodes.map((node) => {
    if (node.photoUrl?.startsWith("/api/media/") || node.photoUrl?.startsWith("data:image/")) return node;
    const photos = photosByProfile.get(facebookProfileKey(node.url));
    if (photos?.size !== 1) return node;
    return { ...node, photoUrl: photos.values().next().value };
  });
  return { ...snapshot, nodes };
}

export function canViewFacebookContactGraph(user) {
  return user?.id === facebookGraphOwnerId;
}

export function facebookGraphAvatarPath(node) {
  return facebookProfileKey(node.url) ? `/api/contacts/fb-graph/${encodeURIComponent(node.id)}/avatar` : null;
}

const contactKeyPrefix = "contact:";
const graphContactSchema = contactUpdateSchema.extend({ contactId: z.string().max(300).nullable() });

async function graphPerson(client, id) {
  const { rows: [table] } = await client.query("SELECT to_regclass('fb_graph_nodes') AS nodes");
  if (!table.nodes) return null;
  const { rows: [person] } = await client.query("SELECT node_key AS id, name, url FROM fb_graph_nodes WHERE node_key=$1", [id]);
  return person && !hasFacebookGroupUrl(person.url) && !groupLabel.test(person.name) ? person : null;
}

export async function lookupFacebookGraphContact(client, userId, id) {
  const node = await graphPerson(client, id);
  if (!node) return null;
  const key = contactKeyPrefix + node.id;
  const { rows: [linked] } = await client.query(
    `SELECT contact.contact_id FROM fb_graph_meta AS meta
       JOIN contact_overrides AS contact ON contact.user_id=$1 AND contact.contact_id=meta.value
      WHERE meta.key=$2 AND contact.deleted_at IS NULL`,
    [userId, key],
  );
  if (linked) return { node, key, contactId: linked.contact_id };
  const profile = facebookProfileKey(node.url);
  if (!profile) return { node, key, contactId: null };
  const { rows } = await client.query(
    "SELECT contact_id, links_json FROM contact_overrides WHERE user_id=$1 AND deleted_at IS NULL",
    [userId],
  );
  const matches = rows.map(contactFromOverride).filter((contact) => contact.links.some((link) => facebookProfileKey(link?.url) === profile));
  return { node, key, contactId: matches[0]?.id ?? null, ambiguous: matches.length > 1 };
}

export function facebookGraphContactDraft(node) {
  return {
    name: node.name.slice(0, 120),
    links: facebookProfileKey(node.url) ? [{ label: "Facebook", url: node.url }] : [],
  };
}

export function registerFacebookContactGraph(app, { asyncRoute, requireAuth, requirePrivateSphereOwner, transaction, loadContact, loadAvatar = loadFacebookGraphAvatar }) {
  app.get("/api/contacts/fb-graph", requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!canViewFacebookContactGraph(req.user)) {
      return res.status(403).json({ error: "Нет доступа к графу друзей Facebook" });
    }

    const graph = await transaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const { rows: [tables] } = await client.query(
        `SELECT to_regclass('fb_graph_nodes') AS nodes, to_regclass('fb_graph_edges') AS edges,
                to_regclass('fb_graph_meta') AS meta`,
      );
      if (!tables.nodes || !tables.edges || !tables.meta) return null;

      const nodes = await client.query(
        `SELECT node_key AS id, name, url, mutual, degree, to_jsonb(node)->>'photo_url' AS "photoUrl"
           FROM fb_graph_nodes AS node
          ORDER BY degree DESC, name, node_key`,
      );
      const links = await client.query("SELECT source_key AS source, target_key AS target FROM fb_graph_edges");
      const meta = await client.query("SELECT key, value FROM fb_graph_meta WHERE key NOT LIKE 'contact:%'");
      const contacts = await client.query(
        `SELECT contact.contact_id, contact.links_json, contact.avatar_url
           FROM contact_overrides AS contact
           JOIN wish_images AS image
             ON contact.avatar_url = '/api/media/' || image.id AND image.user_id = contact.user_id
          WHERE contact.user_id=$1 AND contact.deleted_at IS NULL`,
        [req.user.id],
      );
      const visible = excludeFacebookGroups({ nodes: nodes.rows, links: links.rows, meta: Object.fromEntries(meta.rows.map(({ key, value }) => [key, value])) });
      return reuseSavedFacebookGraphPhotos(visible, contacts.rows);
    });

    if (!graph) {
      return res.status(404).json({ error: "Данные графа ещё не импортированы в базу", code: "FB_GRAPH_NOT_IMPORTED" });
    }
    return res.json({
      ...graph,
      nodes: graph.nodes.map(node => ({ ...node, avatarPath: facebookGraphAvatarPath(node) })),
    });
  }));

  app.get("/api/contacts/fb-graph/:id/avatar", requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!canViewFacebookContactGraph(req.user)) {
      return res.status(403).json({ error: "Нет доступа к графу друзей Facebook" });
    }

    const node = await transaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      return graphPerson(client, req.params.id);
    });
    if (!node || !facebookProfileKey(node.url)) return res.sendStatus(404);

    try {
      const { body, mimeType } = await loadAvatar(node);
      return res.type(mimeType).send(body);
    } catch (error) {
      // The graph and saved photos remain usable when a public profile has
      // no verified picture or its provider is unavailable.
      if (error instanceof MetadataFetchError) return res.sendStatus(404);
      throw error;
    }
  }));

  const contactPath = "/api/contacts/fb-graph/:id/contact";
  const guardContact = (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (!canViewFacebookContactGraph(req.user)) return res.status(403).json({ error: "Нет доступа к графу друзей Facebook" });
    next();
  };
  const conflictMessage = "Связь с контактом изменилась. Откройте карточку заново.";

  app.get(contactPath, requireAuth, requirePrivateSphereOwner, guardContact, asyncRoute(async (req, res) => {
    const match = await transaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      return lookupFacebookGraphContact(client, req.user.id, req.params.id);
    });
    if (!match) return res.status(404).json({ error: "Участник не найден" });
    if (match.ambiguous) return res.status(409).json({ error: "К этому профилю привязано несколько записей. Откройте нужную запись в «Контактах»." });
    if (!match.contactId) return res.json({ contact: null, draft: facebookGraphContactDraft(match.node) });
    const contact = await loadContact(req.user.id, match.contactId);
    if (!contact) return res.status(409).json({ error: conflictMessage });
    return res.json({ contact });
  }));

  app.post(contactPath, requireAuth, requirePrivateSphereOwner, guardContact, asyncRoute(async (req, res) => {
    const parsed = graphContactSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Не удалось сохранить: проверьте заполнение полей и адреса ссылок" });
    const { contactId, ...fields } = parsed.data;
    const result = await transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [contactKeyPrefix + req.user.id, req.params.id]);
      const match = await lookupFacebookGraphContact(client, req.user.id, req.params.id);
      if (!match) return { missing: true };
      if (match.ambiguous || match.contactId !== contactId) return { conflict: true };
      const id = contactId || randomUUID();
      const saved = await saveContactFields(client, req.user.id, id, fields);
      if (!saved.rowCount) return { conflict: true };
      await client.query(
        "INSERT INTO fb_graph_meta (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
        [match.key, id],
      );
      return { id };
    });
    if (result.missing) return res.status(404).json({ error: "Участник не найден" });
    if (result.conflict) return res.status(409).json({ error: conflictMessage });
    const contact = await loadContact(req.user.id, result.id);
    if (!contact) return res.status(409).json({ error: conflictMessage });
    return res.status(contactId ? 200 : 201).json({ contact });
  }));

}
