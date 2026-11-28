export const MEDIA_NOTE_MAX_LENGTH = 160_000;

const legacySections = [
  ["Краткое резюме", "summary", "summary"],
  ["Ключевые идеи", "keyIdeas", "key_ideas"],
  ["Цитаты и фрагменты", "quotes", "quotes"],
  ["Как применить", "applications", "applications"],
];

export function mediaNoteContent(note) {
  if (typeof note?.content === "string") return note.content;

  const sections = legacySections.flatMap(([title, clientKey, databaseKey]) => {
    const value = String(note?.[clientKey] ?? note?.[databaseKey] ?? "");
    return value.trim() ? [{ title, value }] : [];
  });
  if (sections.length === 1) return sections[0].value;
  return sections.map(({ title, value }) => `${title}\n${value}`).join("\n\n");
}
