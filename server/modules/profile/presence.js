// One expiring lease per account. Any foreground device can renew it.
export function createPresence(now = Date.now) {
  const deadlines = new Map();
  const ttl = 45_000;
  let nextSweep = 0;
  return {
    touch(id) {
      const time = now();
      if (time >= nextSweep) {
        for (const [key, deadline] of deadlines) if (deadline <= time) deadlines.delete(key);
        nextSweep = time + ttl;
      }
      deadlines.set(id, time + ttl);
    },
    online(id) {
      return deadlines.get(id) > now();
    },
  };
}

export function registerPresence(app, requireAuth) {
  const presence = createPresence();
  app.post("/api/presence", requireAuth, (req, res) => {
    presence.touch(req.user.id);
    res.set("Cache-Control", "private, no-store").json({ online: true });
  });
  app.get("/api/presence/:id", requireAuth, (req, res) => {
    res.set("Cache-Control", "private, no-store").json({ online: presence.online(req.params.id) });
  });
}
