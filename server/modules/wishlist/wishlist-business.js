import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { createPersonalOffer, personalOfferFulfillmentSchema, personalOfferStatus } from "../../personal-offers.js";
import { RollsError } from "../payments/rolls.js";
import { WISHLIST_LISTING_LIMIT, WISHLIST_SPACE_IDS, WISH_SALE_SPACES, canManageWishSales, canManageWishlistSpace, isWishSaleSpace } from "../../../shared/modules/wishlist/wishlist-business.js";
import { brandOfferScope } from "../access/brand-offer-consent.js";
import { isWishLinkedSaleId, wishLinkedSalePattern, wishSaleIdForWish, wishSalePrefix, wishSaleSourceByItemId } from "./wish-sales.js";
import { activeWishlistListing, hasFreeListingSlot, listingExpiresAt } from "./listing-publication.js";
import { assertOfferAddons, createWishlistTargetedOffers, listWishlistOfferWishes, offerConfigurationSchema, targetedOfferSchema } from "./wishlist-targeted-offers.js";

const spacesSql = WISHLIST_SPACE_IDS.map(id => `'${id}'`).join(",");
// Explicit additive migration only; never invoked by runtime startup.
export const wishlistBusinessSchema = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_space TEXT CHECK (seller_space IS NULL OR (account_type='business' AND business_category='seller' AND seller_space IN (${spacesSql})));
CREATE TABLE IF NOT EXISTS wishlist_business_pages (
 business_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 space TEXT NOT NULL CHECK (space IN (${spacesSql})),
 title VARCHAR(160) NOT NULL, description VARCHAR(4000) NOT NULL DEFAULT '',
 published BOOLEAN NOT NULL DEFAULT FALSE, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(business_user_id,space)
);
CREATE TABLE IF NOT EXISTS wishlist_business_items (
 id TEXT PRIMARY KEY, business_user_id TEXT NOT NULL, space TEXT NOT NULL,
 title VARCHAR(160) NOT NULL, description VARCHAR(4000) NOT NULL DEFAULT '',
 brand VARCHAR(100) NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '', action_url TEXT NOT NULL DEFAULT '',
 price VARCHAR(80) NOT NULL DEFAULT '', active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(business_user_id,space) REFERENCES wishlist_business_pages(business_user_id,space) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS wishlist_business_items_space ON wishlist_business_items(space,business_user_id,active,created_at DESC);
CREATE TABLE IF NOT EXISTS wishlist_business_offers (
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES wishlist_business_items(id) ON DELETE CASCADE,
 buyer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 dismissed BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(item_id,buyer_user_id)
);
CREATE INDEX IF NOT EXISTS wishlist_business_offers_buyer ON wishlist_business_offers(buyer_user_id,created_at DESC);
`;
export const wishlistBusinessSpaceConstraints = `
DO $$
BEGIN
 IF EXISTS (
  SELECT 1 FROM pg_constraint
  WHERE conrelid='users'::regclass AND conname='users_check1' AND contype='c'
   AND pg_get_constraintdef(oid) LIKE '%seller_space%'
 ) THEN
  ALTER TABLE users DROP CONSTRAINT users_check1;
 END IF;
END;
$$;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_seller_space_check;
ALTER TABLE users ADD CONSTRAINT users_seller_space_check
 CHECK (seller_space IS NULL OR (account_type='business' AND business_category='seller' AND seller_space IN (${spacesSql})));
ALTER TABLE wishlist_business_pages DROP CONSTRAINT IF EXISTS wishlist_business_pages_space_check;
ALTER TABLE wishlist_business_pages ADD CONSTRAINT wishlist_business_pages_space_check
 CHECK (space IN (${spacesSql}));
`;
const spaceSchema = z.enum(WISHLIST_SPACE_IDS);
const webUrl = z.union([z.literal(""), z.string().url().max(2000).refine(value => /^https?:\/\//i.test(value))]);
const uploadedImage = z.string().regex(/^\/api\/media\/[0-9a-f-]{36}$/i);
const itemSchema = z.object({
 title: z.string().trim().min(1).max(160), description: z.string().trim().max(4000).default(""),
 brand: z.string().trim().max(100).default(""), imageUrl: z.union([z.literal(""), uploadedImage]).default(""),
 actionUrl: webUrl.default(""), price: z.string().trim().max(80).default(""), active: z.boolean().default(true),
}).strict();
const createItemSchema = itemSchema.extend({ requestId: z.uuid().optional(), offerConfiguration: offerConfigurationSchema.optional() });
const updateItemSchema = itemSchema.extend({ republish: z.boolean().optional(), offerConfiguration: offerConfigurationSchema.optional() });
const wishIdSchema = z.string().min(1).max(200);
const saleFields = itemSchema.extend({ active: z.boolean() });
const createSaleSchema = z.union([
  saleFields.extend({ wishId: wishIdSchema }),
  saleFields.extend({ requestId: z.uuid() }),
]);
const soldSaleSchema = z.object({ wishId: wishIdSchema }).strict();
const manualSaleId = (userId, space, requestId) =>
  `${wishSalePrefix}manual:${createHash("sha256").update(JSON.stringify([userId, space, requestId])).digest("hex")}`;
const wishSale = `starts_with(i.id, '${wishSalePrefix}')`;
const visibleSaleSpace = `(i.id !~ '${wishLinkedSalePattern}' OR i.space IN (${WISH_SALE_SPACES.map(space => `'${space}'`).join(",")}))`;
const personalSale = `(u.account_type='personal' AND ${wishSale})`;
const consent = `(EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=o.buyer_user_id AND f.following_id=i.business_user_id)
  OR EXISTS (SELECT 1 FROM sphere_section_shares s WHERE s.owner_user_id=o.buyer_user_id AND s.viewer_user_id=i.business_user_id AND ${brandOfferScope})
  OR EXISTS (SELECT 1 FROM sphere_section_shares s WHERE s.owner_user_id=o.buyer_user_id AND s.viewer_user_id=i.business_user_id AND s.sphere='wishlist' AND s.section IN (i.space,'wishlist')))`;
const eligible = `u.account_type='business' AND u.business_category='seller' AND (u.seller_space IS NULL OR u.seller_space=i.space)`;
const activeListing = activeWishlistListing("i", "u");
const itemSelect = `SELECT i.*,u.name AS business_name,u.username AS business_username,p.title AS page_title,p.published AS page_published,
  ${personalSale} AS personal_sale, ${activeListing} AS publication_live,
  CASE WHEN u.account_type='business' AND p.published AND i.active THEN ${listingExpiresAt("i")} END AS publication_expires_at
  FROM wishlist_business_items i JOIN wishlist_business_pages p ON p.business_user_id=i.business_user_id AND p.space=i.space JOIN users u ON u.id=i.business_user_id`;
const clean = row => ({ id: row.id, space: row.space, title: row.title, description: row.description, brand: row.brand, imageUrl: row.image_url, actionUrl: row.action_url, price: row.price, active: Boolean((row.publication_live ?? row.active) && row.page_published), offerId: row.offer_id, personalSale: row.personal_sale,
  ...(row.publication_expires_at && { publicationExpiresAt: row.publication_expires_at }),
  business: { id: row.business_user_id, name: row.business_name, username: row.business_username, pageTitle: row.page_title } });
const cleanSale = (row, sources) => {
  const source = sources.get(row.id);
  return { ...clean(row), ...(source ? { sourceWishId: source.wishId, sold: source.sold } : {}) };
};
const cleanOwnerItem = row => ({
  ...clean(row),
  ...(row.offer_configuration?.itemType && { offerConfiguration: row.offer_configuration }),
});
const fail = (res, status, error) => res.status(status).json({ error });
const wishSaleSpaceError = "Исполненное желание можно выставить на продажу в разделах «Товары», «Транспорт» и «Пространство»";

async function readSaleSource(query, wishId, userId, space, lock = false) {
  const { rows } = await query(
    `SELECT w.title,w.description,w.image_url
     FROM wishes w
     WHERE w.id=$1 AND w.user_id=$2 AND w.status='fulfilled'
       AND (w.space=$3 OR (w.space IS NULL AND (
         EXISTS (SELECT 1 FROM wishlist_wishes ww JOIN wishlists l ON l.id=ww.wishlist_id
                 WHERE ww.wish_id=w.id AND l.user_id=w.user_id AND l.space=$3)
         OR ($3='products' AND NOT EXISTS (
           SELECT 1 FROM wishlist_wishes ww JOIN wishlists l ON l.id=ww.wishlist_id
           WHERE ww.wish_id=w.id AND l.user_id=w.user_id))
       ))) ${lock ? "FOR SHARE OF w" : ""}`,
    [wishId, userId, space],
  );
  return rows[0];
}

async function readSaleSources(query, userId, rows) {
  if (!rows.some(({ id }) => isWishLinkedSaleId(id))) return new Map();
  const wishes = await query(
    "SELECT id,status FROM wishes WHERE user_id=$1 AND status IN ('fulfilled','sold')",
    [userId],
  );
  return wishSaleSourceByItemId(wishes.rows, rows);
}

async function ownsItemImage(query, imageUrl, userId) {
  if (!imageUrl) return true;
  const result = await query("SELECT 1 FROM wish_images WHERE id=$1 AND user_id=$2", [imageUrl.split("/").at(-1), userId]);
  return Boolean(result.rowCount);
}

export function registerWishlistBusinessRoutes(app, { requireAuth, query, transaction }) {
 const route = fn => (req,res,next) => Promise.resolve(fn(req,res)).catch(error=>error instanceof RollsError?res.status(error.status).json({error:error.message,code:error.code}):next(error));
 const scope = (req,res,next) => {
   if (!spaceSchema.safeParse(req.params.space).success) return fail(res,404,"Пространство не найдено");
   res.set("Cache-Control","private, no-store"); next();
 };
 const seller = (req,res,next) => canManageWishlistSpace(req.user,req.params.space) ? next() : fail(res,403,"Раздел недоступен для вашей категории бизнеса");
 const saleOwner = (req,res,next) => canManageWishSales(req.user,req.params.space) ? next() : fail(res,403,"Продажи в этом разделе недоступны");
 const base = "/api/wishlist-business/:space";
 app.get("/api/wishlist-business/classifieds", requireAuth, route(async (req, res) => {
   res.set("Cache-Control", "private, no-store");
   const spaces = WISHLIST_SPACE_IDS.filter(space => canManageWishSales(req.user, space));
   if (!spaces.length) return fail(res, 403, "Доска объявлений недоступна для вашей категории");
   const { rows } = await query(
     `${itemSelect} WHERE i.business_user_id=$1 AND i.space=ANY($2::text[]) AND ${activeListing} AND ${visibleSaleSpace} AND ((${eligible}) OR ${personalSale})
      ORDER BY i.created_at DESC,i.id`,
     [req.user.id, spaces],
   );
   res.json({ items: rows.map(row => ({ ...clean(row), published: row.page_published })) });
 }));
 app.get(`${base}/accounts`, requireAuth, scope, route(async (req, res) => {
   const { rows } = await query(
     `SELECT u.username, u.name, u.avatar_url AS "avatarUrl", p.title AS "storefrontTitle",
             CASE WHEN $2 IS NOT NULL AND u.id<>$2 THEN s.owner_user_id IS NOT NULL END AS "offerConsent"
      FROM users u
      LEFT JOIN wishlist_business_pages p ON p.business_user_id=u.id AND p.space=$1 AND p.published
      LEFT JOIN sphere_section_shares s ON s.owner_user_id=$2 AND s.viewer_user_id=u.id AND s.${brandOfferScope}
      WHERE u.account_type='business' AND u.business_category='seller'
        AND (u.seller_space=$1 OR u.seller_space IS NULL)
      ORDER BY lower(COALESCE(p.title,u.name)), u.username`,
     [req.params.space, req.user.account_type === "personal" ? req.user.id : null],
   );
   res.json({ accounts: rows });
 }));
 app.get(`${base}/profiles/:username`,scope,route(async(req,res) => {
   const username = req.params.username;
   const result = await query(`${itemSelect} WHERE i.space=$1 AND ${activeListing} AND p.published AND ${visibleSaleSpace} AND ${eligible} AND u.username=$2 ORDER BY i.created_at DESC,i.id LIMIT 200`,[req.params.space,username]);
   const pages = await query(`SELECT p.title,p.description,u.username,u.name FROM wishlist_business_pages p JOIN users u ON u.id=p.business_user_id WHERE p.space=$1 AND p.published AND u.account_type='business' AND u.business_category='seller' AND (u.seller_space IS NULL OR u.seller_space=p.space) AND u.username=$2`,[req.params.space,username]);
   res.json({items:result.rows.map(clean),pages:pages.rows});
 }));
 app.get(`${base}/store`,requireAuth,scope,route(async(req,res) => {
   const username = String(req.query.business || "").trim().slice(0,100);
   const result = await query(`${itemSelect} WHERE i.space=$1 AND ${activeListing} AND p.published AND ${visibleSaleSpace} AND ((${eligible} AND ($2='' OR u.username=$2)) OR ($2='' AND ${personalSale})) ORDER BY i.created_at DESC,i.id LIMIT 200`,[req.params.space,username]);
   const pages = await query(`SELECT p.title,p.description,u.username,u.name FROM wishlist_business_pages p JOIN users u ON u.id=p.business_user_id WHERE p.space=$1 AND p.published AND u.account_type='business' AND u.business_category='seller' AND (u.seller_space IS NULL OR u.seller_space=p.space) AND ($2='' OR u.username=$2) ORDER BY p.title LIMIT 200`,[req.params.space,username]);
   res.json({items:result.rows.map(clean),pages:pages.rows});
 }));
 app.get(`${base}/page`,requireAuth,scope,seller,route(async(req,res) => {
   const page = await query("SELECT title,description,published FROM wishlist_business_pages WHERE business_user_id=$1 AND space=$2",[req.user.id,req.params.space]);
   const items = await query(`${itemSelect} WHERE i.business_user_id=$1 AND i.space=$2 ORDER BY i.created_at DESC,i.id`,[req.user.id,req.params.space]);
   res.json({page:page.rows[0] || {title:req.user.name,description:"",published:false},items:items.rows.map(cleanOwnerItem)});
 }));
 app.get(`${base}/sales`, requireAuth, scope, saleOwner, route(async (req, res) => {
   const { space } = req.params;
   const userId = req.user.id;
   const parsed = wishIdSchema.optional().safeParse(req.query.wish);
   if (!parsed.success) return fail(res, 400, "Проверьте ссылку на желание");
   const wishId = parsed.data;
   if (wishId && !isWishSaleSpace(space)) return fail(res, 403, wishSaleSpaceError);
   const saleId = wishId ? wishSaleIdForWish(wishId) : null;
   const result = await query(
     `${itemSelect} WHERE i.business_user_id=$1 AND ${wishSale} AND (i.space=$2 OR i.id=$3)
      ORDER BY i.created_at DESC,i.id`,
     [userId, space, saleId],
   );
   const sources = await readSaleSources(query, userId, result.rows);
   const items = result.rows.filter(row => row.space === space).map(row => cleanSale(row, sources));
   let editor = saleId && result.rows.find(row => row.id === saleId);
   if (editor && !isWishSaleSpace(editor.space)) return fail(res, 403, wishSaleSpaceError);
   if (editor && !canManageWishSales(req.user, editor.space)) return fail(res, 403, "Продажа находится в другом разделе");
   if (editor) editor = cleanSale(editor, sources);
   if (wishId && !editor) {
     const wish = await readSaleSource(query, wishId, userId, space);
     if (!wish) return fail(res, 404, "Исполненное желание не найдено в этом разделе");
     const hasImage = uploadedImage.safeParse(wish.image_url).success && await ownsItemImage(query, wish.image_url, userId);
     editor = { space, title: wish.title.trim().slice(0, 160), description: wish.description.trim().slice(0, 4000), imageUrl: hasImage ? wish.image_url : "", active: false };
   }
   res.json({ items, editor: editor || null });
 }));
 const saveItem = (sale = false) => route(async (req, res) => {
   const editing = Boolean(req.params.itemId);
   const parsed = (editing ? updateItemSchema : sale ? createSaleSchema : createItemSchema).safeParse(req.body);
   if (!parsed.success) return fail(res, 400, "Проверьте поля карточки");
   const input = parsed.data;
   if (sale && input.offerConfiguration) return fail(res, 400, "Комплект настраивается на витрине продавца");
   const { wishId, requestId } = input;
   const id = req.params.itemId || (sale
     ? wishId ? wishSaleIdForWish(wishId) : manualSaleId(req.user.id, req.params.space, requestId)
     : requestId || randomUUID());
   if (sale && !id.startsWith(wishSalePrefix)) return fail(res, 404, "Продажа не найдена");
   if ((wishId || (editing && input.active && isWishLinkedSaleId(id))) && !isWishSaleSpace(req.params.space)) {
     return fail(res, 403, wishSaleSpaceError);
   }
   const personal = sale && !canManageWishlistSpace(req.user, req.params.space);
   const itemKey = [id, req.user.id, req.params.space];
   const result = await transaction(async (client) => {
     // Keep the quota check and publication atomic across every space of this account.
     if (!personal) {
       const { rows: [account] } = await client.query(
         "SELECT account_type,business_category,seller_space FROM users WHERE id=$1 FOR NO KEY UPDATE", [req.user.id],
       );
       if (!canManageWishlistSpace(account, req.params.space)) return { status: 403, error: "Раздел недоступен для вашей категории бизнеса" };
     }
     const readItem = async () => (await client.query(
       `${itemSelect} WHERE i.id=$1 AND i.business_user_id=$2 AND i.space=$3`, itemKey,
     )).rows[0];
     const current = editing ? await readItem() : null;
     if (editing && !current) return null;
     if (requestId || wishId) {
       const existing = await readItem();
       if (existing) return { item: cleanOwnerItem(existing), replayed: true };
     }
     if (editing && input.active && isWishLinkedSaleId(id)) {
       const candidates = await client.query("SELECT id FROM wishes WHERE user_id=$1 AND status='fulfilled'", [req.user.id]);
       const sourceWishId = candidates.rows.find(({ id: candidateId }) => wishSaleIdForWish(candidateId) === id)?.id;
       if (!sourceWishId || !await readSaleSource(client.query.bind(client), sourceWishId, req.user.id, req.params.space, true)) {
         return { status: 409, error: "Проданное объявление нельзя опубликовать повторно" };
       }
     }
     if (wishId && !await readSaleSource(client.query.bind(client), wishId, req.user.id, req.params.space, true)) {
       return { error: "Исполненное желание не найдено в этом разделе" };
     }
     if (!await ownsItemImage(client.query.bind(client), input.imageUrl, req.user.id)) return null;
     const pageKey = [req.user.id, req.params.space];
     if (!editing) {
       await client.query(`INSERT INTO wishlist_business_pages(business_user_id,space,title,published) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [...pageKey, req.user.name, personal]);
     }
     const { rowCount: hiddenPage } = await client.query(
       "SELECT 1 FROM wishlist_business_pages WHERE business_user_id=$1 AND space=$2 AND NOT published FOR NO KEY UPDATE", pageKey,
     );
     const startsPublication = !personal && input.active
       && (!current || !current.active || !current.page_published || (input.republish && !current.publication_live));
     if (startsPublication && !await hasFreeListingSlot(client, req.user.id)) {
       throw new RollsError(`Одновременно можно публиковать до ${WISHLIST_LISTING_LIMIT} объявлений. Скройте одно из них или дождитесь истечения срока.`, "WISHLIST_LISTING_LIMIT", 409);
     }
     const params = [...itemKey, input.title, input.description, input.brand, input.imageUrl, input.actionUrl, input.price, input.active];
     const saved = editing
       ? await client.query(`UPDATE wishlist_business_items SET title=$4,description=$5,brand=$6,image_url=$7,action_url=$8,price=$9,active=$10,
           updated_at=CASE WHEN $11 THEN clock_timestamp() ELSE updated_at END
           WHERE id=$1 AND business_user_id=$2 AND space=$3 RETURNING id`, [...params, personal || startsPublication])
       : await client.query(`INSERT INTO wishlist_business_items(id,business_user_id,space,title,description,brand,image_url,action_url,price,active,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp()) ON CONFLICT(id) DO NOTHING RETURNING id`, params);
     if (saved.rowCount && input.active && hiddenPage) {
       // Carry forward the effective visibility of other items on a legacy hidden storefront.
       await client.query(`UPDATE wishlist_business_items SET active=FALSE
         WHERE business_user_id=$1 AND space=$2 AND id<>$3 AND active`, [...pageKey, id]);
       await client.query(`UPDATE wishlist_business_pages SET published=TRUE,updated_at=CURRENT_TIMESTAMP
         WHERE business_user_id=$1 AND space=$2`, pageKey);
     }
     if (editing && !saved.rowCount) return null;
     if (saved.rowCount && input.offerConfiguration) {
       try {
         await assertOfferAddons(client, req.user.id, id, req.params.space, input.offerConfiguration.addonIds);
         await client.query("UPDATE wishlist_business_items SET offer_configuration=$4::jsonb WHERE id=$1 AND business_user_id=$2 AND space=$3",
           [...itemKey, JSON.stringify(input.offerConfiguration)]);
       } catch (error) {
         if (error.code === "42703") throw new RollsError("Настройка комплекта пока недоступна", "TARGETED_OFFERS_UNAVAILABLE", 503);
         throw error;
       }
     }
     const item = await readItem();
     if (item) return { item: cleanOwnerItem(item), replayed: !saved.rowCount };
     if (wishId) throw new RollsError("Желание уже добавлено в продажи в другом разделе", "wish_sale_exists", 409);
     return null;
   });
   if (!result) return fail(res, 404, "Карточка или ваше фото не найдены");
   if (result.error) return fail(res, result.status || 404, result.error);
   res.status(editing || result.replayed ? 200 : 201).json({ id, ...result });
 });
 app.post(`${base}/items`,requireAuth,scope,seller,saveItem());
 app.patch(`${base}/items/:itemId`,requireAuth,scope,seller,saveItem());
 app.post(`${base}/sales`, requireAuth, scope, saleOwner, saveItem(true));
 app.patch(`${base}/sales/:itemId`, requireAuth, scope, saleOwner, saveItem(true));
 app.post(`${base}/sales/:itemId/sold`, requireAuth, scope, saleOwner, route(async (req, res) => {
   const parsed = soldSaleSchema.safeParse(req.body);
   if (!parsed.success) return fail(res, 400, "Проверьте исходную карточку желания");
   const { itemId, space } = req.params;
   const { wishId } = parsed.data;
   if (!isWishLinkedSaleId(itemId) || wishSaleIdForWish(wishId) !== itemId || !isWishSaleSpace(space)) {
     return fail(res, 404, "Связанное объявление не найдено");
   }
   const outcome = await transaction(async (client) => {
     const item = await client.query(
       `${itemSelect} WHERE i.id=$1 AND i.business_user_id=$2 AND i.space=$3`,
       [itemId, req.user.id, space],
     );
     if (!item.rowCount) return null;
     const wish = await client.query(
       "SELECT id,status FROM wishes WHERE id=$1 AND user_id=$2 FOR UPDATE",
       [wishId, req.user.id],
     );
     if (!wish.rowCount) return null;
     if (!["fulfilled", "sold"].includes(wish.rows[0].status)) {
       return { status: 409, error: "Проданным можно отметить только исполненное желание" };
     }
     const hidden = await client.query(
       "UPDATE wishlist_business_items SET active=FALSE,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND business_user_id=$2 AND space=$3",
       [itemId, req.user.id, space],
     );
     if (!hidden.rowCount) return null;
     if (wish.rows[0].status !== "sold") {
       await client.query("UPDATE wishes SET status='sold' WHERE id=$1 AND user_id=$2", [wishId, req.user.id]);
     }
     const saved = await client.query(
       `${itemSelect} WHERE i.id=$1 AND i.business_user_id=$2 AND i.space=$3`,
       [itemId, req.user.id, space],
     );
     return { item: { ...clean(saved.rows[0]), sourceWishId: wishId, sold: true }, replayed: wish.rows[0].status === "sold" };
   });
   if (!outcome) return fail(res, 404, "Связанное объявление не найдено");
   if (outcome.error) return fail(res, outcome.status, outcome.error);
   res.json(outcome);
 }));
 app.get(`${base}/buyers`,requireAuth,scope,seller,route(async(req,res) => {
   const search = String(req.query.search || "").trim().replace(/^@/, "").slice(0, 80).toLowerCase();
   const result = await query(
     `SELECT u.id,u.name,u.username FROM sphere_section_shares s
      JOIN users u ON u.id=s.owner_user_id AND u.account_type='personal'
      WHERE s.viewer_user_id=$1 AND ${brandOfferScope}
        AND ($2='' OR strpos(lower(u.name),$2)>0 OR strpos(lower(u.username),$2)>0)
      ORDER BY u.name,u.id LIMIT 200`,
     [req.user.id, search],
   );
   res.set("Cache-Control", "private, no-store").json({buyers:result.rows});
 }));
 app.get(`${base}/buyers/:buyerId/wishes`, requireAuth, scope, seller, route(async (req, res) => {
   const wishes = await transaction(async client => {
     await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
     return listWishlistOfferWishes(client, req.user, req.params.buyerId, req.params.space);
   });
   res.json({ wishes });
 }));
 app.post(`${base}/items/:itemId/targeted-offers`, requireAuth, scope, seller, route(async (req, res) => {
   const parsed = targetedOfferSchema.safeParse(req.body);
   if (!parsed.success) return fail(res, 400, "Проверьте получателей, состав и условия предложения");
   try {
     const result = await transaction(client =>
       createWishlistTargetedOffers(client, req.user.id, req.params.space, req.params.itemId, parsed.data));
     res.status(result.alreadySent ? 200 : 201).json(result);
   } catch (error) {
     if (error.code === "42703") throw new RollsError("Целевые оферы пока недоступны", "TARGETED_OFFERS_UNAVAILABLE", 503);
     throw error;
   }
 }));
 app.post(`${base}/items/:itemId/recommend`,requireAuth,scope,seller,route(async(req,res) => {
   const parsed=z.object({buyerId:z.string().min(1).max(100),needId:z.string().trim().min(1).max(200).optional(),priceRolls:z.number().int().min(1).max(1000000),durationHours:z.number().int().min(1).max(720),fulfillmentTerms:personalOfferFulfillmentSchema,idempotencyKey:z.string().uuid()}).strict().safeParse(req.body);
   if(!parsed.success) return fail(res,400,"Укажите покупателя, цену в роллах и срок действия");
   const result=await transaction(async client => {
     const { buyerId, needId, ...terms } = parsed.data;
     const payment=await createPersonalOffer(client,req.user.id,{...terms,itemId:req.params.itemId,itemSource:"wishlist",recipientId:buyerId}, { space: req.params.space, needId });
     await client.query(`INSERT INTO wishlist_business_offers(id,item_id,buyer_user_id) VALUES($1,$2,$3) ON CONFLICT(item_id,buyer_user_id) DO NOTHING RETURNING id`,[randomUUID(),req.params.itemId,buyerId]);
     return {sent:true,alreadySent:payment.replayed,personalOfferId:payment.id};
   });
   res.json(result);
 }));
 app.get(`${base}/offers`,requireAuth,scope,route(async(req,res) => {
   const result=await query(`${itemSelect.replace("SELECT i.*", "SELECT i.*,o.id AS offer_id")} JOIN wishlist_business_offers o ON o.item_id=i.id WHERE o.buyer_user_id=$1 AND i.space=$2 AND NOT o.dismissed AND ${activeListing} AND p.published AND ${eligible} AND ${consent} ORDER BY o.created_at DESC,o.id LIMIT 200`,[req.user.id,req.params.space]);
   const ids=result.rows.map(row=>row.id);
   const invoices=ids.length?await query(`SELECT DISTINCT ON (o.wishlist_item_id) o.id,o.wishlist_item_id,o.item_title,o.price_rolls,o.expires_at,
     o.purchase_id,o.expires_at<=clock_timestamp() AS expired,p.refunded_at
     FROM business_personal_offers o LEFT JOIN roll_store_purchases p ON p.id=o.purchase_id
     WHERE o.recipient_id=$1 AND o.wishlist_item_id=ANY($2::text[])
     ORDER BY o.wishlist_item_id,o.created_at DESC,o.id DESC`,[req.user.id,ids]):{rows:[]};
   const byItem=new Map(invoices.rows.map(row=>[row.wishlist_item_id,row]));
   res.json({items:result.rows.map(row=>{const invoice=byItem.get(row.id);return {...clean(row),title:invoice?.item_title||row.title,personalOffer:invoice?{id:invoice.id,title:invoice.item_title,priceRolls:Number(invoice.price_rolls),expiresAt:invoice.expires_at,status:personalOfferStatus(invoice),business:{id:row.business_user_id,name:row.business_name}}:null};})});
 }));
 app.delete(`${base}/offers/:offerId`,requireAuth,scope,route(async(req,res) => {
   await query(`UPDATE wishlist_business_offers o SET dismissed=TRUE FROM wishlist_business_items i WHERE o.id=$1 AND o.buyer_user_id=$2 AND i.id=o.item_id AND i.space=$3`,[req.params.offerId,req.user.id,req.params.space]);
   res.json({dismissed:true});
 }));
}
