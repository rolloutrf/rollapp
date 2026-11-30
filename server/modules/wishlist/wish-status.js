export function updateOwnedWishStatus(query, userId, wishId, requestedStatus) {
  return requestedStatus
    ? query("UPDATE wishes SET status=CASE WHEN status='sold' THEN status ELSE $3 END WHERE id=$1 AND user_id=$2 RETURNING status", [wishId, userId, requestedStatus])
    : query("UPDATE wishes SET status=CASE WHEN status='sold' THEN status WHEN status='fulfilled' THEN 'active' ELSE 'fulfilled' END WHERE id=$1 AND user_id=$2 RETURNING status", [wishId, userId]);
}
