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
