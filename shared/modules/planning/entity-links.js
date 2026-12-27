export const linkLabels = {
  wishlist: "Желание", goal: "Цель", project: "Проект", task: "Задача", event: "Событие",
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
  const match = /^(goal|project):(.{1,100})$/u.exec(key);
  if (!match || match[2].trim() !== match[2] || /[\x00-\x1f]/.test(key)) return null;
  return { key, kind: match[1], title: match[2] };
}

export function neighbors(edges, key) {
  return edges.flatMap(({source, target}) => source === key ? [target] : target === key ? [source] : []);
}
