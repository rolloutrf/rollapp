export const WISH_DEMAND_CITY = "Санкт-Петербург";
export const WISH_DEMAND_CATEGORIES = {
  coffee: "Кофе",
  granola: "Гранола",
  litter: "Кошачий наполнитель",
  bread: "Хлеб",
  detergents: "Бытовая химия",
  tea: "Чай",
};
export const WISH_DEMAND_CATEGORY_IDS = Object.keys(WISH_DEMAND_CATEGORIES);
export const WISH_DEMAND_MAX_QUANTITY = 20;
export const WISH_DEMAND_MIN_ACCOUNTS = 10;

export function wishDemandCycle(purchase) {
  return purchase.replenishment?.lastDecision ?? purchase.need.lastDecision ?? null;
}
