import { CalendarDays, Car, Clapperboard, House, MapPin, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { WISHLIST_SPACES } from "../../../shared/modules/wishlist/wishlist-business.js";
import { isGeneralList } from "./list-navigation.js";

const SPACE_ICONS = {
  products: ShoppingBag,
  places: MapPin,
  events: CalendarDays,
  media: Clapperboard,
  food: UtensilsCrossed,
  transport: Car,
  property: House,
};

export const SPACES = WISHLIST_SPACES.map((space) => ({ ...space, icon: SPACE_ICONS[space.id] }));

export const SPACE_IDS = SPACES.map((space) => space.id);

export const listSpace = (list) => (SPACE_IDS.includes(list?.space) ? list.space : "products");

export const wishBelongsToSpace = (wish, listsById, space) => {
  const categoryListIds = (wish?.listIds || []).filter((id) => {
    const list = listsById.get(id);
    return list && !isGeneralList(list);
  });
  if (SPACE_IDS.includes(wish?.space)) {
    return wish.space === space || categoryListIds.some((id) => listSpace(listsById.get(id)) === space);
  }
  if (categoryListIds.length === 0) return space === "products";
  return categoryListIds.some((id) => listSpace(listsById.get(id)) === space);
};

export const wishSpaceId = (wish, lists = []) => {
  if (SPACE_IDS.includes(wish?.space)) return wish.space;
  const listsById = new Map(lists.map((list) => [list.id, list]));
  const spaceId = (wish?.listIds || [])
    .map((id) => listsById.get(id))
    .filter((list) => list && !isGeneralList(list))
    .map((list) => listSpace(list))
    .find((id) => SPACE_IDS.includes(id));
  return spaceId || "products";
};
