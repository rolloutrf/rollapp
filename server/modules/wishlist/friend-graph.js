import { profileDirectory } from "../profile/profile-addresses.js";
import { wishlistWishVisibility } from "./wishlist-profile-access.js";
import { activeWishlistListing } from "./listing-publication.js";
import { wishSaleIdForWish, wishSaleStateByWishId } from "./wish-sales.js";
import { isWishSaleSpace } from "../../../shared/modules/wishlist/wishlist-business.js";

// Mutual follows grant ordinary follower visibility, never access by token or business grant.
export async function friendGraph(query, viewerId) {
  const { rows } = await query(
    `SELECT u.id AS owner_id,u.username,u.name,u.avatar_url,w.id,w.title,w.image_url,w.status,w.space,
            ARRAY(SELECT DISTINCT l.space FROM wishlist_wishes ww JOIN wishlists l ON l.id=ww.wishlist_id
                  WHERE ww.wish_id=w.id AND l.user_id=w.user_id AND l.privacy IN ('public','followers')
                    AND NOT (l.title='Мои желания' AND l.description='Всё, чему я буду рад')) AS list_spaces
     FROM follows outgoing
     JOIN follows incoming ON incoming.follower_id=outgoing.following_id AND incoming.following_id=outgoing.follower_id
     JOIN users u ON u.id=outgoing.following_id
     JOIN wishes w ON w.user_id=u.id
     WHERE outgoing.follower_id=$1 AND u.id<>$1 AND w.status IN ('active','fulfilled')
       ${wishlistWishVisibility({ includePrivate: false, grantedSpaces: [] })}
       AND (NOT EXISTS (SELECT 1 FROM wishlist_wishes ww WHERE ww.wish_id=w.id)
            OR EXISTS (SELECT 1 FROM wishlist_wishes ww JOIN wishlists l ON l.id=ww.wishlist_id
                       WHERE ww.wish_id=w.id AND l.user_id=w.user_id AND l.privacy IN ('public','followers')))
     ORDER BY u.name,u.id,w.sort_order,w.id`, [viewerId]);
  if (!rows.length) return [];
  const { addresses } = await profileDirectory(query);
  const candidates = rows.filter(w => w.status === "fulfilled" && (!w.space || isWishSaleSpace(w.space)));
  const sales = candidates.length ? await query(
    `SELECT i.id,i.space,i.business_user_id,i.active,p.published AS page_published
     FROM wishlist_business_items i
     JOIN wishlist_business_pages p ON p.business_user_id=i.business_user_id AND p.space=i.space
     JOIN users u ON u.id=i.business_user_id
     WHERE i.id=ANY($1::text[]) AND p.published AND ${activeWishlistListing("i", "u")}`,
    [candidates.map(w => wishSaleIdForWish(w.id))]) : { rows: [] };
  const owners = new Map(candidates.map(w => [wishSaleIdForWish(w.id), w.owner_id]));
  const saleById = wishSaleStateByWishId(candidates.map(w => w.id), sales.rows.filter(s => owners.get(s.id) === s.business_user_id));
  const friends = new Map();
  for (const row of rows) {
    if (!friends.has(row.owner_id)) friends.set(row.owner_id, {
      id: row.owner_id, username: row.username, profileSlug: addresses.get(row.owner_id),
      name: row.name, avatarUrl: row.avatar_url, wishes: [],
    });
    friends.get(row.owner_id).wishes.push({
      id: row.id, title: row.title, imageUrl: row.image_url, status: row.status,
      spaces: [...new Set([row.space, ...row.list_spaces].filter(Boolean))],
      sale: saleById.get(row.id),
    });
  }
  return [...friends.values()];
}
