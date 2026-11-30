import rules from "./profile-name-rules.json" with { type: "json" };

const { digraphs, letters, commonNames, latinFold } = rules;
const latinTokens = new RegExp(rules.latinTokens, "g");
const patronymicEnding = new RegExp(rules.patronymicEnding);

function cyrillicWord(word) {
  return word.replace(/[a-z]+/g, latin =>
    Object.hasOwn(commonNames, latin) ? commonNames[latin] : latin.replace(/ry$/, "rii").replace(latinTokens,
      value => digraphs[value] ?? letters[value] ?? [...value].map(letter => letters[letter]).join("")));
}

export function profileNameAddress(name, accountType = "personal") {
  // Strip Latin accents without changing Cyrillic й/ё.
  const words = String(name ?? "").normalize("NFKC").toLowerCase()
    .replace(/(\p{Script=Latin})/gu, letter => letter.normalize("NFD").replace(/\p{M}/gu, ""))
    .replace(/[łøđðþßæœ]/g, letter => latinFold[letter])
    .match(/[a-zа-яё0-9]+(?:-[a-zа-яё0-9]+)*/g)?.map(cyrillicWord) ?? [];
  if (accountType !== "business" && words.length > 1) {
    const [firstName, ...surname] = words;
    const patronymic = surname.findIndex(word => patronymicEnding.test(word));
    if (surname.length > 1 && patronymic >= 0) surname.splice(patronymic, 1);
    words.splice(0, words.length, ...surname, firstName);
  }
  return words.join("-").slice(0, 70).replace(/-+$/, "") || "профиль";
}
