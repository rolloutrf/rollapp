import { z } from "zod";
import { WISHLIST_SPACE_IDS } from "../../../shared/modules/wishlist/wishlist-business.js";
import { describePlaceListing } from "../../../shared/modules/catalog-marketplace/place-listing-description.js";

const spacesSql = WISHLIST_SPACE_IDS.map(id => `'${id}'`).join(",");
// Explicit additive migration only; never invoked by runtime startup.
export const placeListingsSchema = `
CREATE TABLE IF NOT EXISTS place_listings (
 id TEXT PRIMARY KEY,
 space TEXT NOT NULL CHECK (space IN (${spacesSql})),
 slug TEXT NOT NULL,
 name VARCHAR(160) NOT NULL,
 category VARCHAR(60) NOT NULL DEFAULT '',
 category_label VARCHAR(120) NOT NULL DEFAULT '',
 subcategory VARCHAR(120) NOT NULL DEFAULT '',
 description VARCHAR(1000) NOT NULL DEFAULT '',
 addresses JSONB NOT NULL DEFAULT '[]',
 links JSONB NOT NULL DEFAULT '[]',
 source VARCHAR(40) NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(space, slug)
);
CREATE TABLE IF NOT EXISTS place_waitlist (
 place_id TEXT NOT NULL REFERENCES place_listings(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(place_id, user_id)
);
`;
export const placeListingsSpaceConstraints = `
ALTER TABLE place_listings DROP CONSTRAINT IF EXISTS place_listings_space_check;
ALTER TABLE place_listings ADD CONSTRAINT place_listings_space_check
 CHECK (space IN (${spacesSql}));
`;
export const spaceSchema = z.enum(WISHLIST_SPACE_IDS);
export const waitBodySchema = z.object({ waiting: z.boolean() }).strict();
const fail = (res, status, error) => res.status(status).json({ error });

const finiteNumber = value => {
 if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
 const number = Number(value);
 return Number.isFinite(number) ? number : null;
};

const yandexPhotoUrl = value => {
 if (typeof value !== "string" || !value) return "";
 try {
  const url = new URL(value);
  return url.protocol === "https:" && url.hostname === "avatars.mds.yandex.net" ? url.href : "";
 } catch { return ""; }
};

const scoutPhotoUrl = value => {
 if (typeof value !== "string" || !value) return "";
 try {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  const officialStorage = ["scouts.storage.yandexcloud.net", "cdn.thescouts.ru", "33a50f66-scouts.s3.twcstorage.ru"].includes(host)
    || (host === "s3.twcstorage.ru" && url.pathname.startsWith("/33a50f66-scouts/"));
  return url.protocol === "https:" && officialStorage
    && !url.pathname.toLowerCase().endsWith(".heic") ? url.href : "";
 } catch { return ""; }
};

const scoutPageUrl = value => {
 if (typeof value !== "string" || !value) return "";
 try {
  const url = new URL(value);
  return url.protocol === "https:" && ["thescouts.ru", "www.thescouts.ru"].includes(url.hostname)
    && /^\/place\/[^/]+\/?$/u.test(url.pathname) ? url.href : "";
 } catch { return ""; }
};

const yandexCoordinates = value => {
 if (!Array.isArray(value) || value.length < 2) return null;
 const longitude = finiteNumber(value[0]);
 const latitude = finiteNumber(value[1]);
 return longitude !== null && longitude >= -180 && longitude <= 180
   && latitude !== null && latitude >= -90 && latitude <= 90
   ? [longitude, latitude]
   : null;
};

export function projectPlaceListing(row) {
 const rawLinks = Array.isArray(row?.links) ? row.links : [];
 const links = rawLinks
   .filter(link => link && typeof link.url === "string" && link.url)
   .map(link => ({ type: typeof link.type === "string" ? link.type : "", url: link.url }));
 const source = rawLinks.find(link => link?.type === "yandex-maps" && typeof link.url === "string" && link.url) || null;
 const scoutSources = rawLinks.filter(link => link?.type === "the-scouts" && scoutPageUrl(link.url));
 const phones = Array.isArray(source?.phones) ? source.phones.filter(phone => typeof phone === "string" && phone) : [];
 const urls = Array.isArray(source?.urls) ? source.urls.filter(url => typeof url === "string" && url) : [];
 const socialLinks = Array.isArray(source?.socialLinks)
   ? source.socialLinks.filter(link => link && typeof link.href === "string" && link.href)
     .map(link => ({ type: typeof link.type === "string" ? link.type : "", href: link.href }))
   : [];
 const photos = [...new Set([
   ...(Array.isArray(source?.photoUrls) ? source.photoUrls : []),
   source?.imageUrl,
 ].map(yandexPhotoUrl).filter(Boolean))].slice(0, 6);
 const scoutPhotos = [...new Set(scoutSources.flatMap(link => [
   ...(Array.isArray(link.photoUrls) ? link.photoUrls : []),
   link.imageUrl,
 ].map(scoutPhotoUrl).filter(Boolean)))].slice(0, 6);
 const scoutCoordinates = scoutSources.map(link => yandexCoordinates(link.coordinates)).find(Boolean) || null;
 const scoutTags = [...new Set(scoutSources.flatMap(link => Array.isArray(link.tags) ? link.tags : [])
   .filter(value => typeof value === "string" && value))];
 const scoutAddresses = [...new Set(scoutSources.map(link => typeof link.address === "string" ? link.address : "").filter(Boolean))];
 return {
   ...row,
   description: describePlaceListing(row),
   addresses: Array.isArray(row?.addresses) ? row.addresses : [],
   links,
   imageUrl: photos[0] || scoutPhotos[0] || "",
   yandex: source ? {
     id: typeof source.id === "string" ? source.id : "",
     url: source.url,
     galleryUrl: `${source.url.replace(/\/?$/, "/")}gallery/`,
     title: typeof source.title === "string" ? source.title : "",
     address: typeof source.address === "string" ? source.address : "",
     coordinates: yandexCoordinates(source.coordinates),
     categories: Array.isArray(source.categories) ? source.categories.filter(value => typeof value === "string" && value) : [],
     rating: finiteNumber(source.rating),
     ratingCount: finiteNumber(source.ratingCount),
     reviewCount: finiteNumber(source.reviewCount),
     workingTimeText: typeof source.workingTimeText === "string" ? source.workingTimeText : "",
     phones,
     urls,
     socialLinks,
     photos,
   } : null,
   scout: scoutSources.length ? {
     url: scoutPageUrl(scoutSources[0].url),
     title: typeof scoutSources[0].title === "string" ? scoutSources[0].title : "",
     address: scoutAddresses[0] || "",
     addresses: scoutAddresses,
     coordinates: scoutCoordinates,
     tags: scoutTags,
     workingTimeText: scoutSources.map(link => typeof link.workingTimeText === "string" ? link.workingTimeText : "").find(Boolean) || "",
     photos: scoutPhotos,
   } : null,
 };
}

export function registerPlaceListingRoutes(app, { requireAuth, query, transaction }) {
 const route = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
 const scope = (req, res, next) => {
   if (!spaceSchema.safeParse(req.params.space).success) return fail(res, 404, "Пространство не найдено");
   res.set("Cache-Control", "private, no-store"); next();
 };
 const base = "/api/wishlist-business/:space";
 app.get(`${base}/places`, requireAuth, scope, route(async (req, res) => {
   const { rows } = await query(
     `SELECT p.id, p.slug, p.name, p.category, p.category_label AS "categoryLabel",
             p.subcategory, p.description, p.addresses, p.links,
             (SELECT COUNT(*)::int FROM place_waitlist w WHERE w.place_id=p.id) AS "waitCount",
             CASE WHEN $2::text IS NOT NULL THEN EXISTS (
               SELECT 1 FROM place_waitlist w WHERE w.place_id=p.id AND w.user_id=$2::text
             ) END AS "isWaiting"
      FROM place_listings p
      WHERE p.space=$1
      ORDER BY lower(p.name), p.id`,
     [req.params.space, req.user.account_type === "personal" ? req.user.id : null],
   );
   res.json({ places: rows.map(projectPlaceListing) });
 }));
 app.post(`${base}/places/:slug/wait`, requireAuth, scope, route(async (req, res) => {
   const parsed = waitBodySchema.safeParse(req.body);
   if (!parsed.success) return fail(res, 400, "Проверьте поле waiting");
   const { waiting } = parsed.data;
   const result = await transaction(async (client) => {
     const place = await client.query("SELECT id FROM place_listings WHERE space=$1 AND slug=$2", [req.params.space, req.params.slug]);
     if (!place.rowCount) return { status: 404, error: "Место не найдено" };
     const placeId = place.rows[0].id;
     if (waiting) {
       await client.query("INSERT INTO place_waitlist(place_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [placeId, req.user.id]);
     } else {
       await client.query("DELETE FROM place_waitlist WHERE place_id=$1 AND user_id=$2", [placeId, req.user.id]);
     }
     const count = await client.query("SELECT COUNT(*) AS count FROM place_waitlist WHERE place_id=$1", [placeId]);
     return { waiting, waitCount: Number(count.rows[0].count) };
   });
   if (result.error) return fail(res, result.status, result.error);
   res.json(result);
 }));
}
