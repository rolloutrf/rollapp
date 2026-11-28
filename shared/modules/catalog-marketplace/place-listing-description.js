const clean = value => typeof value === "string" ? value.trim() : "";

const sentence = value => /[.!?…]$/u.test(value) ? value : `${value}.`;

const capitalize = value => value ? `${value[0].toLocaleUpperCase("ru-RU")}${value.slice(1)}` : "";

function yandexCategory(place) {
  const links = Array.isArray(place?.links) ? place.links : [];
  const source = links.find(link => link?.type === "yandex-maps");
  return Array.isArray(source?.categories) ? clean(source.categories.find(Boolean)) : "";
}

export function describePlaceListing(place) {
  const existing = clean(place?.description);
  if (existing) return existing;

  const category = clean(place?.categoryLabel || place?.category_label || place?.category);
  const subcategory = clean(place?.subcategory);
  const distinctSubcategory = subcategory && subcategory.toLocaleLowerCase("ru-RU") !== category.toLocaleLowerCase("ru-RU")
    ? subcategory
    : "";
  const kind = capitalize(
    distinctSubcategory
      || (category && category.toLocaleLowerCase("ru-RU") !== "место" ? category : "")
      || yandexCategory(place)
      || category
      || "место",
  );
  const address = Array.isArray(place?.addresses) ? clean(place.addresses.find(value => clean(value))) : "";
  return address
    ? `${kind} в Санкт-Петербурге. Адрес: ${sentence(address)}`
    : `${kind} в подборке мест Санкт-Петербурга.`;
}
