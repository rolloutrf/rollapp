import { SUBSCRIPTION_CALENDAR_ID, SUBSCRIPTION_REMINDER_KIND, SUBSCRIPTION_REMINDER_MAX_DAYS, SUBSCRIPTION_REMINDER_TIME } from "../../../shared/modules/calendar/subscription-calendar.js";

export const subscriptionReminderSourcePrefix = "calendar-subscription-charge:";
const reminderConfiguration = `jsonb_path_query_first(t.related_items, '$[*] ? (@.kind == "${SUBSCRIPTION_REMINDER_KIND}")')->'reminder'`;
const chargeTitle = (day) => `'Списание по подписке «' || t.title || '» · ' || to_char(${day},'DD.MM.YYYY')`;
const chargePath = (day) => `'/app/planning?tab=calendar&space=${SUBSCRIPTION_CALENDAR_ID}&view=day&date=' || to_char(${day},'YYYY-MM-DD')`;

// Keep the date predicates in parity with occursOn in planning-recurrence.js.
// Evaluate them in the same database statement that inserts the inbox notice.
export const subscriptionReminderSchedule = ({ enrolledOwnersOnly = false } = {}) => `
subscription_due AS (
  SELECT t.user_id, 'custom' AS kind, event.source_id,
    ${chargeTitle("charge.day")} AS title,
    c.scheduled_at, local.at::date AS local_day, local.at::time AS local_time,
    ${chargePath("charge.day")} AS action_path
  FROM planning_tasks t
  CROSS JOIN LATERAL (
    SELECT ${reminderConfiguration} AS reminder
  ) configuration
  JOIN pg_timezone_names zone ON zone.name = configuration.reminder->>'timeZone'
  CROSS JOIN clock c
  CROSS JOIN LATERAL (SELECT c.scheduled_at AT TIME ZONE zone.name AS at) local
  CROSS JOIN LATERAL (
    SELECT local.at::date + CASE WHEN configuration.reminder->>'daysBefore' ~ '^[0-9]{1,2}$'
      THEN (configuration.reminder->>'daysBefore')::int END AS day
  ) charge
  CROSS JOIN LATERAL (
    SELECT '${subscriptionReminderSourcePrefix}' || t.id || ':' || to_char(charge.day,'YYYY-MM-DD') AS source_id
  ) event
  WHERE t.space_id='${SUBSCRIPTION_CALENDAR_ID}' AND NOT t.archived
    ${enrolledOwnersOnly ? "AND t.user_id=ANY($1::text[])" : ""}
    AND t.id NOT LIKE 'apple-device:%' AND t.due_on <= charge.day
    AND t.updated_at <= c.scheduled_at AND local.at::time = time '${SUBSCRIPTION_REMINDER_TIME}'
    AND charge.day - local.at::date BETWEEN 0 AND ${SUBSCRIPTION_REMINDER_MAX_DAYS}
    AND CASE WHEN t.recurrence IS NULL
      THEN t.due_on = charge.day AND NOT COALESCE(t.completed, t.status='done')
      ELSE (COALESCE(t.recurrence->>'until','') = '' OR to_char(charge.day,'YYYY-MM-DD') <= t.recurrence->>'until')
        AND NOT (t.recurrence_completed_dates ? to_char(charge.day,'YYYY-MM-DD'))
        AND CASE t.recurrence->>'frequency'
          WHEN 'daily' THEN true
          WHEN 'weekdays' THEN extract(isodow FROM charge.day) BETWEEN 1 AND 5
          WHEN 'weekly' THEN (charge.day - t.due_on) % 7 = 0
          WHEN 'monthly' THEN extract(day FROM charge.day) = extract(day FROM t.due_on)
          WHEN 'yearly' THEN to_char(charge.day,'MM-DD') = to_char(t.due_on,'MM-DD')
          ELSE false END
    END
    AND NOT EXISTS (SELECT 1 FROM user_notifications n
      WHERE n.user_id=t.user_id AND n.kind='custom' AND n.source_id=event.source_id)
)`;

export const previewSubscriptionReminder = `
  INSERT INTO user_notifications (user_id,kind,source_id,title,scheduled_at,local_day,local_time,action_path)
  SELECT t.user_id,'custom','${subscriptionReminderSourcePrefix}preview:' || t.id,
    'Проверка · ' || ${chargeTitle("t.due_on")}, statement_timestamp(), clock.local_at::date, clock.local_at::time,
    ${chargePath("t.due_on")}
  FROM planning_tasks t
  JOIN pg_timezone_names zone ON zone.name = (${reminderConfiguration})->>'timeZone'
  CROSS JOIN LATERAL (SELECT date_trunc('minute',statement_timestamp() AT TIME ZONE zone.name) AS local_at) clock
  WHERE t.user_id=$1 AND t.id=$2 AND t.space_id='${SUBSCRIPTION_CALENDAR_ID}'
    AND t.due_on IS NOT NULL AND NOT t.archived
  ON CONFLICT (user_id,kind,source_id,local_day,local_time)
  DO UPDATE SET read_at=NULL RETURNING id`;
