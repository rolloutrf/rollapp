import { z } from "zod";
import { normalizeEnabledPlanningSections, PROFILE_PLANNING_SECTION_IDS } from "../../../shared/modules/profile/profile-planning.js";

// Additive and deliberately separate from verify-only production startup.
export const profilePlanningSectionsColumn = "ALTER TABLE users ADD COLUMN IF NOT EXISTS enabled_planning_sections TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]";
export const profilePlanningSectionsDefault = "ALTER TABLE users ALTER COLUMN enabled_planning_sections SET DEFAULT ARRAY[]::TEXT[]";

export const profilePlanningSectionsPatchSchema = z.array(z.enum(PROFILE_PLANNING_SECTION_IDS))
  .max(PROFILE_PLANNING_SECTION_IDS.length);

export async function saveProfilePlanningSections(query, userId, sections) {
  const { rows: [user] } = await query(
    "UPDATE users SET enabled_planning_sections=$2::text[] WHERE id=$1 RETURNING *",
    [userId, normalizeEnabledPlanningSections(sections)],
  );
  return user;
}
