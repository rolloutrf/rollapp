import { createRateLimit } from "../runtime/rate-limit.js";
import { fetchPublicImage } from "./metadata-fetch.js";

export function registerPublicPreviewImage(app, path, {
  sourceFor,
  fetchImage = fetchPublicImage,
  allowRedirect,
}) {
  const recentImages = new Map();
  const pending = new Map();
  const ttl = 60 * 60 * 1000;
  const limitMisses = createRateLimit({ windowMs: 60_000, max: 180 });
  const fetchOptions = {
    timeoutMs: 5000,
    maxBytes: 256_000,
    maxRedirects: allowRedirect ? 2 : 0,
    ...(allowRedirect && { allowRedirect }),
  };

  app.get(path, (req, res, next) => {
    const source = sourceFor(req.params.key);
    if (!source) return res.sendStatus(404);
    res.locals.previewImageSource = source;
    if (recentImages.get(source)?.expiresAt > Date.now() || pending.has(source)) return next();
    return limitMisses(req, res, next);
  }, async (_req, res) => {
    const source = res.locals.previewImageSource;
    let image = recentImages.get(source);
    if (!image || image.expiresAt <= Date.now()) {
      if (!pending.has(source)) {
        if (pending.size >= 32) return res.set("Cache-Control", "no-store").sendStatus(503);
        pending.set(source, fetchImage(source, fetchOptions).then(({ body, mimeType }) => {
          const entry = { body, mimeType, expiresAt: Date.now() + ttl };
          recentImages.delete(source);
          recentImages.set(source, entry);
          if (recentImages.size > 128) recentImages.delete(recentImages.keys().next().value);
          return entry;
        }).finally(() => pending.delete(source)));
      }
      try {
        image = await pending.get(source);
      } catch {
        return res.set("Cache-Control", "no-store").sendStatus(502);
      }
    }
    return res.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
      .type(image.mimeType).send(image.body);
  });
}
