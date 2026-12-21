import { z } from "zod";

const pageSize = 48;
const pageQuery = z.strictObject({ after: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).optional() });

// The public projection in users stays in sync even for Disk-backed profiles.
function participant(row) {
  return { id: row.id, name: row.name, username: row.username, avatarUrl: row.avatar_url };
}

export function registerRealityRoute(app, { query, asyncRoute }) {
  app.get("/api/reality", asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    res.vary("Cookie");
    const parsed = pageQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: "Некорректные параметры списка друзей" });
    if (!req.user) return res.json({ viewer: null, friends: [], next: null });

    const { rows } = await query(
      `SELECT u.id,u.name,u.username,u.avatar_url
       FROM follows outgoing
       JOIN follows incoming ON incoming.follower_id=outgoing.following_id AND incoming.following_id=$1
       JOIN users u ON u.id=outgoing.following_id
       WHERE outgoing.follower_id=$1 AND outgoing.following_id<>$1
         AND ($2::text IS NULL OR outgoing.following_id>$2)
       ORDER BY outgoing.following_id LIMIT $3`,
      [req.user.id, parsed.data.after ?? null, pageSize + 1],
    );
    const friends = rows.slice(0, pageSize).map(participant);
    return res.json({
      viewer: participant(req.user),
      friends,
      next: rows.length > pageSize ? friends.at(-1).id : null,
    });
  }));
}
