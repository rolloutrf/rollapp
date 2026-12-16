// Access levels are cumulative. Older grants never acquire new permissions.
// Only these exact method/path pairs may reuse a key on the internal REST hop.
const routes = {
  legacy: {
    GET: ["me", "dashboard", "planning/spaces", "planning/tasks"],
    POST: ["planning/tasks", "wishes", "wishes/:id/fulfilled"],
    PATCH: ["planning/tasks/:id"],
  },
  workspace: {
    GET: ["planning/notes", "planning/notes/:id", "planning/canvas", "planning/canvas/:id", "catalog", "dashboard/purchases",
      "wishes/:id/media-note", "wishes/:id/marketplace-offers"],
    POST: ["planning/notes", "planning/spaces", "planning/columns", "planning/canvas", "lists"],
    PATCH: ["planning/notes/:id", "planning/canvas/:id", "planning/columns/:id", "planning/tasks/:id/move", "wishes/:id", "catalog/items/like"],
  },
  all: {
    GET: ["contacts", "contacts/:id", "people", "messenger/conversations", "messenger/conversations/:id/messages", "me/mood", "notifications", "rolls", "rolls/orders",
      "profile/:id/calendar", "profile/:id/announcements", "wishlist-business/:id/store", "wishlist-business/:id/offers",
      "wishlist-business/:id/sales", "wishlist-business/:id/page",
      "identity/content/:id", "identity/reports", "identity/reports/:id", "career/content/:id",
      "education/courses", "education/conferences", "education/coaching-sessions",
      "health/workouts", "health/medications", "health/lab-results", "health/trackers/sleep", "health/trackers/nutrition"],
    POST: ["contacts", "notifications/reminders", "notifications/read", "education/lists",
      "wishlist-business/:id/sales", "wishlist-business/:id/items",
      "education/courses", "education/conferences", "education/coaching-sessions",
      "health/workouts", "health/medications", "health/trackers/sleep", "health/trackers/nutrition"],
    PATCH: ["contacts/:id", "contacts/:id/favorite", "notifications/reminders/:id", "me/mood",
      "identity/content/:id", "career/content/:id", "education/courses/:id", "education/conferences/:id",
      "education/coaching-sessions/:id", "health/workouts/:id", "health/medications/:id",
      "health/trackers/sleep/:id", "health/trackers/nutrition/:id"],
  },
};

export const accessLevels = Object.keys(routes);

const matchers = accessLevels.map(level => Object.fromEntries(
  Object.entries(routes[level]).map(([method, paths]) => [
    method, new RegExp(`^/api/(?:${paths.join("|").replaceAll(":id", "[a-zA-Z0-9_-]{1,100}")})$`),
  ]),
));

export function allowsMcpRequest(method, path, scope, access = "legacy") {
  if (method !== "GET" && scope !== "write") return false;
  // Do not match named sibling operations as record IDs.
  if (/^\/api\/contacts\/fb-graph(?:\/|$)/i.test(path)) return false;
  if (method === "PATCH" && /\/(?:layout|reorder)$/.test(path)) return false;
  return matchers.some((matcher, i) => i <= accessLevels.indexOf(access) && matcher[method]?.test(path));
}
