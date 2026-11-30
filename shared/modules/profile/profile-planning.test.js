import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_ENABLED_PLANNING_SECTIONS,
  enabledPlanningSectionIds,
  hasEnabledPlanningSections,
  isPlanningSectionEnabled,
  normalizeEnabledPlanningSections,
  resolvePlanningSectionId,
} from "./profile-planning.js";

test("planning sections are independently selectable without deleting legacy access", () => {
  assert.deepEqual(normalizeEnabledPlanningSections(), DEFAULT_ENABLED_PLANNING_SECTIONS);
  assert.deepEqual(normalizeEnabledPlanningSections(["todo", "notes", "todo", "unknown"]), ["notes", "todo"]);
  assert.deepEqual(enabledPlanningSectionIds({ enabled_planning_sections: [] }), []);
  assert.equal(hasEnabledPlanningSections({ enabledPlanningSections: [] }), false);
  assert.equal(isPlanningSectionEnabled({ enabledPlanningSections: ["calendar"] }, "calendar"), true);
  assert.equal(isPlanningSectionEnabled({ enabledPlanningSections: ["calendar"] }, "kanban"), false);
});

test("planning routes prefer Kanban and fall back to the first enabled section", () => {
  assert.equal(resolvePlanningSectionId({}, null), "kanban");
  assert.equal(resolvePlanningSectionId({ enabledPlanningSections: ["todo", "notes"] }, "todo"), "todo");
  assert.equal(resolvePlanningSectionId({ enabledPlanningSections: ["notes", "todo"] }, "calendar"), "notes");
  assert.equal(resolvePlanningSectionId({ enabledPlanningSections: [] }, "kanban"), null);
});
