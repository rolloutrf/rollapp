export const factors = {
  impact: "Влияние на жизнь",
  alignment: "Соответствие ценностям",
  effort: "Потребность в ресурсах",
  urgency: "Срочность",
};

export function strategicScore(details) {
  const values = Object.keys(factors).map(key => Number(details?.[key]));
  if (!values.every(v => Number.isInteger(v) && v >= 1 && v <= 5)) return null;
  const [impact, alignment, effort, urgency] = values;
  return Math.round((impact + alignment + urgency + (6 - effort) - 4) * 100 / 16);
}

export const contributes = relation => ["related","part","helps"].includes(relation);
