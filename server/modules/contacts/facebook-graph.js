// The imported snapshot is tied to its original owner's immutable account ID.
const facebookGraphOwnerId = "bbd4e87d-520b-44c7-8091-d453c771bdbb";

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
        `SELECT node_key AS id, name, url, mutual, degree, community, to_jsonb(node)->>'photo_url' AS "photoUrl"
           FROM fb_graph_nodes AS node
          ORDER BY degree DESC, name, node_key`,
      );
      const links = await client.query("SELECT source_key AS source, target_key AS target FROM fb_graph_edges");
      const meta = await client.query("SELECT key, value FROM fb_graph_meta");
      return { nodes: nodes.rows, links: links.rows, meta: Object.fromEntries(meta.rows.map(({ key, value }) => [key, value])) };
    });

    if (!graph) {
      return res.status(404).json({ error: "Данные графа ещё не импортированы в базу", code: "FB_GRAPH_NOT_IMPORTED" });
    }
    return res.json(graph);
  }));
}
