// Keep the selected friend next to the viewer. Page boundaries stay fixed
// while someone moves between the group portrait and a first-person view.
export const friendsPerView = 5;

export function sceneCast(viewer, friends, selectedId, appearance) {
  if (!viewer) return { members: [], page: 0, pages: 0 };
  const index = Math.max(
    0,
    friends.findIndex((person) => person.id === selectedId),
  );
  const page = Math.floor(index / friendsPerView);
  const offset = page * friendsPerView;
  const group = friends.slice(offset, offset + friendsPerView);
  if (index > offset) group.unshift(...group.splice(index - offset, 1));
  const self = { ...viewer, gender: appearance === "auto" ? null : appearance };
  return { members: [self, ...group], page, pages: Math.ceil(friends.length / friendsPerView) };
}
