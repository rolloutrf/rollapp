export const BIRTHDAY_CALENDAR_ID = "birthdays";
export const BIRTHDAY_CALENDAR_TITLE = "Дни рождения";
export const BIRTHDAY_CALENDAR_PATH = `/app/planning?tab=calendar&space=${BIRTHDAY_CALENDAR_ID}`;

export const BIRTHDAY_CALENDAR_COLUMNS = [
  { id: "birthdays", title: "Дни рождения", complete: false, collapsed: false },
];

export const BIRTHDAY_RECURRENCE = { frequency: "yearly", until: "" };

export function birthdayCalendarTaskError(task) {
  if (!task?.dueOn) return "Укажите дату рождения";
  if ((task.contactIds || []).length > 1) return "Для дня рождения можно выбрать только одного человека";
  if (task.recurrence?.frequency !== "yearly" || task.recurrence.until) return "День рождения должен повторяться каждый год";
  return "";
}
