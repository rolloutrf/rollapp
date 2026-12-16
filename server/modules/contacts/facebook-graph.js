import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { contactUpdateSchema } from "./entry-schema.js";
import { contactMarkingPrefix, contactMarkingsFromMeta, originalGraphContactsKey } from "./contact-markings.js";
import { contactAvatarPath, contactFromOverride, saveContactFields } from "./contacts.js";
import { facebookProfileKey, loadFacebookGraphAvatar } from "./contact-avatars.js";
import { isFacebookGroup, isNonPersonFacebookAccount, isNonPersonFacebookContact, loadReviewedFacebookNonPersonProfiles } from "./facebook-non-person.js";
import { readVerifiedFacebookAvatars, verifiedFacebookAvatar } from "./verified-facebook-avatars.js";
import { MetadataFetchError } from "../media-import/metadata-fetch.js";

// The imported snapshot is tied to its original owner's immutable account ID.
const facebookGraphOwnerId = "bbd4e87d-520b-44c7-8091-d453c771bdbb";
const importedOwnerProfile = "u:koloskof";

export function excludeFacebookGroups(snapshot) {
  return filterFacebookGraph(snapshot, isFacebookGroup);
}

export function excludeNonPersonFacebookAccounts(snapshot, exclusions) {
  return filterFacebookGraph(snapshot, (node) => isNonPersonFacebookAccount(node, exclusions));
}

function filterFacebookGraph(snapshot, exclude) {
  // Older imports flatten group links into profile-style URLs and do not
  // retain an entity type. Use explicit URL routes, labels and reviewed IDs.
  const people = snapshot.nodes.filter((node) => !exclude(node));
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
    for (const link of contact.links) {
      const profile = facebookProfileKey(link?.url);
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
const hiddenNodePrefix = "hidden:";
const contactNodePrefix = "contact-card:";
const manualLinkPrefix = "manual-link:";
export { originalGraphContactsKey };
export const unifiedGraphContactsKey = "contact-cohort:unified";
export const facebookOwnerFriendshipsKey = "friendship:owner-roster";
const graphContactSchema = contactUpdateSchema.extend({ contactId: z.string().max(300).nullable() });
const participantId = z.string().min(1).max(400);
const manualLinkSchema = z.object({ source: participantId, target: participantId })
  .refine(({ source, target }) => source !== target);

export async function isOriginalGraphContact(query, userId, contactId) {
  if (!canViewFacebookContactGraph({ id: userId }) || !contactId) return false;
  const { rows: [table] } = await query("SELECT to_regclass('fb_graph_meta') AS meta");
  if (!table?.meta) return false;
  const { rows: [cohort] } = await query(
    "SELECT value::jsonb ? $1::text AS marked FROM fb_graph_meta WHERE key=$2",
    [contactId, originalGraphContactsKey],
  );
  return cohort?.marked === true;
}

function contactNode(contact) {
  if (!contact?.name.trim() || contact.deletedAt) return null;
  const url = contact.links.find((link) => facebookProfileKey(link?.url))?.url ?? null;
  const id = contactNodePrefix + contact.id;
  return {
    id, sourceKey: id, name: contact.name, url, degree: 0, contactId: contact.id,
    photoUrl: contact.avatarUrl.startsWith("data:image/") ? contact.avatarUrl
      : contact.avatarUrl ? contactAvatarPath(contact) : null,
  };
}

function withContactFilters(node, contact) {
  if (!contact) return node;
  const { company, category, favorite } = contact;
  return company || category || favorite ? { ...node, contactFilters: { company, category, favorite } } : node;
}

function comparableName(name) {
  const words = name.normalize("NFKC").toLocaleLowerCase("ru").replace(/ё/gu, "е").trim().split(/\s+/u);
  return words.length >= 2 && words.length <= 4 && words.every((word) => /^[\p{L}\p{M}.'’ʼ-]+$/u.test(word))
    ? words.sort().join(" ") : "";
}

function isFriendshipRoster(roster) {
  const isProfileKey = (key) => typeof key === "string" && /^(?:id:\d+|u:[a-z0-9.-]{2,60})$/u.test(key);
  return Array.isArray(roster?.ownerProfiles) && roster.ownerProfiles.length > 0
    && roster.ownerProfiles.every(isProfileKey) && Array.isArray(roster?.friends) && roster.friends.every(isProfileKey);
}

async function readOwnerFriendshipsFile(path) {
  const roster = JSON.parse(await readFile(path, "utf8"));
  if (!isFriendshipRoster(roster)) throw new Error("Invalid verified Facebook friends roster");
  return roster;
}

function uniqueNodesByProfile(nodes) {
  const nodesByProfile = new Map();
  for (const node of nodes) {
    const profile = facebookProfileKey(node.url);
    if (profile) nodesByProfile.set(profile, nodesByProfile.has(profile) ? null : node.id);
  }
  return nodesByProfile;
}

function findGraphOwner(nodesByProfile, profiles) {
  const owners = new Set(profiles.map((profile) => nodesByProfile.get(profile)).filter(Boolean));
  return owners.size === 1 ? owners.values().next().value : null;
}

function addOwnerFriendships(graph, roster) {
  if (!isFriendshipRoster(roster)) return graph;
  const nodesByProfile = uniqueNodesByProfile(graph.nodes);
  const owner = findGraphOwner(nodesByProfile, roster.ownerProfiles);
  if (owner == null) return graph;
  const neighbors = new Map(graph.nodes.map(({ id }) => [id, new Set()]));
  for (const { source, target } of graph.links) {
    if (source === target || !neighbors.has(source) || !neighbors.has(target)) continue;
    neighbors.get(source).add(target);
    neighbors.get(target).add(source);
  }

  const ownerNeighbors = neighbors.get(owner);
  const newLinks = [];
  for (const profile of roster.friends) {
    const friend = nodesByProfile.get(profile);
    if (!friend || friend === owner || ownerNeighbors.has(friend)) continue;
    ownerNeighbors.add(friend);
    neighbors.get(friend).add(owner);
    newLinks.push({ source: owner, target: friend });
  }
  if (!newLinks.length) return graph;

  const changed = new Set([owner, ...newLinks.map(({ target }) => target)]);
  const links = [...graph.links, ...newLinks];
  const nodes = graph.nodes.map((node) => changed.has(node.id) ? { ...node, degree: neighbors.get(node.id).size } : node);
  return {
    ...graph,
    nodes,
    links,
    ...(graph.meta && { meta: { ...graph.meta, edges: String(links.length) } }),
  };
}

export function includeFacebookGraphContacts(snapshot, contactRows, exclusions, associations = [], ownerFriendships, reviewedNonPersonProfiles) {
  const keyOf = (node) => node.sourceKey ?? node.id;
  const importedKeys = new Set(snapshot.nodes.map(keyOf));
  const importedProfiles = new Set(snapshot.nodes.map(({ url }) => facebookProfileKey(url)).filter(Boolean));
  const importedNames = new Set(snapshot.nodes.map(({ name }) => comparableName(name)).filter(Boolean));
  const contactByNode = new Map(associations.map(({ key, contactId }) => [key, contactId]));
  const linkedContacts = new Set(associations.filter(({ key }) => importedKeys.has(key)).map(({ contactId }) => contactId));
  const contacts = contactRows.flatMap((row) => {
    const contact = contactFromOverride(row);
    return contact && !contact.deletedAt && !isNonPersonFacebookContact(contact, reviewedNonPersonProfiles)
      ? [{ ...contact, favorite: row.favorite === true }] : [];
  });
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const contactsByProfile = new Map();
  for (const contact of contacts) {
    for (const link of contact.links) {
      const profile = facebookProfileKey(link?.url);
      if (!profile) continue;
      const match = contactsByProfile.get(profile);
      if (match !== contact) contactsByProfile.set(profile, match === undefined ? contact : null);
    }
  }
  const representedNames = new Set(importedNames);
  const candidates = [];
  const visible = excludeNonPersonFacebookAccounts(snapshot, new Set([...(exclusions || []), ...(reviewedNonPersonProfiles || [])]));
  const graph = reuseSavedFacebookGraphPhotos(visible, contactRows);
  graph.nodes = graph.nodes.map((node) => {
    const mapped = contactByNode.get(keyOf(node));
    const contact = mapped ? contactsById.get(mapped) : contactsByProfile.get(facebookProfileKey(node.url));
    return withContactFilters(node, contact);
  });
  const additions = [];
  const pendingContacts = [];
  for (const contact of contacts) {
    const node = contactNode(contact);
    if (!node || isNonPersonFacebookAccount(node)) continue;
    const name = comparableName(contact.name);
    const profiles = contact.links.map((link) => facebookProfileKey(link?.url)).filter(Boolean);
    if (exclusions?.has(node.id) || linkedContacts.has(contact.id) || profiles.some((profile) => importedProfiles.has(profile))) {
      if (name) representedNames.add(name);
      continue;
    }
    candidates.push({ node: withContactFilters(node, contact), name, profiles });
  }
  // A card with a profile link or photo is the first one offered for a name
  // shared by several cards. Keep the other card separate until it is reviewed.
  candidates.sort((a, b) => Number(Boolean(b.node.url)) - Number(Boolean(a.node.url))
    || Number(Boolean(b.node.photoUrl)) - Number(Boolean(a.node.photoUrl)) || a.node.id.localeCompare(b.node.id));
  const addedProfiles = new Set();
  for (const { node, name, profiles } of candidates) {
    if (representedNames.has(name) || profiles.some((profile) => addedProfiles.has(profile))) {
      pendingContacts.push(node.contactId);
      continue;
    }
    if (name) representedNames.add(name);
    for (const profile of profiles) addedProfiles.add(profile);
    additions.push(node);
  }
  if (!additions.length) return { graph: addOwnerFriendships(graph, ownerFriendships), pendingContacts, addedContacts: 0 };
  const nodes = [...graph.nodes, ...additions];
  return {
    graph: addOwnerFriendships({ ...graph, nodes, ...(graph.meta && { meta: { ...graph.meta, nodes: String(nodes.length) } }) }, ownerFriendships),
    pendingContacts,
    addedContacts: additions.length,
  };
}

// The address book is the membership source once the imported profiles have
// their own cards. An excluded relationship never removes a saved card.
export function projectFacebookGraphContacts(snapshot, contactRows, exclusions, associations = [], ownerFriendships, reviewedNonPersonProfiles) {
  const cards = contactRows.flatMap(row => {
    const contact = contactFromOverride(row);
    if (!contact || isNonPersonFacebookContact(contact, reviewedNonPersonProfiles)) return [];
    const node = contactNode(contact);
    return node ? [{ contact: { ...contact, favorite: row.favorite === true }, node }] : [];
  });
  const cardsById = new Map(cards.map(card => [card.contact.id, card]));
  const cardsByProfile = new Map();
  for (const card of cards) {
    for (const link of card.contact.links) {
      const profile = facebookProfileKey(link?.url);
      if (!profile) continue;
      const previous = cardsByProfile.get(profile);
      if (previous !== card) cardsByProfile.set(profile, previous === undefined ? card : null);
    }
  }
  const mappedIds = new Map(associations.map(({ key, contactId }) => [key, contactId]));
  const visible = excludeNonPersonFacebookAccounts(snapshot, new Set([...(exclusions || []), ...(reviewedNonPersonProfiles || [])]));
  const importedByContact = new Map();
  const projectedIds = new Map();
  for (const source of visible.nodes) {
    const mappedId = mappedIds.get(source.sourceKey ?? source.id);
    const card = mappedId ? cardsById.get(mappedId) : cardsByProfile.get(facebookProfileKey(source.url));
    if (!card) continue;
    const { contact, node } = card;
    if (!importedByContact.has(contact.id)) {
      importedByContact.set(contact.id, {
        ...source, contactId: contact.id, name: contact.name, photoUrl: node.photoUrl || source.photoUrl,
      });
    }
    projectedIds.set(source.id, importedByContact.get(contact.id).id);
  }

  const nodes = cards.map(({ contact, node }) => withContactFilters({
    ...(importedByContact.get(contact.id) || node), degree: 0,
  }, contact));
  const seen = new Map(nodes.map(node => [node.id, new Set()]));
  const links = [];
  for (const edge of visible.links) {
    const source = projectedIds.get(edge.source);
    const target = projectedIds.get(edge.target);
    if (!source || !target || source === target || seen.get(source).has(target)) continue;
    seen.get(source).add(target);
    seen.get(target).add(source);
    links.push({ source, target });
  }
  for (const node of nodes) node.degree = seen.get(node.id).size;
  const ownerId = findGraphOwner(uniqueNodesByProfile(nodes), isFriendshipRoster(ownerFriendships)
    ? ownerFriendships.ownerProfiles : [importedOwnerProfile]);
  return addOwnerFriendships({
    ...snapshot, nodes, links, ...(ownerId != null && { ownerId }),
    ...(snapshot.meta && { meta: { ...snapshot.meta, nodes: String(nodes.length), edges: String(links.length) } }),
  }, ownerFriendships);
}

async function graphPerson(client, userId, id, { includeHidden = false } = {}) {
  const { rows: [table] } = await client.query("SELECT to_regclass('fb_graph_nodes') AS nodes");
  if (!table.nodes) return null;
  if (id.startsWith(contactNodePrefix)) {
    const { rows: [contact] } = await client.query(
      `SELECT contact_id, name, links_json FROM contact_overrides
        WHERE user_id=$1 AND contact_id=$2 AND deleted_at IS NULL
          AND ($3::boolean OR NOT EXISTS (SELECT 1 FROM fb_graph_meta WHERE key=$4))`,
      [userId, id.slice(contactNodePrefix.length), includeHidden, hiddenNodePrefix + id],
    );
    return contactNode(contactFromOverride(contact));
  }
  const { rows: [person] } = await client.query(
    `SELECT node_key AS id, name, url FROM fb_graph_nodes WHERE node_key=$1
       AND ($2::boolean OR NOT EXISTS (SELECT 1 FROM fb_graph_meta WHERE key=$3))`,
    [id, includeHidden, hiddenNodePrefix + id],
  );
  return person && !isNonPersonFacebookAccount(person) ? person : null;
}

export async function lookupFacebookGraphContact(client, userId, id) {
  const node = await graphPerson(client, userId, id);
  if (!node) return null;
  if (node.contactId) return { node, key: null, contactId: node.contactId };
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

function manualLinkReference(node) {
  return node.contactId ? contactNodePrefix + node.contactId : `graph:${node.sourceKey ?? node.id}`;
}

export function withManualFacebookGraphLinks(graph, metadata, userId) {
  const prefix = `${manualLinkPrefix}${userId}:`;
  const rows = metadata.filter(({ key }) => key.startsWith(prefix));
  if (!rows.length || !canViewFacebookContactGraph({ id: userId })) return graph;

  const nodes = new Map();
  const neighbors = new Map();
  for (const node of graph.nodes) {
    nodes.set(manualLinkReference(node), node.id);
    // An imported participant can later receive an address-book card.
    nodes.set(`graph:${node.sourceKey ?? node.id}`, node.id);
    neighbors.set(node.id, new Set());
  }
  for (const { source, target } of graph.links) {
    neighbors.get(source)?.add(target);
    neighbors.get(target)?.add(source);
  }
  const added = [];
  const changed = new Set();
  for (const { value } of rows) {
    let pair;
    try { pair = JSON.parse(value); } catch { continue; }
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const source = nodes.get(pair[0]);
    const target = nodes.get(pair[1]);
    if (source == null || target == null || source === target || neighbors.get(source).has(target)) continue;
    neighbors.get(source).add(target);
    neighbors.get(target).add(source);
    changed.add(source);
    changed.add(target);
    added.push({ source, target, kind: "manual" });
  }
  if (!added.length) return graph;
  const links = [...graph.links, ...added];
  return {
    ...graph, links,
    nodes: graph.nodes.map(node => changed.has(node.id) ? { ...node, degree: neighbors.get(node.id).size } : node),
    ...(graph.meta && { meta: { ...graph.meta, edges: String(links.length) } }),
  };
}

export async function addFacebookGraphLink(client, userId, { source, target }, reviewedNonPersonProfiles) {
  if (!canViewFacebookContactGraph({ id: userId }) || source === target) return null;
  const graph = await readFacebookContactGraph(client, userId, { reviewedNonPersonProfiles });
  const from = graph?.nodes.find(node => node.id === source);
  const to = graph?.nodes.find(node => node.id === target);
  if (!from || !to || from === to) return null;
  const existing = graph.links.find(edge => (edge.source === source && edge.target === target)
    || (edge.source === target && edge.target === source));
  if (existing) return existing;

  const pair = JSON.stringify([manualLinkReference(from), manualLinkReference(to)].sort());
  const key = `${manualLinkPrefix}${userId}:${createHash("sha256").update(pair).digest("hex")}`;
  await client.query("INSERT INTO fb_graph_meta (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING", [key, pair]);
  return { source, target, kind: "manual" };
}

export async function readFacebookContactGraph(client, userId, {
  contactRows, reviewedNonPersonProfiles, ownerFriendshipsFile = process.env.ROLLAPP_FACEBOOK_OWNER_FRIENDSHIPS_FILE,
} = {}) {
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
  const meta = await client.query("SELECT key, value FROM fb_graph_meta");
  const hiddenIds = new Set();
  const associations = [];
  const publicMeta = [];
  let ownerFriendships;
  let useContactRoster = false;
  for (const { key, value } of meta.rows) {
    if (key.startsWith(hiddenNodePrefix)) hiddenIds.add(key.slice(hiddenNodePrefix.length));
    else if (key.startsWith(contactKeyPrefix)) associations.push({ key: key.slice(contactKeyPrefix.length), contactId: value });
    else if (key === facebookOwnerFriendshipsKey) {
      try {
        const roster = JSON.parse(value);
        if (isFriendshipRoster(roster)) ownerFriendships = roster;
      }
      catch { /* Invalid roster data must never create connections. */ }
    } else if (key === unifiedGraphContactsKey) useContactRoster = value === userId;
    else if (key !== originalGraphContactsKey && !key.startsWith(contactMarkingPrefix) && !key.startsWith(manualLinkPrefix)) publicMeta.push([key, value]);
  }
  if (!ownerFriendships && ownerFriendshipsFile && canViewFacebookContactGraph({ id: userId })) {
    ownerFriendships = await readOwnerFriendshipsFile(ownerFriendshipsFile);
  }
  const contacts = contactRows ?? (await client.query(
    `SELECT contact.contact_id, contact.name, contact.company, contact.category, contact.links_json, contact.updated_at,
            EXISTS (SELECT 1 FROM contact_favorites AS favorite
                     WHERE favorite.user_id = contact.user_id AND favorite.contact_id = contact.contact_id) AS favorite,
            CASE WHEN image.id IS NOT NULL THEN contact.avatar_url END AS avatar_url
       FROM contact_overrides AS contact
       LEFT JOIN wish_images AS image
         ON contact.avatar_url = '/api/media/' || image.id AND image.user_id = contact.user_id
      WHERE contact.user_id=$1 AND contact.deleted_at IS NULL`,
    [userId],
  )).rows;
  const snapshot = { nodes: nodes.rows, links: links.rows, meta: Object.fromEntries(publicMeta) };
  const baseGraph = useContactRoster
    ? projectFacebookGraphContacts(snapshot, contacts, hiddenIds, associations, ownerFriendships, reviewedNonPersonProfiles)
    : includeFacebookGraphContacts(snapshot, contacts, hiddenIds, associations, ownerFriendships, reviewedNonPersonProfiles).graph;
  const graph = withManualFacebookGraphLinks(baseGraph, meta.rows, userId);
  const markings = contactMarkingsFromMeta(meta.rows);
  return {
    ...graph,
    nodes: graph.nodes.map(node => node.contactId ? { ...node, marking: markings.get(node.contactId) } : node),
  };
}

export function registerFacebookContactGraph(app, { asyncRoute, requireAuth, requirePrivateSphereOwner, transaction, loadContact, loadAvatar = loadFacebookGraphAvatar }) {
  app.get("/api/contacts/fb-graph", requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!canViewFacebookContactGraph(req.user)) {
      return res.status(403).json({ error: "Нет доступа к графу друзей Facebook" });
    }

    const reviewedNonPersonProfiles = await loadReviewedFacebookNonPersonProfiles();
    const graph = await transaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      return readFacebookContactGraph(client, req.user.id, { reviewedNonPersonProfiles });
    });

    if (!graph) {
      return res.status(404).json({ error: "Данные графа ещё не импортированы в базу", code: "FB_GRAPH_NOT_IMPORTED" });
    }
    const photos = await readVerifiedFacebookAvatars();
    return res.json({
      ...graph,
      nodes: graph.nodes.map(node => {
        const hasCachedContactPhoto = node.contactId && verifiedFacebookAvatar(photos, node.url);
        const avatarPath = hasCachedContactPhoto ? `/api/contacts/${encodeURIComponent(node.contactId)}/avatar` : facebookGraphAvatarPath(node);
        return { ...node, avatarPath };
      }),
    });
  }));

  app.get("/api/contacts/fb-graph/:id/avatar", requireAuth, requirePrivateSphereOwner, asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!canViewFacebookContactGraph(req.user)) {
      return res.status(403).json({ error: "Нет доступа к графу друзей Facebook" });
    }

    const node = await transaction(async (client) => {
      await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      return graphPerson(client, req.user.id, req.params.id);
    });
    if (!node || !facebookProfileKey(node.url)) return res.sendStatus(404);

    try {
      const photos = await readVerifiedFacebookAvatars();
      const { body, mimeType } = verifiedFacebookAvatar(photos, node.url) ?? await loadAvatar(node);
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
  const lockGraphContact = (client, userId, id) => client.query(
    "SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))",
    [contactKeyPrefix + userId, id],
  );

  app.post("/api/contacts/fb-graph/links", requireAuth, requirePrivateSphereOwner, guardContact, asyncRoute(async (req, res) => {
    const parsed = manualLinkSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Выберите двух разных участников" });
    const reviewedNonPersonProfiles = await loadReviewedFacebookNonPersonProfiles();
    const link = await transaction((client) => addFacebookGraphLink(client, req.user.id, parsed.data, reviewedNonPersonProfiles));
    if (!link) return res.status(404).json({ error: "Участник не найден в графе" });
    return res.json({ link });
  }));

  app.delete("/api/contacts/fb-graph/:id", requireAuth, requirePrivateSphereOwner, guardContact, asyncRoute(async (req, res) => {
    const { id } = req.params;
    const hidden = await transaction(async (client) => {
      await lockGraphContact(client, req.user.id, id);
      const node = await graphPerson(client, req.user.id, id, { includeHidden: true });
      if (!node) return false;
      await client.query(
        "INSERT INTO fb_graph_meta (key,value) VALUES ($1,'1') ON CONFLICT (key) DO NOTHING",
        [hiddenNodePrefix + node.id],
      );
      return true;
    });
    if (!hidden) return res.status(404).json({ error: "Участник не найден" });
    return res.json({ deleted: true });
  }));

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
      await lockGraphContact(client, req.user.id, req.params.id);
      const match = await lookupFacebookGraphContact(client, req.user.id, req.params.id);
      if (!match) return { missing: true };
      if (match.ambiguous || match.contactId !== contactId) return { conflict: true };
      const id = contactId || randomUUID();
      const saved = await saveContactFields(client, req.user.id, id, fields);
      if (!saved.rowCount) return { conflict: true };
      if (match.key) {
        await client.query(
          "INSERT INTO fb_graph_meta (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
          [match.key, id],
        );
      }
      return { id };
    });
    if (result.missing) return res.status(404).json({ error: "Участник не найден" });
    if (result.conflict) return res.status(409).json({ error: conflictMessage });
    const contact = await loadContact(req.user.id, result.id);
    if (!contact) return res.status(409).json({ error: conflictMessage });
    return res.status(contactId ? 200 : 201).json({ contact });
  }));

}
