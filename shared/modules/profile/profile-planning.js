export const PROFILE_PLANNING_SECTION_IDS = Object.freeze([
  "notes",
  "kanban",
  "calendar",
  "todo",
  "canvas",
  "goals",
  "projects",
]);

// Planning tools are opt-in. Persisted arrays remain authoritative, so changing
// the default does not hide sections that an existing account already saved.
export const DEFAULT_ENABLED_PLANNING_SECTIONS = Object.freeze([]);

export function normalizeEnabledPlanningSections(value) {
  const requested = new Set(Array.isArray(value) ? value : DEFAULT_ENABLED_PLANNING_SECTIONS);
  return PROFILE_PLANNING_SECTION_IDS.filter((section) => requested.has(section));
}

export function enabledPlanningSectionIds(account) {
  const stored = account?.enabledPlanningSections ?? account?.enabled_planning_sections;
  return normalizeEnabledPlanningSections(stored);
}

export function isPlanningSectionEnabled(account, section) {
  return PROFILE_PLANNING_SECTION_IDS.includes(section)
    && enabledPlanningSectionIds(account).includes(section);
}

export function hasEnabledPlanningSections(account) {
  return enabledPlanningSectionIds(account).length > 0;
}

export function resolvePlanningSectionId(account, requested) {
  const enabled = enabledPlanningSectionIds(account);
  if (requested && enabled.includes(requested)) return requested;
  if (enabled.includes("kanban")) return "kanban";
  return enabled[0] || null;
}
