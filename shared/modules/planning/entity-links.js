export const linkLabels = {
  value:"Ценность", result:"Результат", wallet:"Финансы", wishlist: "Желание", goal: "Цель", project: "Проект", task: "Задача", event: "Событие",
  contact: "Контакт", friend: "Друг", fundraiser: "Сбор", list: "Список желаний", group: "Группа желаний",
  board: "Доска", column: "Колонка Канбана", calendar: "Календарь", todo: "Список задач", note: "Заметка",
  "education-list": "Список обучения", "course-group": "Группа курсов",
  "education-group": "Группа обучения", "medication-group": "Группа препаратов",
  "note-group": "Группа заметок", canvas: "Холст",
  test: "Личностный тест", review: "Цикл оценки",
  course: "Курс", conference: "Конференция", coaching: "Коучинг", workout: "Тренировка",
  medication: "Препарат", "lab-result": "Анализ",
};

export function namedEntity(key) {
  const match = /^(goal|project|value|result):(.{1,100})$/u.exec(key);
  if (!match || match[2].trim() !== match[2] || /[\x00-\x1f]/.test(key)) return null;
  return { key, kind: match[1], title: match[2] };
}

// Directed labels read from the semantic source to its target, independently
// of the canonical key order used to keep one relationship per pair.
export const relationLabels = Object.freeze({
  related: "Без типа",
  helps: "Помогает достичь",
  part: "Является частью",
  depends: "Зависит от",
  requires: "Требует ресурсов",
  conflicts: "Противоречит",
  inspires: "Вдохновляет",
});

export function directedRelation(relation) {
  return Object.hasOwn(relationLabels, relation) && relation !== "related" && relation !== "conflicts";
}
