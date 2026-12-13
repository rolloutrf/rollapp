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

export function canViewFacebookContactGraph(user) {
  return user?.id === facebookGraphOwnerId;
}

export function registerFacebookContactGraph(app, { asyncRoute, requireAuth, requirePrivateSphereOwner, transaction }) {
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
      const meta = await client.query("SELECT key, value FROM fb_graph_meta");
      return excludeFacebookGroups({ nodes: nodes.rows, links: links.rows, meta: Object.fromEntries(meta.rows.map(({ key, value }) => [key, value])) });
    });

    if (!graph) {
      return res.status(404).json({ error: "Данные графа ещё не импортированы в базу", code: "FB_GRAPH_NOT_IMPORTED" });
    }
    return res.json(graph);
  }));
}
