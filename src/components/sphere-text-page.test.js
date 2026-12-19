import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../../", import.meta.url);

test("plain sphere pages share one centered content rail", async () => {
  const [styles, careerContent, aboutMe, fourQuestions, theses, lifeStrategy, developmentPlan, domain, mission, editableLifeStrategy] = await Promise.all([
    readFile(new URL("src/styles.css", root), "utf8"),
    readFile(new URL("src/modules/career/career-content.jsx", root), "utf8"),
    readFile(new URL("src/modules/career/about-me.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/four-questions.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/theses.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/life-strategy.jsx", root), "utf8"),
    readFile(new URL("src/modules/career/development-plan.jsx", root), "utf8"),
    readFile(new URL("src/modules/career/domain.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/mission.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/editable-life-strategy.jsx", root), "utf8"),
  ]);

  assert.match(
    styles,
    /\.sphere-text-page\s*\{[^}]*width:\s*min\(var\(--layout-text-width\),\s*100%\);[^}]*margin-inline:\s*auto;/su,
    "The shared text rail must own the desktop measure and centering",
  );
  assert.match(
    styles,
    /\.sphere-text-page\s*>\s*:is\([^)]*\.life-strategy-source,[^)]*\.about-me-questions,[^)]*\.four-questions[^)]*\)\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*none;/su,
    "Text-page children must fill the shared rail without their own width cap",
  );
  assert.match(
    styles,
    /\.sphere-tabs__content\s*>\s*section\s*\{\s*max-width:\s*var\(--layout-text-width\);\s*\}/u,
    "Fallback sections must use the shared reading measure",
  );
  assert.doesNotMatch(
    styles,
    /\.four-question__answer\s*\{[^}]*max-width:/su,
    "Four-question answers must not introduce a second text measure",
  );
  assert.match(styles, /\.sphere-text-page\s*\{[^}]*padding-block:\s*0;/su, "The page shell must own the ending space without nested padding");
  assert.doesNotMatch(
    fourQuestions,
    /<(?:ol|li)\b/u,
    "The unified four-question document must not add a prose list inset",
  );
  assert.match(
    fourQuestions,
    /<FourQuestionRichEditor\b/u,
    "Four-question content must use the shared document editor",
  );
  assert.match(
    developmentPlan,
    /<InlineDocument\b/u,
    "Development plan must use the shared freeform document editor",
  );

  for (const [label, source] of [
    ["editable Markdown pages", careerContent],
    ["About me", aboutMe],
    ["Four questions", fourQuestions],
    ["Theses", theses],
    ["standalone life strategy", lifeStrategy],
    ["Development plan", developmentPlan],
  ]) {
    assert.match(source, /className="sphere-text-page page-stack"/u, `${label} must use the shared text rail`);
  }

  for (const [label, source] of [
    ["Domain", domain],
    ["Mission", mission],
    ["Life strategy", editableLifeStrategy],
  ]) {
    assert.match(source, /<EditableMarkdownDocument/u, `${label} must use the shared editable Markdown page`);
  }
});
test("values and character traits share the centered checklist rail", async () => {
  const [containers, group, ...checklists] = await Promise.all([
    readFile(new URL("src/containers.css", root), "utf8"),
    readFile(new URL("src/modules/identity/identity-checklist.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/values.jsx", root), "utf8"),
    readFile(new URL("src/modules/identity/character-traits.jsx", root), "utf8"),
  ]);
  assert.match(containers, /\.identity-checklist[^{}]*\{[^}]*width:\s*100%;[^}]*max-width:\s*var\(--layout-form-width\);[^}]*margin-inline:\s*auto;/su);
  assert.match(group, /<ul role="list" aria-labelledby=\{id\}/u);
  for (const checklist of checklists) {
    assert.match(checklist, /className="identity-checklist\b/u);
    assert.equal([...checklist.matchAll(/<IdentityChecklistGroup\b/gu)].length, 2);
  }
});
