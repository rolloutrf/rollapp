import { createHash } from "node:crypto";
import { z } from "zod";
import { createPersonalOffer, createPersonalOfferSchema } from "../../personal-offers.js";
import { RollsError } from "../payments/rolls.js";
import { brandOfferScope } from "../access/brand-offer-consent.js";
import { WISHLIST_OFFER_ADDON_LIMIT, WISHLIST_OFFER_RECIPIENT_LIMIT } from "../../../shared/modules/wishlist/wishlist-business.js";
import { activeBusinessListing } from "./listing-publication.js";
import { wishlistProfileGrant, wishlistWishVisibility } from "./wishlist-profile-access.js";

const id = z.string().trim().min(1).max(200);
const distinct = values => new Set(values).size === values.length;
const addonIds = z.array(id).max(WISHLIST_OFFER_ADDON_LIMIT).refine(distinct);
export const offerConfigurationSchema = z.object({
  itemType: z.enum(["product", "service"]),
  addonIds,
}).strict();

export const targetedOfferSchema = createPersonalOfferSchema.omit({ itemId: true, itemSource: true, recipientId: true })
  .extend({
    recipientIds: z.array(id).min(1).max(WISHLIST_OFFER_RECIPIENT_LIMIT).refine(distinct),
    fulfillmentTerms: z.string().trim().min(1).max(240),
    addonIds: addonIds.default([]),
    wishId: id.optional(),
    needId: id.optional(),
  }).refine(data => (!data.wishId && !data.needId) || (data.recipientIds.length === 1 && !(data.wishId && data.needId)));

export const wishlistTargetedOfferSchema = `
  ALTER TABLE wishlist_business_items ADD COLUMN IF NOT EXISTS offer_configuration JSONB NOT NULL DEFAULT '{}'::jsonb;
  ALTER TABLE business_personal_offers ADD COLUMN IF NOT EXISTS targeted_terms JSONB;
`;

export async function assertOfferAddons(client, businessId, itemId, space, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(`
    SELECT i.id,i.title,i.offer_configuration FROM wishlist_business_items i
    JOIN wishlist_business_pages p ON p.business_user_id=i.business_user_id AND p.space=i.space
    WHERE i.business_user_id=$1 AND i.space=$2 AND i.id=ANY($3::text[])
      AND i.id<>$4 AND p.published AND ${activeBusinessListing("i")}
    ORDER BY i.id FOR SHARE OF i,p`, [businessId, space, ids, itemId]);
  if (rows.length !== ids.length) {
    throw new RollsError("Проверьте, что все позиции комплекта опубликованы в вашей витрине", "OFFER_ADDON_UNAVAILABLE", 409);
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  return ids.map(id => {
    const row = byId.get(id);
    return { title: row.title, itemType: row.offer_configuration?.itemType || (space === "products" ? "product" : "service") };
  });
}

// Listing and sending must agree, including for old wishes without a space.
// Only the send path needs locks. The list runs in a read-only snapshot.
async function visibleOfferWishes(client, business, recipientId, space, wishId = null) {
  const grants = await client.query(`SELECT section FROM sphere_section_shares
    WHERE owner_user_id=$1 AND viewer_user_id=$2 AND sphere='wishlist' ORDER BY section ${wishId ? "FOR SHARE" : ""}`,
  [recipientId, business.id]);
  const { full, spaces } = wishlistProfileGrant(grants.rows);
  const fixedSpace = business.seller_space;
  const grantedSpaces = fixedSpace ? (full || spaces.includes(fixedSpace) ? [fixedSpace] : []) : spaces;
  const includePrivate = full && !fixedSpace;
  const visibility = wishlistWishVisibility({ includePrivate, grantedSpaces });
  const { rows } = await client.query(`
    SELECT w.id,w.title,w.description FROM wishes w
    WHERE w.user_id=$1 AND ($3::text IS NULL OR w.id=$3) AND w.status='active'
      AND (w.space=$4 OR (w.space IS NULL AND (
        EXISTS (SELECT 1 FROM wishlist_wishes ww JOIN wishlists l ON l.id=ww.wishlist_id
          WHERE ww.wish_id=w.id AND l.user_id=$1 AND COALESCE(l.space,'products')=$4)
        OR ($4='products' AND NOT EXISTS (SELECT 1 FROM wishlist_wishes ww WHERE ww.wish_id=w.id))
      )))
      ${visibility}
      AND ($6 OR NOT EXISTS (SELECT 1 FROM wishlist_wishes ww WHERE ww.wish_id=w.id)
        OR EXISTS (
          SELECT 1 FROM wishlist_wishes ww JOIN wishlists l ON l.id=ww.wishlist_id
          WHERE ww.wish_id=w.id AND l.user_id=$1
            AND (l.space=ANY($2::text[]) OR l.privacy='public' OR (l.privacy='followers' AND EXISTS (
              SELECT 1 FROM follows WHERE follower_id=$5 AND following_id=$1
            )))
        ))
    ${wishId ? "FOR SHARE OF w" : "ORDER BY w.sort_order,w.created_at DESC,w.id"}`,
  [recipientId, grantedSpaces, wishId, space, business.id, includePrivate]);
  return rows;
}

export async function listWishlistOfferWishes(client, business, recipientId, space) {
  const consent = await client.query(`SELECT 1 FROM sphere_section_shares s
    JOIN users u ON u.id=s.owner_user_id AND u.account_type='personal'
    WHERE s.owner_user_id=$1 AND s.viewer_user_id=$2 AND ${brandOfferScope}`, [recipientId, business.id]);
  if (!consent.rowCount) throw new RollsError("Покупатель не открыл доступ", "OFFER_CONSENT_REQUIRED", 403);
  return visibleOfferWishes(client, business, recipientId, space);
}

function recipientKey(batchKey, recipientId, index) {
  if (index === 0) return batchKey;
  const hash = createHash("sha256").update(JSON.stringify([batchKey, recipientId])).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function createWishlistTargetedOffers(client, businessId, space, itemId, data) {
  const { recipientIds, addonIds, wishId, needId, idempotencyKey, ...terms } = data;
  const recipients = [...recipientIds].sort();
  const fingerprint = createHash("sha256").update(JSON.stringify([space, itemId, recipients, addonIds, wishId, needId, terms])).digest("hex");
  const resolve = async (business) => {
    if (wishId && !(await visibleOfferWishes(client, business, recipients[0], space, wishId)).length) {
      throw new RollsError("Желание больше недоступно для предложения", "OFFER_WISH_UNAVAILABLE", 409);
    }
    const { rows: [item] } = await client.query("SELECT offer_configuration,description FROM wishlist_business_items WHERE id=$1", [itemId]);
    if (addonIds.some(id => !item.offer_configuration?.addonIds?.includes(id))) {
      throw new RollsError("Состав комплекта изменился. Откройте товар заново", "OFFER_ADDON_CHANGED", 409);
    }
    return {
      ...(wishId && { wishId }),
      description: item.description || "",
      itemType: item.offer_configuration?.itemType || (space === "products" ? "product" : "service"),
      includedItems: await assertOfferAddons(client, businessId, itemId, space, addonIds),
    };
  };
  let snapshot;
  const offers = [];
  for (const [index, recipientId] of recipients.entries()) {
    const result = await createPersonalOffer(client, businessId, {
      ...terms, itemId, itemSource: "wishlist", recipientId, idempotencyKey: recipientKey(idempotencyKey, recipientId, index),
    }, { space, needId, targeting: { fingerprint, resolve: async business => snapshot ??= await resolve(business) } });
    offers.push(result);
  }
  return { sent: true, count: offers.length, alreadySent: offers.every(offer => offer.replayed) };
}
