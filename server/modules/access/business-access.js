import { canonicalSphereSection, isSphereSection, sphereSectionStorageScope } from "../../../shared/modules/access/sphere-sharing.js";
import { canBusinessAccessSection } from "../../../shared/modules/catalog-marketplace/business-accounts.js";
import { isSphereEnabled } from "../../../shared/modules/profile/profile-spheres.js";
import { findProfileForAddress } from "../profile/profile-addresses.js";

// Older clients still read their grants and request history from one snapshot.
export function readBusinessAccessSnapshot(query, viewerId) {
  return query(
    `SELECT a.*,u.id,u.username,u.name,u.avatar_url,u.account_type
     FROM (
       SELECT r.id AS request_id,r.sphere,r.section,r.message,r.status,r.created_at,r.updated_at,r.responded_at,r.owner_user_id
       FROM sphere_access_requests r WHERE r.requester_user_id=$1
       UNION ALL
       SELECT NULL,s.sphere,s.section,NULL,NULL,s.created_at,s.created_at,NULL,s.owner_user_id
       FROM sphere_section_shares s WHERE s.viewer_user_id=$1 AND s.sphere<>'brand-offers'
     ) a
     JOIN users u ON u.id=a.owner_user_id
     ORDER BY CASE WHEN a.request_id IS NULL THEN 0 WHEN a.status='approved' THEN 1 WHEN a.status='pending' THEN 2 ELSE 3 END,a.updated_at DESC`,
    [viewerId],
  );
}

export function readSphereSharePeople(query, ownerId, sphere, section) {
  return query(
    `SELECT u.id,u.username,u.name,u.avatar_url,u.account_type,u.business_category,u.seller_space,s.section AS grant_section
     FROM sphere_section_shares s
     JOIN users u ON u.id=s.viewer_user_id
     WHERE s.owner_user_id=$1 AND s.sphere=$2
       AND ($3::text IS NULL OR s.section=$3 OR ($2='wishlist' AND s.section='wishlist'))
       AND u.account_type='business'
     ORDER BY u.name,u.username,s.section`,
    [ownerId, sphere, section],
  );
}

export async function resolveSphereShareOwner(query, viewer, requestedOwner, sphere, section) {
  if (!isSphereSection(sphere, section)) return { status: 404, error: "Раздел не найден" };
  ({ sphere, section } = sphereSectionStorageScope(sphere, section));
  // Contacts grants retain their legacy storage key. The profile preference
  // that enables the section belongs to its current application sphere.
  const { sphere: enabledSphere } = canonicalSphereSection(sphere, section);
  const ownerUsername = String(requestedOwner || "").trim().toLowerCase();
  if (!ownerUsername || ownerUsername === viewer.username) {
    if (!isSphereEnabled(viewer, enabledSphere)) return { status: 403, error: "Включите эту сферу в настройках профиля", code: "SPHERE_DISABLED" };
    return { owner: viewer, isOwner: true };
  }
  const resolved = await findProfileForAddress(query, ownerUsername);
  if (!resolved.rowCount) return { status: 404, error: "Владелец раздела не найден" };
  const owner = await query(
    `SELECT u.* FROM users u
     WHERE u.id=$1 AND $2=ANY(u.enabled_spheres)`,
    [resolved.rows[0].id, enabledSphere],
  );
  if (!owner.rowCount) return { status: 404, error: "Владелец раздела не найден" };
  if (owner.rows[0].id === viewer.id) return { owner: owner.rows[0], isOwner: true };
  if (viewer.account_type !== "business") {
    return { status: 403, error: "Раздел доступен только бизнес-аккаунтам", code: "BUSINESS_ACCOUNT_REQUIRED" };
  }
  if (!canBusinessAccessSection(viewer, sphere, section)) {
    return { status: 403, error: "Это пространство недоступно для вашей категории бизнеса", code: "BUSINESS_CATEGORY_SCOPE" };
  }
  const permission = await query(
    `SELECT 1 FROM sphere_section_shares
     WHERE owner_user_id=$1 AND viewer_user_id=$2 AND sphere=$3 AND (section=$4 OR ($3='wishlist' AND section='wishlist'))`,
    [owner.rows[0].id, viewer.id, sphere, section],
  );
  if (!permission.rowCount) return { status: 403, error: "Владелец не открыл вам этот раздел", code: "SPHERE_SHARE_REQUIRED" };
  return { owner: owner.rows[0], isOwner: false };
}
