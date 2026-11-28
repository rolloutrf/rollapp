export const WISH_OPEN_MODE = Object.freeze({
  VIEW: "view",
  EDIT: "edit",
});

export function resolveWishOpenMode({ wish, isAuthor = false } = {}) {
  return isAuthor && wish && !wish.sharedBy ? WISH_OPEN_MODE.EDIT : WISH_OPEN_MODE.VIEW;
}

export function wishOpenAccessibleName(wish, mode = WISH_OPEN_MODE.VIEW) {
  const action = mode === WISH_OPEN_MODE.EDIT ? "Редактировать" : "Открыть";
  return `${action} желание «${wish?.title || ""}»`;
}
