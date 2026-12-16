import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { checkUiComposition } from "./check-ui-compositions.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => readFile(path.join(root, file), "utf8");
const readOptional = async (file) => {
  try {
    return await read(file);
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    throw error;
  }
};

const [configText, packageText, appRouter, agents, coachingSessionsSource, conferencesSource, coursesSource, lifeStrategySource, labResultsSource, performanceReviewSource, medicationsSource, workoutsSource, theme, typeset, legacyStyles, html, main, vite, jsconfigText] = await Promise.all([
  read("components.json"),
  read("package.json"),
  read("src/App.jsx"),
  readOptional("AGENTS.md"),
  read("src/modules/education/coaching-sessions.jsx"),
  read("src/modules/education/conferences.jsx"),
  read("src/modules/education/courses.jsx"),
  read("src/modules/identity/life-strategy.jsx"),
  read("src/modules/health/lab-results.jsx"),
  read("src/modules/career/performance-review.jsx"),
  read("src/modules/health/medications.jsx"),
  read("src/modules/health/workouts.jsx"),
  read("src/index.css"),
  read("src/typeset.css"),
  read("src/styles.css"),
  read("index.html"),
  read("src/applications/mount.jsx"),
  read("vite.config.js"),
  read("jsconfig.json"),
]);
const appSources = [
  "src/modules/access/private-sphere-route.jsx",
  "src/modules/access/sphere-access.jsx",
  "src/modules/assistant/gift-suggestions.jsx",
  "src/modules/auth/auth-pages.jsx",
  "src/modules/auth/session.jsx",
  "src/modules/card/price.jsx",
  "src/modules/card/wish-card.jsx",
  "src/modules/card/wish-details.jsx",
  "src/modules/catalog-marketplace/catalog-scope.jsx",
  "src/modules/catalog-marketplace/place-listings.jsx",
  "src/modules/catalog-marketplace/store-cats.jsx",
  "src/modules/catalog-marketplace/wish-catalog.jsx",
  "src/modules/categories/collection-navigation.jsx",
  "src/modules/categories/wish-spaces.jsx",
  "src/modules/checkout/store-page.jsx",
  "src/modules/contacts/contacts-page.jsx",
  "src/modules/identification/phone-otp.jsx",
  "src/modules/loyalty/wish-reward.jsx",
  "src/modules/planning/planning-fab.jsx",
  "src/modules/profile/profile-avatar.jsx",
  "src/modules/profile/profile-editor.jsx",
  "src/modules/profile/profile-hero.jsx",
  "src/modules/profile/profile-portrait.jsx",
  "src/modules/profile/profile-redirect.jsx",
  "src/modules/profile/profile-settings.jsx",
  "src/modules/profile/public-pages.jsx",
  "src/modules/profile/public-profile-hero.jsx",
  "src/modules/shell/app-chrome.jsx",
  "src/modules/shell/app-shell.jsx",
  "src/modules/shell/brand.jsx",
  "src/modules/shell/document-scroll.jsx",
  "src/modules/shell/global-share.jsx",
  "src/modules/shell/home-path.jsx",
  "src/modules/shell/page-feedback.jsx",
  "src/modules/shell/screen-navigation.jsx",
  "src/modules/shell/service-menu.jsx",
  "src/modules/shell/sphere-page.jsx",
  "src/modules/shell/toast.jsx",
  "src/modules/shell/use-async.jsx",
  "src/modules/social/friends-link.jsx",
  "src/modules/social/friends-page.jsx",
  "src/modules/wishlist/media-notes.jsx",
  "src/modules/wishlist/public-wishlist.jsx",
  "src/modules/wishlist/wish-actions.jsx",
  "src/modules/wishlist/wish-delete-alert.jsx",
  "src/modules/wishlist/wish-editor.jsx",
  "src/modules/wishlist/wish-form-data.jsx",
  "src/modules/wishlist/wish-group.jsx",
  "src/modules/wishlist/wish-navigation.jsx",
  "src/modules/wishlist/wish-preview.jsx",
  "src/modules/wishlist/wishes-page.jsx"
];
const surfaces = Object.fromEntries(await Promise.all(appSources.map(async file => [file, await read(file)])));
const app = [...Object.values(surfaces), appRouter].join("\n");
function appComponentSource(file, name, endName) {
  const source = surfaces[file];
  const start = source.indexOf("function " + name + "(");
  assert(start >= 0, name + " must exist in " + file);
  const end = endName ? source.indexOf("function " + endName + "(", start + 1) : -1;
  return source.slice(start, end === -1 ? undefined : end);
}
const spacing = await read("src/spacing.css");
const pageActionButton = await read("src/components/page-action-button.jsx");
assert.match(pageActionButton, /cn\(className, "min-h-\(--layout-control-size\) rounded-full px-6"\)/, "PageActionButton must use the shared control token and 24px padding after caller classes");
assert.deepEqual([...spacing.matchAll(/--layout-control-size\s*:\s*([^;{}]+)/g)].map((match) => match[1].trim()), ["3rem"], "Navigation must have exactly one 48px size declaration, without responsive or local rebinding");
assert(!/--layout-(?:navigation|planning)-control\b/.test(spacing), "Do not restore separate navigation/planning control scales");
const controlBar = await read("src/components/control-bar.jsx");
assert.match(controlBar, /data-control-bar/, "ControlBar must expose the shared sizing boundary");
for (const [file, classes] of [
  ["src/modules/shell/app-chrome.jsx", ["global-app-chrome", "mobile-app-navigation"]],
  ["src/modules/planning/planning-fab.jsx", ["planning-fab-controls"]],
  ["src/modules/calendar/planning-calendar.jsx", ["schedule-toolbar"]],
  ["src/modules/daily-todo/planning-daily-todo.jsx", ["daily-todo__toolbar"]],
  ["src/components/content-page.jsx", ["mobile-content-page__nav"]],
  ["src/components/mobile-form-pages.jsx", ["mobile-content-page__nav"]],
]) {
  const source = await read(file);
  for (const name of classes) assert.match(source, new RegExp(`<ControlBar\\b[^>]*className="${name}"`), `${file}: ${name} must use ControlBar`);
}
const dailyTodo = await read("src/modules/daily-todo/planning-daily-todo.jsx");
const dayRibbon = await read("src/components/planning-day-ribbon.jsx");
assert.match(dailyTodo, /<PlanningDayRibbon\b/, "To Do must use the shared day ribbon");
assert.match(dayRibbon, /<div\b[^>]*className="daily-todo__ribbon horizontal-tile-scroller"/, "Desktop date content tiles must stay outside 48px ControlBar geometry");
assert.match(dayRibbon, /data-list-tile="" className="daily-todo__day"/, "Desktop dates must use the shared standard tile styling");
assert.match(await read("src/modules/categories/wish-list-navigation.jsx"), /list-tabs horizontal-tile-scroller/, "Wishlist must share tile-rail edges with day ribbons");
for (const file of ["education/education-lists", "health/medications", "identity/identity-reports-page", "health/lab-results", "career/performance-review"]) {
  const source = await read(`src/modules/${file}.jsx`);
  assert.match(source, /<WishListNavigation\b/, `${file}: reuse the Wishlist tile rail and per-tile actions`);
  assert.doesNotMatch(source, />\s*Настрой(?:ки|ть) (?:списка|список|группы)\s*<\//, `${file}: keep list settings on the tile`);
}
assert.doesNotMatch(await read("src/modules/daily-todo/planning-daily-todo.css"), /mask(?:-image)?\s*:/, "Day rails cannot add a local fading mask");
assert.match(agents, /Use `PageActionButton`/, "Workspace instructions must document the shared text-action button contract");
const config = JSON.parse(configText);
const packageJson = JSON.parse(packageText);
assert.equal(packageJson.scripts.test, "npm run test:unit", "Default tests must stay database-free");
assert.equal(packageJson.scripts.check, "npm run check:release", "Default checks must use the safe release suite");
assert.equal(packageJson.scripts["check:comprehensive"], "node scripts/check-comprehensive.mjs", "Full application audits must retain their complete UI runner");
assert(packageJson.devDependencies.shadcn && !packageJson.dependencies.shadcn, "The shadcn CLI belongs to development tooling, not the runtime image");
assert.equal(packageJson.scripts["test:controls"], "node scripts/control-size-smoke.mjs", "Control geometry must have a required browser check");
assert(packageJson.scripts["check:release"].includes("npm run test:controls"), "Every release must run the control geometry check");
assert.equal(packageJson.scripts["test:details"], "node scripts/detail-actions-smoke.mjs", "Detail action rows must have a required browser check");
assert(packageJson.scripts["check:release"].includes("npm run test:details"), "Every release must run detail action geometry checks");
assert.equal(packageJson.scripts["test:form-actions"], "node scripts/form-actions-smoke.mjs", "Native forms must have a browser geometry check");
assert(packageJson.scripts["check:release"].includes("npm run test:form-actions"), "Every release must verify Save and Back scroll together");
assert(packageJson.scripts["check:release"].includes("npm run test:text-edit"), "Every release must verify prose editing, links and text selection");
const jsconfig = JSON.parse(jsconfigText);

assert.equal(config.$schema, "https://ui.shadcn.com/schema.json", "components.json must use the official schema");
assert.equal(config.style, "base-nova", "shadcn style must remain base-nova");
assert.equal(config.rsc, false, "Vite components must not be generated as RSC");
assert.equal(config.tsx, false, "This JavaScript project must generate JSX components");
assert.equal(config.iconLibrary, "lucide", "shadcn components must use the configured Lucide icon library");
assert.equal(config.rtl, false, "The application is not configured for RTL output");
assert.equal(config.tailwind?.config, "", "Tailwind v4 must not point to a legacy config file");
assert.equal(config.tailwind?.baseColor, "neutral", "shadcn base color must remain neutral");
assert.equal(config.tailwind?.cssVariables, true, "shadcn CSS-variable theming must stay enabled");
assert.equal(config.tailwind?.css, "src/index.css", "components.json must point at the canonical theme");
assert.equal(config.tailwind?.prefix, "", "shadcn utility classes must not use an undeclared prefix");
assert.deepEqual(config.aliases, {
  components: "@/components",
  utils: "@/lib/utils",
  ui: "@/components/ui",
  lib: "@/lib",
  hooks: "@/hooks",
}, "shadcn aliases must stay aligned with the Vite project");

assert.match(vite, /import tailwindcss from ["']@tailwindcss\/vite["']/, "Vite must load Tailwind v4's official plugin");
assert.match(vite, /plugins:\s*\[\s*react\(\),\s*tailwindcss\(\)(?=\s*[,\]])/, "Tailwind must be enabled in the Vite plugin list");
assert.match(vite, /["']@["']:\s*path\.resolve\(import\.meta\.dirname,\s*["']\.\/src["']\)/, "Vite must resolve the configured @ alias");
assert.deepEqual(jsconfig.compilerOptions?.paths?.["@/*"], ["./src/*"], "jsconfig must resolve the same @ alias");

const dependencies = {
  ...packageJson.dependencies,
  ...packageJson.devDependencies,
};
for (const dependency of [
  "@base-ui/react",
  "@fontsource-variable/geist",
  "@tailwindcss/vite",
  "class-variance-authority",
  "clsx",
  "lucide-react",
  "shadcn",
  "tailwind-merge",
  "tailwindcss",
  "tw-animate-css",
]) {
  assert(dependencies[dependency], `Official shadcn dependency is missing: ${dependency}`);
}
for (const dependency of Object.keys(dependencies)) {
  assert(!dependency.startsWith("@radix-ui/"), `Base Nova must not mix in a direct Radix dependency: ${dependency}`);
}

for (const marker of [
  '@import "tailwindcss"',
  '@import "tw-animate-css"',
  '@import "shadcn/tailwind.css"',
  "@theme inline",
  ":root",
  ".dark",
  "--radius: 0.625rem",
]) {
  assert(theme.includes(marker), `Canonical shadcn theme is missing ${marker}`);
}
assert.match(theme, /--text-xs:\s*0\.8125rem;/, "The smallest shadcn text token must be 13px");
assert.match(theme, /--text-xs--line-height:\s*1rem;/, "The 13px shadcn text token must keep a compact 16px line height");
assert.match(theme, /--font-body:\s*var\(--font-sans\);/, "Rollapp body copy must use the shared sans-serif family");
assert.match(theme, /--text-rollapp-body:\s*1\.125rem;/, "Rollapp primary body copy must remain 18px");
assert.match(theme, /--text-rollapp-body--line-height:\s*1\.75rem;/, "Rollapp primary body copy must retain its 28px reading line height");
assert.match(typeset, /\.typeset-rollapp\s*\{[\s\S]*?--typeset-font-body:\s*var\(--font-body\);[\s\S]*?--typeset-size:\s*var\(--text-rollapp-body\);[\s\S]*?--typeset-leading:\s*var\(--text-rollapp-body--line-height\);/, "The Rollapp content preset must consume the canonical body tokens");
assert.match(typeset, /&:where\(p, li\)\s*\{[\s\S]*?font-weight:\s*400;[\s\S]*?letter-spacing:\s*0;[\s\S]*?text-wrap:\s*pretty;/, "Rollapp body copy must remain regular, untracked, and readable");
assert.match(typeset, /&:where\(h1 \+ p, h2 \+ p\)\s*\{[\s\S]*?color:\s*var\(--foreground\);/, "Rollapp lead paragraphs must use the same foreground as body copy");
assert.match(typeset, /\.not-typeset,[\s\S]*?\[data-not-typeset\]/, "Typeset must expose the official component opt-out contract");
assert.match(typeset, /&:where\(p\)\s*\{[\s\S]*?margin-block-start:\s*var\(--typeset-flow\);[\s\S]*?margin-block-end:\s*0;/, "Paragraph spacing must flow in one direction from the shared flow token");
assert.match(typeset, /&:where\(:is\(h1, h2, h3, h4, h5, h6, \[data-nested-leaf-heading\]\) \+ :not\(\[data-type="nestedBlock"\]\), :is\(h1, h2, h3, h4, h5, h6, \[data-nested-leaf-heading\]\) \+ \[data-type="nestedBlock"\] > :nth-child\(1 of :not\(:where\(\.ProseMirror-widget\)\)\)\)\s*\{[\s\S]*?margin-block-start:\s*1em;/, "Headings must own the tighter gap, projected through logical block wrappers");
assert.match(typeset, /&:where\(hr\)\s*\{[\s\S]*?margin-block-start:\s*calc\(var\(--typeset-flow\) \* 2\.4\);[\s\S]*?margin-block-end:\s*0;/, "Dividers must derive their one-directional spacing from the shared flow token");
assert.match(typeset, /&:where\(ul > li\)::marker,[\s\S]*?&:where\(ol > li\)::marker\s*\{[\s\S]*?color:\s*var\(--foreground\);/, "List markers must inherit the neutral prose foreground instead of introducing a blue accent");
assert.match(typeset, /&:where\(ul\.contains-task-list\)\s*\{[\s\S]*?list-style-type:\s*none;[\s\S]*?padding-inline-start:\s*0\.25em;/, "GFM task lists must use the official shadcn\/typeset layout");
assert.match(lifeStrategySource, /import \{ Checkbox \} from "@\/components\/ui\/checkbox";/, "GFM task lists must use the installed shadcn Checkbox primitive");
assert.match(typeset, /\.typeset-rollapp \.task-list-item \[data-slot="checkbox"\]\s*\{[\s\S]*?margin-block-start:\s*0\.125rem;/, "GFM task checkboxes must align with the first line of their label");
assert.doesNotMatch(lifeStrategySource, /<input\s+type="checkbox"/, "GFM task lists must not fall back to a native checkbox skin");
assert.doesNotMatch(lifeStrategySource, /<Checkbox(?:(?!\/>)[\s\S])*?className="[^"]*\bsize-/, "GFM task checkboxes must not override the official shadcn geometry with local utilities");
assert.doesNotMatch(typeset, /:last-child\b|:has\(|:empty\b/, "Typeset layout must remain append-stable without forward-looking selectors");
assert.doesNotMatch(lifeStrategySource, /life-strategy-source__space/, "Markdown blank lines must not render spacer elements");
assert.doesNotMatch(lifeStrategySource, /<hr\b/, "Markdown thematic breaks must not render decorative lines");
assert.match(lifeStrategySource, /<ul className=\{taskList \? "contains-task-list" : undefined\}>/, "Markdown lists must render semantic ul elements");
assert.match(lifeStrategySource, /<li className=\{taskList \? "task-list-item" : undefined\}/, "Markdown lists must render semantic li elements");
assert.doesNotMatch(lifeStrategySource, /life-strategy-source__(?:bullet|check|quote|divider|image|heading|text|paragraph)/, "Markdown content must not recreate shadcn\/typeset primitives with custom CSS hooks");
assert.doesNotMatch(legacyStyles, /\.life-strategy-source__(?:bullet|check|quote|divider|image|heading|text|paragraph)/, "Legacy CSS must not skin shadcn\/typeset content primitives");
assert.doesNotMatch(legacyStyles, /\.life-strategy-source\s+a\b/, "Markdown links must inherit the shadcn\/typeset theme treatment");
assert.doesNotMatch(legacyStyles, /\.life-strategy(?:__|\s*\{)/, "The retired custom life-strategy skin must not return");
for (const [source, label] of [[coachingSessionsSource, "CoachingSessions"], [conferencesSource, "Conferences"], [coursesSource, "Courses"], [labResultsSource, "LabResults"], [performanceReviewSource, "PerformanceReview"], [medicationsSource, "Medications"], [workoutsSource, "Workouts"]]) {
  assert.doesNotMatch(source, /\bspace-[xy]-/, `${label} must use flex/grid gap instead of space-* utilities`);
  assert.match(source, /not-typeset rollapp-body/, `${label} must opt its shadcn composition out of prose styling`);
}
if (agents) {
  for (const rule of [
    "--typeset-size`, `--typeset-leading`, and `--typeset-flow",
    "margin-block-start",
    "not-typeset",
    "do not use `space-x-*` or `space-y-*`",
    "`1.125rem/1.75rem` (`18px/28px`)",
  ]) {
    assert(agents.includes(rule), `Workspace typography rules must document ${rule}`);
  }
}
assert.doesNotMatch(typeset, /@media \(max-width:\s*640px\)[\s\S]*?(?:--typeset-size|\.rollapp-body\s*\{[\s\S]*?font-size)/, "Rollapp mobile body copy must not override the shared 18px/28px tokens");
assert.match(legacyStyles, /body\s*\{[^}]*font-size:\s*var\(--text-rollapp-body\);[^}]*line-height:\s*var\(--text-rollapp-body--line-height\);/, "The application body must inherit the canonical 18px/28px tokens");
assert.match(typeset, /@layer utilities\s*\{[\s\S]*?\.rollapp-body\s*\{[\s\S]*?font-family:\s*var\(--font-body\);[\s\S]*?font-size:\s*var\(--text-rollapp-body\);[\s\S]*?font-weight:\s*400;[\s\S]*?letter-spacing:\s*0;[\s\S]*?line-height:\s*var\(--text-rollapp-body--line-height\);/, "Application surfaces must expose the canonical body utility");
assert.doesNotMatch(theme, /--text-body(?:--line-height)?:/, "Canonical Rollapp theme tokens must not collide with the legacy Wishlist --text-body token");
assert.match(legacyStyles, /--text-caption:\s*13px;/, "The smallest legacy caption token must be 13px");
const authSurfaces = [...app.matchAll(/className="([^"]*\bauth-page\b[^"]*)"/g)];
assert(authSurfaces.length > 0, "Authentication surfaces must be present");
for (const [, classes] of authSurfaces) {
  assert(classes.split(/\s+/).includes("rollapp-body"), "Every authentication surface must use the canonical body utility");
}
for (const surface of [
  'className="contact-detail-drawer rollapp-body ',
  'className="profile-settings-dialog rollapp-body ',
  'className="not-found rollapp-body"',
]) {
  assert(app.includes(surface), `Non-Wishlist surface is missing canonical body typography: ${surface}`);
}
for (const page of ["TabbedSpherePage", "ContactsSpherePage", "FriendsPage"]) {
  const start = app.indexOf(`function ${page}(`);
  assert.notEqual(start, -1, `Missing ${page} composition`);
  const end = app.indexOf("\nfunction ", start + 1);
  assert.match(app.slice(start, end === -1 ? undefined : end), /app-page[^"`]*typeset typeset-rollapp/, `${page} must use the Rollapp content preset`);
}
assert.match(legacyStyles, /\.contact-card__bio-text\s*\{[\s\S]*?white-space:\s*normal;[\s\S]*?overflow-wrap:\s*anywhere;[\s\S]*?text-wrap:\s*pretty;/, "Contact roles must wrap inside their cards");
assert.match(legacyStyles, /\.contact-card__avatar\s*\{[\s\S]*?grid-column:\s*1;[\s\S]*?justify-self:\s*start;/, "Contact avatars must stay aligned to the left edge of every card");
for (const match of app.matchAll(/className=(?:"([^"]*wishes-page[^"]*)"|\{`([^`]*wishes-page[^`]*)`\})/g)) {
  assert(!`${match[1] || ""}${match[2] || ""}`.includes("typeset"), "Wishlist typography must remain outside the Rollapp content preset");
}
assert.doesNotMatch(performanceReviewSource, /text-\[15px\]|leading-\[1\.75\]/, "Performance review body copy must inherit the shared Rollapp body utility");
const reviewBlocksSource = performanceReviewSource.slice(
  performanceReviewSource.indexOf("function ReviewBlocks"),
  performanceReviewSource.indexOf("function hasMeaningfulContent"),
);
assert.match(reviewBlocksSource, /className="flex flex-col gap-5 text-foreground"/, "Performance review narrative copy must use the canonical foreground and parent gap utilities");
assert.doesNotMatch(reviewBlocksSource, /text-muted-foreground/, "Performance review narrative copy must not use the muted foreground");
for (const marker of [
  ".development-plan p",
  ".development-plan li",
  ".four-question__answer p",
  ".mission-text p:not(.mission-text__label)",
  ".mission-text li",
  "Non-Wishlist narrative copy consumes the shared body contract",
  ".hogan-report__section-heading > p",
  ".gallup-report-prose p",
]) {
  assert(legacyStyles.includes(marker), `Non-Wishlist body coverage is missing ${marker}`);
}
const narrativeContractStart = legacyStyles.indexOf("Non-Wishlist narrative copy consumes the shared body contract");
const narrativeContractEnd = legacyStyles.indexOf("Shared Wishlist catalog.", narrativeContractStart);
const narrativeContract = legacyStyles.slice(narrativeContractStart, narrativeContractEnd);
assert.match(narrativeContract, /color:\s*var\(--foreground\);/, "Non-Wishlist narrative copy must use the canonical foreground color");
assert.match(spacing, /\.wishes-page__identity\s*\{\s*gap: var\(--layout-profile-gap\)/, "Profile headers and settings must use the shared avatar-to-name gap");
assert(spacing.includes('var(--layout-page-gap)'), "Page compositions must use the shared page gap");
assert(theme.includes('@import "./spacing.css"'), "The application must load the shared spacing system");

function tokenBlock(selector) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = theme.match(new RegExp(`(?:^|\\n)${escapedSelector}\\s*\\{([\\s\\S]*?)\\n\\}`, "m"));
  assert(match, `Canonical shadcn theme is missing the ${selector} token block`);
  return Object.fromEntries(
    [...match[1].matchAll(/^\s*(--[\w-]+):\s*([^;]+);\s*$/gm)].map((token) => [token[1], token[2].trim()]),
  );
}

assert.deepEqual(tokenBlock(":root"), {
  "--background": "oklch(1 0 0)",
  "--foreground": "oklch(0.145 0 0)",
  "--card": "oklch(1 0 0)",
  "--card-foreground": "oklch(0.145 0 0)",
  "--popover": "oklch(1 0 0)",
  "--popover-foreground": "oklch(0.145 0 0)",
  "--primary": "oklch(0.205 0 0)",
  "--primary-foreground": "oklch(0.985 0 0)",
  "--secondary": "oklch(0.97 0 0)",
  "--secondary-foreground": "oklch(0.205 0 0)",
  "--muted": "oklch(0.97 0 0)",
  "--muted-foreground": "oklch(0.5 0 0)",
  "--accent": "oklch(0.97 0 0)",
  "--accent-foreground": "oklch(0.205 0 0)",
  "--destructive": "oklch(0.51 0.21 27.325)",
  "--border": "oklch(0.922 0 0)",
  "--input": "oklch(0.922 0 0)",
  "--ring": "oklch(0.708 0 0)",
  "--chart-1": "oklch(0.87 0 0)",
  "--chart-2": "oklch(0.556 0 0)",
  "--chart-3": "oklch(0.439 0 0)",
  "--chart-4": "oklch(0.371 0 0)",
  "--chart-5": "oklch(0.269 0 0)",
  "--radius": "0.625rem",
  "--sidebar": "oklch(0.985 0 0)",
  "--sidebar-foreground": "oklch(0.145 0 0)",
  "--sidebar-primary": "oklch(0.205 0 0)",
  "--sidebar-primary-foreground": "oklch(0.985 0 0)",
  "--sidebar-accent": "oklch(0.97 0 0)",
  "--sidebar-accent-foreground": "oklch(0.205 0 0)",
  "--sidebar-border": "oklch(0.922 0 0)",
  "--sidebar-ring": "oklch(0.708 0 0)",
}, "Keep the neutral preset with the documented contrast-safe Rollapp text tokens");

assert.deepEqual(tokenBlock(".dark"), {
  "--background": "oklch(0.145 0 0)",
  "--foreground": "oklch(0.985 0 0)",
  "--card": "oklch(0.205 0 0)",
  "--card-foreground": "oklch(0.985 0 0)",
  "--popover": "oklch(0.205 0 0)",
  "--popover-foreground": "oklch(0.985 0 0)",
  "--primary": "oklch(0.922 0 0)",
  "--primary-foreground": "oklch(0.205 0 0)",
  "--secondary": "oklch(0.269 0 0)",
  "--secondary-foreground": "oklch(0.985 0 0)",
  "--muted": "oklch(0.269 0 0)",
  "--muted-foreground": "oklch(0.708 0 0)",
  "--accent": "oklch(0.269 0 0)",
  "--accent-foreground": "oklch(0.985 0 0)",
  "--destructive": "oklch(0.704 0.191 22.216)",
  "--border": "oklch(1 0 0 / 10%)",
  "--input": "oklch(1 0 0 / 15%)",
  "--ring": "oklch(0.556 0 0)",
  "--chart-1": "oklch(0.87 0 0)",
  "--chart-2": "oklch(0.556 0 0)",
  "--chart-3": "oklch(0.439 0 0)",
  "--chart-4": "oklch(0.371 0 0)",
  "--chart-5": "oklch(0.269 0 0)",
  "--sidebar": "oklch(0.205 0 0)",
  "--sidebar-foreground": "oklch(0.985 0 0)",
  "--sidebar-primary": "oklch(0.488 0.243 264.376)",
  "--sidebar-primary-foreground": "oklch(0.985 0 0)",
  "--sidebar-accent": "oklch(0.269 0 0)",
  "--sidebar-accent-foreground": "oklch(0.985 0 0)",
  "--sidebar-border": "oklch(1 0 0 / 10%)",
  "--sidebar-ring": "oklch(0.556 0 0)",
}, "The dark tokens must exactly match the official neutral preset");

for (const token of ["--muted", "--radius", "--radius-sm", "--radius-lg"]) {
  assert(
    !new RegExp(`^\\s*${token.replaceAll("-", "\\-")}:`, "m").test(legacyStyles),
    `Legacy CSS must not redeclare the official shadcn token ${token}`,
  );
}
assert.doesNotMatch(legacyStyles, /--brand-logo-(?:left|right|center):/, "The retired multicolor CSS logo tokens must not return");
for (const component of ["Alert", "Badge", "Button", "Card", "Accordion", "Input", "Spinner", "DropdownMenu", "AlertDialog"]) {
  assert(new RegExp(`<${component}\\b`).test(labResultsSource), `LabResults must compose the official shadcn ${component}`);
}
assert.match(labResultsSource, /<WishListNavigation\b/, "LabResults must use the shared list tile navigation");
const snippetMediaSource = await read("src/modules/card/collection-snippet-media.jsx");
assert.match(snippetMediaSource, /import \{ Badge \} from "@\/components\/ui\/badge"/, "CollectionSnippetBadge must use the official Badge primitive");
assert.match(snippetMediaSource, /<Badge\b/, "CollectionSnippetBadge must compose the official Badge");
const snippetLinkSource = await read("src/modules/card/collection-snippet-link.jsx");
assert.match(snippetLinkSource, /cn\(buttonVariants\(/, "Snippet links must merge official button variants through cn");
assert.match(coachingSessionsSource, /<CollectionSnippetLink\b/, "Coaching must use the shared wrapping snippet link");
assert.match(JSON.parse(packageText).scripts["check:release"], /npm run test:snippets/, "The complete snippets matrix must remain a release gate");

for (const component of ["Alert", "CollectionSnippetBadge", "Button", "Card", "Field", "Input", "Select", "Spinner", "Textarea"]) {
  assert(new RegExp(`<${component}\\b`).test(coachingSessionsSource), `CoachingSessions must compose the official shadcn ${component}`);
  assert(new RegExp(`<${component}\\b`).test(coursesSource), `Courses must compose the official shadcn ${component}`);
  assert(new RegExp(`<${component}\\b`).test(conferencesSource), `Conferences must compose the official shadcn ${component}`);
  assert(new RegExp(`<${component}\\b`).test(medicationsSource), `Medications must compose the official shadcn ${component}`);
  assert(new RegExp(`<${component}\\b`).test(workoutsSource), `Workouts must compose the official shadcn ${component}`);
}
for (const [source, name] of [[coachingSessionsSource, "CoachingSessions"], [coursesSource, "Courses"], [conferencesSource, "Conferences"], [medicationsSource, "Medications"], [labResultsSource, "LabResults"]]) {
  assert.match(source, /<EmptyState\b/, `${name} must use the shared empty section`);
  assert.doesNotMatch(source, /<Empty\b/, `${name} must not duplicate the shared empty section`);
}
for (const [source, name] of [[coachingSessionsSource, "CoachingSessions"], [coursesSource, "Courses"], [conferencesSource, "Conferences"]]) {
  assert(/<EducationSectionHeader\b/.test(source), `${name} must expose the shared primary section actions`);
}
assert.match(workoutsSource, /<HealthDayEmpty\b/, "Workouts must use the shared day empty state");
assert.match(workoutsSource, /<HealthDayNavigation\b/, "Workouts must expose the shared day actions");
for (const source of [coachingSessionsSource, coursesSource, conferencesSource, medicationsSource, workoutsSource]) {
  assert(/<Drawer\b/.test(source), "Data cards must create and edit in the official shadcn Drawer");
}
assert.doesNotMatch(coachingSessionsSource, /<button\b/, "CoachingSessions interactive controls must use shadcn primitives");
assert.doesNotMatch(coachingSessionsSource, /className="[^"]*\bcoaching(?:-|__)/, "CoachingSessions must use shadcn utilities instead of a custom component skin");
assert.doesNotMatch(coursesSource, /<button\b/, "Courses interactive controls must use shadcn primitives");
assert.doesNotMatch(coursesSource, /className="[^"]*\bcourses?(?:-|__)/, "Courses must use shadcn utilities instead of a custom component skin");
assert.doesNotMatch(conferencesSource, /<button\b/, "Conferences interactive controls must use shadcn primitives");
assert.doesNotMatch(conferencesSource, /className="[^"]*\bconferences?(?:-|__)/, "Conferences must use shadcn utilities instead of a custom component skin");
assert.doesNotMatch(medicationsSource, /<button\b/, "Medications interactive controls must use shadcn primitives");
assert.doesNotMatch(medicationsSource, /className="[^"]*\bmedications?(?:-|__)/, "Medications must use shadcn utilities instead of a custom component skin");
assert.doesNotMatch(workoutsSource, /<button\b/, "Workouts interactive controls must use shadcn primitives");
assert.doesNotMatch(workoutsSource, /className="[^"]*\bworkouts?(?:-|__)/, "Workouts must use shadcn utilities instead of a custom component skin");
assert.doesNotMatch(labResultsSource, /<(?:button|details|summary)\b/, "LabResults interactive controls must use shadcn primitives");
assert.doesNotMatch(labResultsSource, /className="[^"]*\blab-(?:results|overview|attention|trend|report|status|section)/, "LabResults must use shadcn utilities instead of its retired component skin");
const laboratoryAccordionClasses = labResultsSource.match(/<AccordionItem\s+className="([^"]*)"/)?.[1].split(/\s+/) || [];
assert(laboratoryAccordionClasses.includes("not-last:data-open:border-b-0"), "An open laboratory section must not keep a redundant bottom divider");
assert.doesNotMatch(legacyStyles, /\.lab-(?:results|overview|attention|trend|report|status|section)\b/, "The retired laboratory CSS skin must not return");
const healthPlaceholderSource = await read("src/applications/health/sections.jsx");
for (const component of ["Empty", "EmptyHeader", "EmptyMedia", "EmptyTitle", "EmptyDescription", "EmptyContent", "Badge"]) {
  assert(new RegExp(`<${component}\\b`).test(healthPlaceholderSource), `Health placeholders must compose the official shadcn ${component}`);
}
const logoSource = appComponentSource("src/modules/shell/brand.jsx", "LogoMark", "SphereSwitcher");
assert.match(logoSource, /aria-label="Rollapp — в приложение"/, "The mark-only logo must keep its accessible name");
assert.match(logoSource, /function LogoMark\(\{ className = "logo__mark" \}\)[\s\S]*<svg\s+className=\{className\}/, "The reusable vector mark must render inline SVG with the navigation logo class by default");
assert.match(logoSource, /function Logo\([\s\S]*<LogoMark\s*\/>/, "The navigation logo must use the shared vector mark");
assert.match(logoSource, /fill="currentColor"/, "The vector logo must inherit the surrounding foreground color");
assert.match(logoSource, /fillRule="evenodd"/, "The vector logo must preserve its transparent square cutout");
assert.doesNotMatch(logoSource, /<(?:img|image|foreignObject)\b/, "The vector logo must not embed a raster image");
assert.doesNotMatch(logoSource, /<span\b|className="logo__word"|>\s*rollapp\s*</i, "Logo must render only the vector mark, without a visible wordmark");
const topbarShareButtons = [...app.matchAll(/<ShadcnButton\b([^>]*\bglobal-app-chrome__share\b[^>]*)>([\s\S]*?)<\/ShadcnButton>/g)];
assert.equal(topbarShareButtons.length, 1, "The persistent application chrome must render one canonical Share icon button");
for (const [, attributes, children] of topbarShareButtons) {
  assert(/\bvariant="outline"/.test(attributes), "The topbar Share action must keep its outline treatment");
  assert(/\bsize="icon"/.test(attributes), "The topbar Share action must use the 48px shadcn icon-button size");
  assert(/\btype="button"/.test(attributes), "The topbar Share action must not submit a surrounding form");
  assert(/\bclassName="[^"]*\brounded-full\b[^"]*"/.test(attributes), "The topbar Share action must be circular");
  assert(/\baria-label="Поделиться"/.test(attributes), "The icon-only Share action must keep its accessible name");
  assert(/\btitle="Поделиться"/.test(attributes), "The icon-only Share action must keep its native tooltip");
  assert(/^\s*<Share2\s+aria-hidden="true"\s*\/>\s*$/.test(children), "The topbar Share action must render only its decorative icon, without visible text");
}
assert(
  /\.global-app-chrome__share\s*\{[^}]*\bwidth:\s*48px;[^}]*\bheight:\s*48px;[^}]*\bpadding:\s*0;[^}]*\bborder-radius:\s*var\(--radius-pill\);/s.test(legacyStyles),
  "The topbar Share action must keep its circular 48x48 geometry",
);
const friendsLinkSource = appComponentSource("src/modules/social/friends-link.jsx", "AppFriendsLink");
assert.equal([...friendsLinkSource.matchAll(/<Link\b/g)].length, 1, "Profile relationships must expose a single link");
assert.match(friendsLinkSource, /<Link to="\/app\/friends"[^>]*>\s*<span>Друзья<\/span>\s*<\/Link>/, "The profile Friends link must point to the Friends section with a text label");
const relationshipHeroSource = appComponentSource("src/modules/profile/profile-hero.jsx", "PersistentProfileHero");
const relationshipPublicSource = appComponentSource("src/modules/profile/public-profile-hero.jsx", "PublicProfileHero");
for (const [source, label] of [[relationshipHeroSource, "personal"], [relationshipPublicSource, "public"]]) {
  assert.match(source, /<div className="wishes-page__hero-copy">\s*<h1\b[^>]*>[^<]*<\/h1>\s*\{[^\n]*<AppFriendsLink\s+memberNumber=\{[^}]+\}\s*\/>\}/, `The ${label} profile must render its shared Friends link directly under the name`);
}
assert.equal([...app.matchAll(/<AppFriendsLink\s+memberNumber=\{[^}]+\}\s*\/>/g)].length, 2, "The Friends link belongs to the two profile headers");
const listColorTokens = Object.fromEntries(
  [...legacyStyles.matchAll(/^\s*--list-color-(coral|blue|lime|sun|ink):\s*([^;]+);/gm)]
    .map((match) => [match[1], match[2].trim()]),
);
assert.deepEqual(listColorTokens, {
  coral: "#f26b4f",
  blue: "#0333ff",
  lime: "#e0ff63",
  sun: "#f5d44b",
  ink: "#27272a",
}, "List cover choices must remain five distinct semantic colors");
assert.equal(new Set(Object.values(listColorTokens)).size, 5, "List cover colors must not collapse into neutral theme aliases");

assert.match(html, /<html[^>]*class=["'][^"']*\bdark\b/, "The official dark theme must be active on <html>");
assert.match(html, /<meta[^>]*name=["']color-scheme["'][^>]*content=["']dark["']/, "The document must announce its dark color scheme");
assert.equal((main.match(/["']\.\.\/index\.css["']/g) ?? []).length, 1, "The canonical shadcn theme must be imported exactly once");
assert(!main.includes("shadcn.css"), "The legacy shadcn.css skin must not be imported");
assert.match(
  legacyStyles,
  /^@layer properties, theme, base, legacy, components, utilities;/,
  "Legacy layout must sit above Tailwind Preflight and below shadcn component utilities",
);
let legacyThemeExists = true;
try {
  await access(path.join(root, "src/shadcn.css"));
} catch (error) {
  if (error.code === "ENOENT") legacyThemeExists = false;
  else throw error;
}
assert(!legacyThemeExists, "The legacy src/shadcn.css skin must be removed");

const requiredUiFiles = [
  "avatar.jsx",
  "badge.jsx",
  "button.jsx",
  "calendar.jsx",
  "card.jsx",
  "checkbox.jsx",
  "dialog.jsx",
  "drawer.jsx",
  "dropdown-menu.jsx",
  "input.jsx",
  "native-select.jsx",
  "select.jsx",
  "sheet.jsx",
  "sidebar.jsx",
  "sonner.jsx",
  "switch.jsx",
  "tabs.jsx",
  "textarea.jsx",
  "toggle-group.jsx",
];
const uiDir = path.join(root, "src/components/ui");
const installedUiFiles = new Set(await readdir(uiDir));
for (const file of requiredUiFiles) {
  assert(installedUiFiles.has(file), `Official shadcn component is not installed: ${file}`);
}
const calendarSource = await read("src/components/ui/calendar.jsx");
const datePickerSource = await read("src/modules/planning/planning-date-picker.jsx");
const dailyTodoSource = await read("src/modules/daily-todo/planning-daily-todo.jsx");
const planningSpaceSource = await read("src/modules/planning/planning-space.jsx");
assert(dependencies["react-day-picker"] && dependencies["date-fns"], "shadcn Calendar dependencies must be installed");
assert(/from "react-day-picker"/.test(calendarSource) && /<DayPicker\b/.test(calendarSource), "Calendar must compose React DayPicker as the shadcn component does");
assert(/from "@\/components\/ui\/calendar"/.test(datePickerSource) && /from "@\/components\/ui\/popover"/.test(datePickerSource), "The planning date picker must compose shadcn Calendar and Popover");
assert(/<MobileFormScreen\b/.test(datePickerSource) && /onAfterClose=/.test(datePickerSource) && !/<Dialog\b/.test(datePickerSource), "Mobile dates must use a native page and apply selection after returning to its owner");
assert(packageJson.scripts["check:release"].includes("npm run test:dates"), "Date-page history and draft checks must run before release");
for (const [source, name] of [[dailyTodoSource, "PlanningDailyTodo"], [planningSpaceSource, "PlanningSpace"]]) {
  assert(!/\btype=["']date["']/.test(source), `${name} must not open a browser-native date picker`);
}
assert(/<PlanningDatePicker\b/.test(planningSpaceSource), "PlanningSpace must use the shared shadcn date picker in its task editor");

const expectedBaseUiImports = {
  "accordion.jsx": "@base-ui/react/accordion",
  "alert-dialog.jsx": "@base-ui/react/alert-dialog",
  "avatar.jsx": "@base-ui/react/avatar",
  "badge.jsx": "@base-ui/react/use-render",
  "button.jsx": "@base-ui/react/button",
  "checkbox.jsx": "@base-ui/react/checkbox",
  "combobox.jsx": "@base-ui/react",
  "dialog.jsx": "@base-ui/react/dialog",
  "drawer.jsx": "@base-ui/react/drawer",
  "dropdown-menu.jsx": "@base-ui/react/menu",
  "input.jsx": "@base-ui/react/input",
  "popover.jsx": "@base-ui/react/popover",
  "radio-group.jsx": "@base-ui/react/radio-group",
  "scroll-area.jsx": "@base-ui/react/scroll-area",
  "select.jsx": "@base-ui/react/select",
  "separator.jsx": "@base-ui/react/separator",
  "sheet.jsx": "@base-ui/react/dialog",
  "sidebar.jsx": "@base-ui/react/use-render",
  "switch.jsx": "@base-ui/react/switch",
  "tabs.jsx": "@base-ui/react/tabs",
  "toggle-group.jsx": "@base-ui/react/toggle-group",
  "toggle.jsx": "@base-ui/react/toggle",
  "tooltip.jsx": "@base-ui/react/tooltip",
};
for (const [file, expectedImport] of Object.entries(expectedBaseUiImports)) {
  assert(installedUiFiles.has(file), `Expected Base Nova component is not installed: ${file}`);
  const source = await readFile(path.join(uiDir, file), "utf8");
  assert(source.includes(expectedImport), `${file} is not the official Base UI-backed shadcn primitive`);
  assert(!source.includes("@radix-ui/"), `${file} must not mix Base UI and Radix primitives`);
}

const buttonSource = await readFile(path.join(uiDir, "button.jsx"), "utf8");
assert.doesNotMatch(buttonSource, /\bshape\s*[:=]/, "Keep product shape variants in PageActionButton/ControlBar, outside the upstream Button primitive");
const inputSource = await readFile(path.join(uiDir, "input.jsx"), "utf8");
const inputGroupSource = await readFile(path.join(uiDir, "input-group.jsx"), "utf8");
const selectSource = await readFile(path.join(uiDir, "select.jsx"), "utf8");
const switchSource = await readFile(path.join(uiDir, "switch.jsx"), "utf8");
const textareaSource = await readFile(path.join(uiDir, "textarea.jsx"), "utf8");
const checkboxSource = await readFile(path.join(uiDir, "checkbox.jsx"), "utf8");
const radioSource = await readFile(path.join(uiDir, "radio-group.jsx"), "utf8");
const dropdownSource = await readFile(path.join(uiDir, "dropdown-menu.jsx"), "utf8");
assert(/size = "default"/.test(buttonSource) && /default:\s*"h-8\b/.test(buttonSource) && /lg: "h-9\b/.test(buttonSource), "Button must keep the official base-nova sizes");
assert(/icon: "size-8"/.test(buttonSource) && /"icon-lg": "size-9"/.test(buttonSource), "Icon buttons must keep the official base-nova sizes");
assert(/"h-8 w-full/.test(inputSource) && /text-base/.test(inputSource) && /md:text-sm/.test(inputSource), "Input must keep the official base-nova geometry");
assert(/relative flex h-8 w-full/.test(inputGroupSource), "InputGroup must keep the official base-nova 32px source geometry");
assert(/size = "default"/.test(selectSource) && /data-\[size=default\]:h-8/.test(selectSource) && /data-\[size=sm\]:h-7/.test(selectSource), "SelectTrigger must keep the official base-nova sizes");
assert(/select-item[\s\S]*?py-1[^"\n]*text-sm/.test(selectSource), "Select items must keep the official compact rows");
assert(/data-\[size=default\]:h-\[18\.4px\]/.test(switchSource) && /data-\[size=default\]:w-\[32px\]/.test(switchSource) && /group-data-\[size=default\]\/switch:size-4/.test(switchSource), "Switch must keep the official base-nova geometry");
assert(/min-h-16/.test(textareaSource) && /text-base/.test(textareaSource) && /md:text-sm/.test(textareaSource), "Textarea must keep the official base-nova source geometry");
assert(/\bsize-4\b/.test(checkboxSource) && /\[&>svg\]:size-3\.5/.test(checkboxSource), "Checkbox must keep the official base-nova source geometry");
assert(/radio-group-item[\s\S]*?\bsize-4\b/.test(radioSource) && /radio-group-indicator[\s\S]*?\bsize-4\b/.test(radioSource), "RadioGroupItem must keep the official base-nova source geometry");
assert((dropdownSource.match(/py-1[^"\n]*text-sm/g) || []).length >= 4 && !/min-h-12/.test(dropdownSource), "Dropdown rows must keep the official compact geometry");
assert(/\bw-\(--anchor-width\)/.test(dropdownSource), "DropdownMenuContent must keep the official Base UI anchor-width geometry");

assert(theme.includes("Rollapp's product-level Large control contract"), "The app-level Large control policy must remain documented separately from the official primitives");
const largePolicyStart = theme.indexOf("Rollapp's product-level Large control contract");
const largePolicyEnd = theme.indexOf(".wishes-page .list-tabs", largePolicyStart);
const largePolicy = theme.slice(largePolicyStart, largePolicyEnd < 0 ? undefined : largePolicyEnd);
assert(/\[class~="group\/button"\][\s\S]*?min-(?:block-size|height):\s*var\(--layout-control-size\)/.test(largePolicy), "App buttons must keep a minimum 48px Large height");
assert(/background-clip:\s*border-box\s*!important/.test(largePolicy), "Filled controls must paint their full outer size, including transparent borders");
for (const slot of ["toggle", "toggle-group-item", "tabs-trigger"]) {
  assert(largePolicy.includes(`[data-slot="${slot}"]`), `App ${slot} controls must participate in the 48px Large policy`);
}
assert(/\[data-slot="input"\]:not\(\.sr-only\)/.test(largePolicy) && /\[data-slot="input-group"\]/.test(largePolicy), "App Input and InputGroup sizing must exclude hidden file inputs");
assert(/\[data-slot="input-otp-slot"\]\s*\{[^}]*width:\s*3rem;[^}]*height:\s*3rem;/s.test(largePolicy), "App OTP cells must keep the 48px Large geometry");
assert(largePolicy.includes('[data-slot="native-select"]'), "App NativeSelect controls must participate in the 48px Large policy");
assert(/\[data-slot="select-trigger"\][\s\S]*?min-(?:block-size|height):\s*var\(--layout-control-size\)/.test(largePolicy), "App Select triggers must keep a minimum 48px Large height");
assert(/\[data-slot="textarea"\][\s\S]*?min-(?:block-size|height):\s*6rem/.test(largePolicy), "App Textareas must keep a minimum 96px Large height");
assert(/\[data-slot="dropdown-menu-item"\][\s\S]*?\[data-slot="select-item"\][\s\S]*?min-(?:block-size|height):\s*var\(--layout-control-size\)/.test(largePolicy), "Portalled menu and Select rows must keep a minimum 48px Large height");
assert(/\[data-slot="switch"\]\s*\{[^}]*width:\s*2\.75rem;[^}]*height:\s*1\.5rem;/s.test(largePolicy), "App Switches must keep the 44x24 Large track");
assert(/\[data-slot="switch"\]\s*>\s*\[data-slot="switch-thumb"\]\s*\{[^}]*width:\s*1\.25rem;[^}]*height:\s*1\.25rem;/s.test(largePolicy), "App Switches must keep the 20px Large thumb");
assert(/\[data-slot="checkbox"\]\s*\{[^}]*width:\s*1\.5rem;[^}]*height:\s*1\.5rem;/s.test(largePolicy), "App Checkboxes must keep the 24px Large geometry");
assert(/\[data-slot="checkbox-indicator"\]\s*>\s*svg\s*\{[^}]*width:\s*1\.25rem;[^}]*height:\s*1\.25rem;/s.test(largePolicy), "App Checkbox indicators must keep the 20px Large geometry");
assert(/\[data-slot="radio-group-item"\][\s\S]*?width:\s*1\.5rem;[\s\S]*?height:\s*1\.5rem;/.test(largePolicy), "App Radio controls must keep the 24px Large geometry");
assert((app.match(/(?:className="sr-only !size-px"|\bhidden)\s+type="file"/g) || []).length === 3, "Hidden file inputs must stay outside the visible Large-control geometry contract");
for (const className of ["data-[variant=destructive]:text-destructive", "data-[variant=destructive]:focus:bg-destructive/10", "dark:data-[variant=destructive]:focus:bg-destructive/20", "data-[variant=destructive]:*:[svg]:text-destructive"]) {
  assert(dropdownSource.includes(className), `DropdownMenuItem must keep the official ${className} destructive state`);
}
assert((app.match(/\bapp-destructive-menu-item\b/g) || []).length >= 2, "Wish card and detail delete items must share the clean destructive hover treatment");
assert(theme.includes("--app-destructive-menu-surface: oklch(0.53 0.2 25)"), "Destructive menu hover must use the app's clean red surface token");
assert(theme.includes("--app-destructive-menu-surface-foreground: oklch(0.985 0 0)"), "Destructive menu hover must use a contrast-safe foreground token");
assert(/\.app-destructive-menu-item:is\(:hover, :focus\)[\s\S]*?background-color:\s*var\(--app-destructive-menu-surface\)/.test(theme), "Destructive menu hover and keyboard focus must share the same clean red surface");
assert(/\.app-destructive-menu-item:is\(:hover, :focus\)\s*>\s*svg[\s\S]*?color:\s*var\(--app-destructive-menu-surface-foreground\)/.test(theme), "Destructive menu hover must keep its icon legible");
assert(!/dark:data-\[variant=destructive\]:focus:bg-destructive\/30/.test(app), "Destructive menu items must not use the low-contrast translucent red override");
assert(!/variant="destructive"\s+className="[^"]*\bdanger\b/.test(app), "Destructive menu items must not restore the legacy danger class");

for (const component of [
  "avatar",
  "badge",
  "button",
  "card",
  "drawer",
  "dropdown-menu",
  "input",
  "scroll-area",
  "select",
  "sonner",
  "switch",
  "textarea",
  "toggle-group",
]) {
  assert(
    (component === "drawer" ? app.includes("@/components/form-surface") : app.includes(`@/components/ui/${component}`)),
    `App.jsx does not use the installed shadcn ${component} component`,
  );
}

for (const tag of ["input", "textarea", "select"]) {
  assert(!new RegExp(`<${tag}\\b`).test(app), `App.jsx still contains a raw <${tag}> primitive`);
}
const rawButtons = [...app.matchAll(/<button\b[^>]*>/g)].map(([tag]) => tag);
assert(
  rawButtons.length === 0,
  `App.jsx contains an unauthorized raw button: ${rawButtons.join(" | ")}`,
);
assert(!/role=["']menu(?:item|itemcheckbox)?["']/.test(app), "App.jsx still contains a hand-written menu role");
assert(!app.includes("card-menu__dismiss-layer"), "App.jsx still contains the legacy menu dismissal layer");
assert(!app.includes("createPortal"), "App.jsx still contains a hand-written portal primitive");
assert(!app.includes("window.confirm"), "App.jsx still uses a native confirm dialog");
assert(!app.includes("modal-icon"), "Modals must not render decorative leading icon tiles");
assert(!/<AlertDialogMedia\b/.test(app), "Alert dialogs must not render decorative leading icon tiles");
assert(!app.includes("PROFILE_EDITOR_PATH"), "Profile editing must not keep the retired settings deep link");
assert(!app.includes("/app/settings"), "App.jsx must not link to the retired standalone settings route");
assert(!app.includes("function SettingsPage("), "App.jsx still defines the retired standalone SettingsPage");
assert(!app.includes("function PhoneSettingsModal("), "App.jsx still defines the retired settings-only phone editor");
assert(
  /<Route path="settings" element=\{<Navigate to=\{APP_HOME\} replace \/>\} \/>/.test(app),
  "The retired /app/settings route must redirect to the app home",
);
const profileEditorProviderSource = appComponentSource("src/modules/profile/profile-editor.jsx", "ProfileEditorProvider");
assert(/<ProfileSettingsModal\b/.test(profileEditorProviderSource), "ProfileEditorProvider must own the profile editor modal");
assert(/returnFocusRef/.test(profileEditorProviderSource), "ProfileEditorProvider must retain the opener for focus restoration");
const profileSettingsSource = appComponentSource("src/modules/profile/profile-settings.jsx", "ProfileSettingsModal");
for (const component of ["Drawer", "DrawerContent", "DrawerHeader", "DrawerTitle", "DrawerDescription", "ScrollArea", "DrawerFooter", "FieldGroup"]) {
  assert(new RegExp(`<${component}\\b`).test(profileSettingsSource), `ProfileSettingsModal must compose the official shadcn ${component} directly`);
}
assert(!/<Modal\b/.test(profileSettingsSource), "ProfileSettingsModal must not use the legacy Modal adapter");
assert(/<DrawerClose\b/.test(profileSettingsSource), "ProfileSettingsModal must render an explicit DrawerClose action (the shadcn Drawer has no built-in close button)");
assert(!/<DialogClose\b/.test(profileSettingsSource), "ProfileSettingsModal must use DrawerClose instead of the retired DialogClose");
assert(!/viewportClassName=|showCloseButton=|ariaLabel=/.test(profileSettingsSource), "ProfileSettingsModal must use the native shadcn drawer shell");
assert(!/modal-(?:backdrop|heading|actions)|data-modal-initial-focus|settings-editor/.test(profileSettingsSource), "ProfileSettingsModal must not restore legacy modal hooks");
const profileDrawerTag = profileSettingsSource.match(/<Drawer\b[^>]*>/)?.[0] || "";
assert(profileDrawerTag.includes("open") && profileDrawerTag.includes("onOpenChange="), "ProfileSettingsModal must keep the native Drawer controlled");
assert(profileDrawerTag.includes('swipeDirection={isMobile ? "down" : "right"}'), "ProfileSettingsModal must stay a right-side drawer on desktop and a bottom sheet on mobile");
assert(profileDrawerTag.includes("showSwipeHandle"), "ProfileSettingsModal drawer must show the swipe handle");
assert(/finalFocus=\{finalFocus\}/.test(profileSettingsSource), "ProfileSettingsModal must restore focus to its opener");
assert(/<DrawerTitle className="sr-only">Изменить профиль<\/DrawerTitle>/.test(profileSettingsSource), "ProfileSettingsModal must expose an accessible title without rendering the removed heading");
assert(/<DrawerDescription className="sr-only">Редактирование данных профиля\.<\/DrawerDescription>/.test(profileSettingsSource), "ProfileSettingsModal must keep an accessible description without rendering helper copy");
assert(/<form\b[^>]*onSubmit=\{submit\}/.test(profileSettingsSource), "ProfileSettingsModal must keep one native form submission path");
assert(!/Ссылка на фото|settings-profile-avatar-url/.test(profileSettingsSource), "ProfileSettingsModal must not expose the retired avatar URL field");
const profileLogoutLabel = profileSettingsSource.indexOf('aria-label="Выйти на этом устройстве"');
const profileLogoutStart = profileSettingsSource.lastIndexOf("<ShadcnButton", profileLogoutLabel);
const profileLogoutEnd = profileSettingsSource.indexOf("</ShadcnButton>", profileLogoutLabel);
const profileLogoutSource = profileSettingsSource.slice(profileLogoutStart, profileLogoutEnd + "</ShadcnButton>".length);
assert(profileLogoutLabel >= 0 && profileLogoutStart >= 0 && profileLogoutEnd >= 0, "ProfileSettingsModal must keep its logout action");
assert(/type="button"/.test(profileLogoutSource) && /variant="destructive"/.test(profileLogoutSource), "Profile logout must remain a native destructive shadcn Button");
assert(/data-control-icon=/.test(profileLogoutSource) && /size="icon"/.test(profileLogoutSource), "Profile logout must use the shared circular ControlBar geometry");
assert(/<DrawerFooter\b[^>]*>\s*<ShadcnButton\b[^>]*type="submit"[\s\S]*?<\/ShadcnButton>\s*<ShadcnButton\b[^>]*aria-label="Выйти на этом устройстве"/.test(profileSettingsSource), "Profile logout must share the Save footer");
const profileSettingsContentTag = profileSettingsSource.match(/<DrawerContent\b[^>]*>/)?.[0] || "";
assert(profileSettingsContentTag.includes("profile-settings-dialog"), "ProfileSettingsModal must mark its DrawerContent with the profile-settings-dialog class");
assert(!/(?:^|\s)(?:h-dvh|max-h-none|w-screen|top-0|left-0|translate-x-0|translate-y-0|max-w-none|sm:max-w-none|data-\[swipe-direction=down\]:rounded-t-none|data-\[swipe-direction=down\]:border-t-0)(?:\s|$)/.test(profileSettingsContentTag), "ProfileSettingsModal must stay a native side drawer without fullscreen or Dialog positioning overrides");
assert(!/max-h-\[min\(calc\(100dvh-2rem\),44rem\)\]/.test(profileSettingsContentTag), "ProfileSettingsModal must not restore the compact viewport height cap");
for (const component of ["DrawerHeader", "ScrollArea", "DrawerFooter"]) {
  const tag = profileSettingsSource.match(new RegExp(`<${component}\\b[^>]*>`))?.[0] || "";
  for (const className of ["mx-auto", "w-full", "max-w-full"]) {
    assert(tag.includes(className), `ProfileSettingsModal ${component} must align to the shared 448px rail with ${className}`);
  }
}
const [dialogSource, alertDialogSource] = await Promise.all([
  read("src/components/ui/dialog.jsx"),
  read("src/components/ui/alert-dialog.jsx"),
]);
assert(/w-full max-w-\[calc\(100%-2rem\)\]/.test(dialogSource) && /sm:max-w-sm/.test(dialogSource), "DialogContent must keep the official base-nova width and viewport gutters");
assert(!/max-w-none|viewportClassName/.test(dialogSource), "DialogContent must not contain app-specific fullscreen APIs");
assert(/data-\[size=default\]:max-w-xs/.test(alertDialogSource) && /data-\[size=default\]:sm:max-w-sm/.test(alertDialogSource), "AlertDialogContent must keep the official base-nova widths");
assert(!/max-w-none/.test(alertDialogSource), "AlertDialogContent must not contain app-specific fullscreen geometry");
assert(!/function Modal\b|viewportClassName=/.test(app), "App.jsx must not restore the legacy modal adapter");
assert(!/nativeButton=\{false\}/.test(app), "Styled links must use native Link/a elements with buttonVariants");
const appProfileButtonSource = appComponentSource("src/modules/shell/app-shell.jsx", "AppProfileButton", "FriendsTopbar");
const avatarButtonSource = appComponentSource("src/modules/profile/profile-avatar.jsx", "AvatarButton");
assert(/<Button\b/.test(avatarButtonSource) && /type="button"/.test(avatarButtonSource), "AvatarButton must compose the shadcn Button");
assert(/<AvatarButton\b/.test(appProfileButtonSource), "AppProfileButton must use the shared avatar button");
assert(/type="button"/.test(appProfileButtonSource) && /onClick=\{openProfileEditor\}/.test(appProfileButtonSource), "AppProfileButton must open profile editing in place");
assert(!/<(?:Link|NavLink)\b/.test(appProfileButtonSource), "AppProfileButton must not navigate away from the current screen");
const wishesProfileHeroSource = appComponentSource("src/modules/profile/profile-hero.jsx", "PersistentProfileHero");
assert(/<AvatarButton\b/.test(wishesProfileHeroSource), "PersistentProfileHero must use the shared avatar button");
assert(/onClick=\{openProfileEditor\}/.test(wishesProfileHeroSource), "PersistentProfileHero must open profile editing in place");
const listTileContentSource = await read("src/components/list-tile-content.jsx");
assert.doesNotMatch(listTileContentSource, /style=/, "List tile typography belongs to shared CSS, never inline styles");
for (const file of ["src/modules/categories/wish-list-navigation.jsx", "src/components/planning-day-ribbon.jsx"]) {
  const source = await read(file);
  assert(source.includes('@/components/list-tile-content'), `${file}: reuse shared ListTileContent`);
  assert.doesNotMatch(source, /LIST_TILE_STYLE|function ListTileContent/, `${file}: do not copy list-tile geometry or content`);
}
assert(/data-slot="list-tile-label"/.test(listTileContentSource) && /data-slot="list-tile-meta"/.test(listTileContentSource) && /data-slot="list-tile-count"/.test(listTileContentSource), "List tiles must reserve separate title and count rows");
assert(/data-slot="list-tile-meta"[\s\S]*?<LockKeyhole\b[\s\S]*?data-slot="list-tile-count"/.test(listTileContentSource), "Private-list icon must share the metadata row instead of consuming a third tile row");
const wishListNavigation = await read("src/modules/categories/wish-list-navigation.jsx");
assert((app.match(/<WishListNavigation\b/g) || []).length === 2 && (wishListNavigation.match(/<ListTile\b/g) || []).length === 2, "Personal and public collection tiles must share the overlap-safe list-tile composition");
const catalogBrandAttributionSource = appComponentSource("src/modules/catalog-marketplace/wish-catalog.jsx", "CatalogBrandAttribution", "CatalogWishCard");
assert(/const label = String\(brand\?\.label \|\| ""\)\.trim\(\)/.test(catalogBrandAttributionSource), "Catalog attribution must use the product's verified brand label");
assert(/<AvatarImage src=\{brand\.logoUrl \|\| undefined\}/.test(catalogBrandAttributionSource), "Catalog attribution must use the brand's own logo");
assert(/aria-label=\{`Бренд товара: \$\{label\}`\}/.test(catalogBrandAttributionSource), "Catalog brand attribution must expose an accessible label");
assert(!/OhMyWishes|source\.(?:label|logoUrl|homeUrl)|Каталог \{/.test(catalogBrandAttributionSource), "Catalog brand attribution must not fall back to provider branding");
const catalogWishCardSource = appComponentSource("src/modules/catalog-marketplace/wish-catalog.jsx", "CatalogWishCard", "CatalogWishDetailsContent");
const wishlistSnippetSource = await read("src/modules/card/wishlist-snippet.jsx");
const wishlistSnippetStyles = await read("src/components/wishlist-snippet.css");
const businessItemSource = (await read("src/modules/wishlist/wishlist-business.jsx")).split("function BusinessItem(")[1].split("function ItemDetails(")[0];
const storeSnippetSource = appComponentSource("src/modules/checkout/store-page.jsx", "StorePage");
const ownerSnippetSource = appComponentSource("src/modules/card/wish-card.jsx", "WishCard");
const marketplaceSnippetSource = (await read("src/modules/catalog-marketplace/business-marketplace-page.jsx")).split("function MarketplaceItem(")[1].split("function restoredPurchase(")[0];
for (const source of [catalogWishCardSource, businessItemSource, storeSnippetSource, ownerSnippetSource, marketplaceSnippetSource]) {
  assert.match(source, /<WishlistSnippet\b/, "All Wishlist and product cards must render the shared snippet");
  assert.doesNotMatch(source, /(?:wish-card__image|catalog-wish-card__body|catalog-wish-card__image|aspect-square)/, "Snippet consumers must use the shared media and body");
}
assert.equal((catalogWishCardSource.match(/<ShadcnButton\b/g) || []).length, 1, "Catalog cards must supply one independent Wishlist action");
assert.equal((catalogWishCardSource.match(/catalog-wish-card__action\b/g) || []).length, 1, "Catalog cards must expose exactly one Wishlist action");
assert.match(wishlistSnippetSource, /<Button \{\.\.\.openButton\}[^>]+className=\{cn\("wish-card__open/, "The shared snippet must use an official shadcn overlay button for details");
assert(/data-contact-card/.test(wishlistSnippetSource) && /wish-card__contact-avatar/.test(wishlistSnippetSource), "WishlistSnippet must own the shared contact-card composition and avatar");
assert(/data-telegram-channel-card/.test(wishlistSnippetSource) && /contact\.description/.test(wishlistSnippetSource), "Telegram channels must use the shared contact-card description");
assert(/contact=\{channelUrl \? \{[\s\S]*?kind: "telegram"[\s\S]*?description: wish\.description[\s\S]*?actionLabel: "Перейти в канал"/.test(ownerSnippetSource), "Media wishes must select the shared Telegram contact variant from their canonical URL");
assert(/contact=\{\{[\s\S]*?kind: "course"[\s\S]*?actionLabel: "Перейти к курсу"/.test(coursesSource), "Courses must select the shared contact-card variant and visible course action");
assert(/\.wish-card__contact-link\[data-slot="button"\][\s\S]*?min-height: var\(--layout-control-size\)/.test(wishlistSnippetStyles), "Contact-card actions must retain the shared 48px control size");
for (const className of ["absolute", "inset-0", "h-full", "w-full", "bg-transparent", "hover:bg-transparent"]) {
  assert(wishlistSnippetSource.includes(className), `The shared detail trigger must cover the card and keep ${className}`);
}
assert(/"aria-haspopup": "dialog"/.test(catalogWishCardSource) && /onClick: \(event\) => onOpen\(item\.id, event\.currentTarget\)/.test(catalogWishCardSource), "Catalog detail trigger must expose dialog semantics and preserve its opener");
assert(/<Heart\b/.test(catalogWishCardSource), "Catalog Wishlist action must use the Heart icon");
assert(/disabled=\{wishlistDisabled\}/.test(catalogWishCardSource), "Catalog Wishlist action must remain enabled except while catalog activity is in flight");
assert(/onClick=\{\(\) => onToggleWishlist\(item\)\}/.test(catalogWishCardSource), "Catalog Heart must toggle the item in Wishlist");
assert(/const wishlistLabel = item\.addedByMe[\s\S]*?Удалить[\s\S]*?Добавить/.test(catalogWishCardSource), "Catalog Heart must describe both remove and add actions");
assert(/aria-pressed=\{Boolean\(item\.addedByMe\)\}/.test(catalogWishCardSource), "Catalog Heart must expose its Wishlist toggle state");
assert(/item\.addedByMe \? "fill-current text-destructive" : ""/.test(catalogWishCardSource), "Catalog Heart must be filled red after the item is added to Wishlist");
assert(!/onLike|likedByMe|likeLabel/.test(catalogWishCardSource), "Catalog cards must not keep a separate Like mutation");
assert(!/catalog-wish-card__source|Открыть исходную ссылку|href=\{item\.url\}/.test(catalogWishCardSource), "Catalog cards must keep external item links inside the details drawer");
assert(/item\.brand[\s\S]*?<CatalogBrandAttribution brand=\{item\.brand\} \/>/.test(catalogWishCardSource), "Catalog cards must render the verified product brand");
assert(/!item\.source && <CatalogOwnerStack/.test(catalogWishCardSource), "Community catalog cards must keep participant attribution");
assert(!/CatalogSourceAttribution|source\.label|source\.logoUrl/.test(catalogWishCardSource), "Catalog cards must not display the external provider's branding");
const catalogWishDetailsSource = appComponentSource("src/modules/catalog-marketplace/wish-catalog.jsx", "CatalogWishDetailsContent", "CatalogItemPage");
for (const component of ["Drawer", "DrawerContent", "DrawerHeader", "DrawerClose"]) {
  assert(new RegExp(`<${component}\\b`).test(catalogWishDetailsSource), `Catalog details must use the official ${component} primitive`);
}
assert(/swipeDirection="right"/.test(catalogWishDetailsSource) && /<Navigate\b[^>]*to=/.test(catalogWishDetailsSource), "Catalog details must navigate on mobile and use a right drawer on desktop");
assert(/<Drawer open showSwipeHandle\b/.test(catalogWishDetailsSource), "Catalog details must declare its responsive swipe affordance");
assert(/finalFocus=\{returnFocusRef\}/.test(catalogWishDetailsSource), "Catalog details must restore focus to the opened card");
assert(/className="catalog-wish-details app-drawer--compact"/.test(catalogWishDetailsSource) && !/catalog-wish-details wish-details-dialog/.test(catalogWishDetailsSource), "Catalog details must keep a distinct drawer identity while inheriting the default WishDetails geometry");
assert(!/<DrawerFooter\b|--drawer-content-width|catalog-wish-details__(?:media|space|facts|footer)/.test(catalogWishDetailsSource), "Catalog details must not restore its bespoke wide drawer or fixed footer styling");
assert(!/\.catalog-wish-details__/.test(legacyStyles), "Catalog details must not restore bespoke CSS that diverges from WishDetails");
const catalogWishScrollTag = catalogWishDetailsSource.match(/<div\b[^>]*className="[^"]*overflow-y-auto[^"]*"[^>]*>/)?.[0] || "";
for (const className of ["flex", "min-h-0", "flex-1", "flex-col", "gap-4", "overflow-y-auto", "overscroll-contain", "p-4"]) {
  assert(catalogWishScrollTag.includes(className), `Catalog detail scroll surface must reuse the WishDetails ${className} layout`);
}
const catalogWishMediaTag = catalogWishDetailsSource.match(/<Card\b[^>]*data-slot="wish-media"[^>]*>/)?.[0] || "";
const catalogWishMediaImageTag = catalogWishDetailsSource.match(/<img\b[^>]*className="[^"]*"[^>]*>/)?.[0] || "";
assert(catalogWishMediaTag && !/aspect-\[/.test(catalogWishMediaTag), "Catalog detail media must use the existing intrinsic-ratio WishDetails composition");
assert(/\bw-full\b/.test(catalogWishMediaImageTag) && /\bh-auto\b/.test(catalogWishMediaImageTag), "Catalog detail images must fill the shared rail and preserve their intrinsic ratio");
for (const slot of ["wish-price-row", "wish-price", "wish-toolbar", "wish-actions"]) {
  assert(catalogWishDetailsSource.includes(`data-slot="${slot}"`), `Catalog details must reuse the existing ${slot} WishDetails pattern`);
}
const catalogMarketplaceItemSource = appComponentSource("src/modules/catalog-marketplace/wish-catalog.jsx", "catalogMarketplaceItem", "CatalogWishCard");
assert(/merchantProductUrl\(item\?\.url\)/.test(catalogMarketplaceItemSource), "Catalog marketplace links must use the shared merchant URL sanitizer");
assert(/const marketplaceItem = catalogMarketplaceItem\(item\)/.test(catalogWishDetailsSource) && /<MarketplaceOffers wish=\{marketplaceItem\} owner=\{false\} formatPrice=\{formatMoney\} \/>/.test(catalogWishDetailsSource), "Product catalog details must reuse MarketplaceOffers without exposing the provider as a store");
assert(/\["products", "food", "transport"\]\.includes\(item\.space\)/.test(catalogWishDetailsSource), "Catalog details must use MarketplaceOffers for the same spaces as WishDetails");
assert(/sourceUrl && !showOffers/.test(catalogWishDetailsSource), "Catalog details without marketplace offers must retain their direct source action");
assert(/item\.fundraisingUrl/.test(catalogWishDetailsSource), "Catalog details must retain fundraising links inside the drawer");
assert(/aria-label="Действия с позицией каталога"/.test(catalogWishDetailsSource), "Catalog detail actions must expose an accessible group name");
assert(/item\.brand && <CatalogBrandAttribution brand=\{item\.brand\} compact \/>/.test(catalogWishDetailsSource), "Catalog details must identify the verified product brand");
assert(/onClick=\{\(\) => onToggleWishlist\(item\)\}/.test(catalogWishDetailsSource), "Catalog details must preserve the delegated Wishlist toggle");
assert(/disabled=\{wishlistDisabled\}/.test(catalogWishDetailsSource) && /aria-pressed=\{Boolean\(item\.addedByMe\)\}/.test(catalogWishDetailsSource), "Catalog details must expose the same disabled and pressed states as catalog cards");
assert(/Убрать из вишлиста/.test(catalogWishDetailsSource) && /Добавить в вишлист/.test(catalogWishDetailsSource), "Catalog details must label both Wishlist toggle directions");
assert(!/onLike|likedByMe|likeLabel/.test(catalogWishDetailsSource), "Catalog details must not expose an independent Like action");
assert(!/useWishActions|\breserve\b|\bfulfilled\b|\bremove\b|\brepeat\b|WishDeleteAlert|MediaNotesPanel|DropdownMenu|\bapi\./.test(catalogWishDetailsSource), "Catalog details must remain read-only apart from the delegated Wishlist toggle");
const placeDetailsDrawerSource = appComponentSource("src/modules/catalog-marketplace/place-listings.jsx", "PlaceListingDetailsDrawer", "PlaceListingsList");
for (const component of ["Drawer", "DrawerContent", "DrawerSectionHeader", "DrawerFooter"]) {
  assert(new RegExp(`<${component}\\b`).test(placeDetailsDrawerSource), `Place details must compose the shared ${component}`);
}
assert(/<Drawer open mobileDrawer\b/.test(placeDetailsDrawerSource), "Place details must use a real bottom drawer on mobile and side drawer on desktop");
assert(/finalFocus=\{returnFocusRef\}/.test(placeDetailsDrawerSource), "Place details must restore focus to the opened card");
assert(/className="place-listing-details app-drawer--compact rollapp-body"/.test(placeDetailsDrawerSource), "Place details must use the compact Rollapp drawer surface");
assert(/className="app-drawer-body [^"]*overflow-y-auto/.test(placeDetailsDrawerSource), "Place details must keep one bounded scrolling drawer body");
const placeListingsSource = surfaces["src/modules/catalog-marketplace/place-listings.jsx"];
assert(/className="contacts-grid rollapp-body/.test(placeListingsSource), "Place cards must share the business-directory grid");
assert(/className="business-catalog-card"/.test(placeListingsSource) && !/profileCardAccent|business-catalog-card__map-link/.test(placeListingsSource), "Place cards must use the neutral business-directory surface and keep map links in details");
assert(/\.contact-card,\s*\.business-access-card,\s*\.business-catalog-card,\s*\.wish-card--neutral-contact\s*\{[^}]*background:\s*var\(--card\)/.test(legacyStyles), "Education, contacts and the business directory must share a neutral card surface");
assert(/className="contact-card__avatar-wrap"/.test(placeListingsSource) && /<ProfileAvatar\b[^>]*className="contact-card__avatar"/.test(placeListingsSource), "Place cards must share the business-card avatar composition");
assert(!/business-catalog-card__avatar|line-clamp-3/.test(placeListingsSource), "Place cards must not restore their former bespoke avatar or long description layout");
const wishCatalogPageSource = appComponentSource("src/modules/catalog-marketplace/wish-catalog.jsx", "WishCatalogPage");
assert(/api\.post\("\/catalog\/items\/add", \{ itemId: item\.id \}\)/.test(wishCatalogPageSource), "Catalog Heart must persist through the Wishlist add endpoint");
assert(wishCatalogPageSource.includes('api.post("/catalog/items/remove", { itemId: item.id, wishId })'), "Catalog Heart must preserve the catalog entry while removing the current user's Wishlist item");
assert(/const wishId = String\(item\.addedWishId \|\| ""\)\.trim\(\)/.test(wishCatalogPageSource), "Catalog removal must use addedWishId instead of another participant's catalog item id");
assert(/selectedCatalogItemId/.test(wishCatalogPageSource) && /<CatalogWishDetailsDrawer\b/.test(wishCatalogPageSource), "Catalog page must open details for the selected catalog item");
assert(/pendingWishlistIdsRef\.current\.size > 0/.test(wishCatalogPageSource) && /pendingWishlistIds\.has\(item\.id\)/.test(wishCatalogPageSource), "Catalog Heart must serialize mutations while preserving the pending state of the active item");
assert(/const refreshLoadedCatalog = async \(requestId\)/.test(wishCatalogPageSource) && /await refreshLoadedCatalog\(requestId\)/.test(wishCatalogPageSource), "Catalog removal must refresh grouped catalog state after deleting a Wishlist item");
assert(/limit=\$\{CATALOG_PAGE_SIZE\}&offset=\$\{offset\}/.test(wishCatalogPageSource), "Catalog refresh must preserve every already-loaded page within the API limit");
assert(/catalogLoadMoreOperationRef\.current \|\| pendingWishlistIdsRef\.current\.size > 0/.test(wishCatalogPageSource), "Catalog pagination and Wishlist mutations must not overwrite one another");
assert(/wishlistDisabled=\{pendingWishlistIds\.size > 0 \|\| catalog\.loadingMore\}/.test(wishCatalogPageSource), "Catalog Hearts must visibly disable while another catalog operation is active");
assert(/disabled=\{loadingMore \|\| pendingWishlistIds\.size > 0\} onClick=\{loadMore\}/.test(wishCatalogPageSource), "Manual catalog pagination must visibly disable while a Wishlist mutation is active");
assert(!/pendingLike|toggleCatalogLike|catalog\/items\/like|onLike/.test(wishCatalogPageSource), "Catalog UI must not keep an independent Like mutation");
const catalogCardActionStyles = legacyStyles.slice(legacyStyles.indexOf(".catalog-wish-card__action"), legacyStyles.indexOf(".catalog-owner-stack"));
assert(!/\.is-liked\b/.test(catalogCardActionStyles), "Catalog Wishlist action must not keep a separate Like state");
assert(/\.is-added\s*,[\s\S]*?color:\s*var\(--destructive\);[\s\S]*?opacity:\s*1;/.test(catalogCardActionStyles), "An added catalog item must keep a visible red-heart state without disabling the toggle");
assert(!/\.is-added:disabled/.test(catalogCardActionStyles), "An added Catalog Heart must remain interactive");
assert(/\.catalog-brand-attribution\s*\{/.test(legacyStyles) && /\.catalog-brand-attribution__logo\s*\{/.test(legacyStyles), "Catalog cards must style brand attribution with its own logo treatment");
assert(!/\.catalog-source-attribution/.test(legacyStyles), "Retired provider attribution styles must not return");
const brandSelectSource = read("src/modules/catalog-marketplace/catalog-brands.jsx");
assert(!/(?:aria-label|title)="[^"]*OhMyWishes/.test(`${app}\n${brandSelectSource}`), "User-facing catalog controls must not name the upstream provider");
const wishDetailsSource = appComponentSource("src/modules/card/wish-details.jsx", "WishDetailsModal");
const wishCardSource = appComponentSource("src/modules/card/wish-card.jsx", "WishCard");
assert(!/(?:Забронировать|Забронировано вами|Уже забронировано|Снять бронь)/.test(wishCardSource), "WishCard snippets must not expose reservation actions or status text");
assert(!/\breserve\b/.test(wishCardSource), "WishCard must keep reservation mutations inside WishDetailsModal");
assert(/cardSpace === "places" \? placeSnippetAddress\(wish\.description\)/.test(wishCardSource), "Place snippets must derive an address from saved metadata");
assert(/address=\{placeAddress\}/.test(wishCardSource) && /className="wish-card__place-address"/.test(wishlistSnippetSource), "Place snippets must render the available address");
assert(/\.wish-card__body > \.wish-card__place-address[^}]*display: -webkit-box;/u.test(wishlistSnippetStyles), "Place addresses must remain visible in the dark Wishlist layout");
const primaryWishDetailsDialog = wishDetailsSource.slice(0, wishDetailsSource.indexOf("{deleteOpen &&"));
assert((primaryWishDetailsDialog.match(/onClick=\{reserve\}/g) || []).length >= 2, "WishDetailsModal must retain its primary and overflow-menu reservation actions");
assert(/Забронировать/.test(primaryWishDetailsDialog) && /Снять бронь/.test(primaryWishDetailsDialog), "WishDetailsModal must retain reserve and unreserve labels");
assert(/import \{ Checkbox \} from "@\/components\/ui\/checkbox";/.test(app), "WishDetailsModal must import the official shadcn Checkbox primitive");
const detailListPickerStart = primaryWishDetailsDialog.indexOf("const renderListPickerBody");
const detailListPickerEnd = primaryWishDetailsDialog.indexOf("\n\n  if (isMobile && !screen)", detailListPickerStart);
const detailListPickerSource = detailListPickerStart < 0 || detailListPickerEnd < 0
  ? ""
  : primaryWishDetailsDialog.slice(detailListPickerStart, detailListPickerEnd);
assert(/<Checkbox\b/.test(detailListPickerSource), "WishDetails list picker must render the official shadcn Checkbox");
for (const prop of ["checked={selected}", "readOnly", "tabIndex={-1}", 'role="presentation"', 'aria-hidden="true"']) {
  assert(detailListPickerSource.includes(prop), `WishDetails list picker Checkbox is missing ${prop}`);
}
assert(/className="[^"]*\bpointer-events-none\b[^"]*\bml-auto\b[^"]*"/.test(detailListPickerSource), "WishDetails list picker Checkbox must remain presentational and right-aligned");
assert(/\[&_\[data-slot=dropdown-menu-checkbox-item-indicator\]\]:hidden/.test(detailListPickerSource), "WishDetails list picker must hide the duplicate DropdownMenu checkbox indicator");
assert(!/card-menu__list-state|selected\s*\?\s*<Check\s*\/>\s*:\s*<Plus\s*\/>/.test(detailListPickerSource), "WishDetails list picker must not restore the legacy circular plus/check state");
assert(!/\.card-menu__list-state\b/.test(legacyStyles), "Legacy styles must not restore the circular WishDetails list state");
for (const component of ["Drawer", "DrawerContent", "DrawerHeader"]) {
  assert(new RegExp(`<${component}\\b`).test(primaryWishDetailsDialog), `WishDetailsModal must compose the official shadcn ${component} directly`);
}
assert(/const Title = screen \? "h1" : DrawerTitle/.test(primaryWishDetailsDialog) && /const Description = screen \? "p" : DrawerDescription/.test(primaryWishDetailsDialog), "Wish details must use semantic page titles on mobile and Drawer semantics on desktop");
assert(/const ActionBar = screen \? ContentPageActions : DrawerFooter/.test(primaryWishDetailsDialog), "WishDetailsModal must use page actions on routes and the shared footer in drawers");
assert(/\{detailsContent\}\s*\{renderActions\(primaryAction\)\}\s*<\/DrawerContent>/.test(primaryWishDetailsDialog), "WishDetailsModal drawer actions must stay outside the scrolling body");
const wishActionsTag = primaryWishDetailsDialog.match(/<ActionBar\b[^>]*data-slot="wish-actions"[^>]*>/)?.[0] || "";
for (const className of ["flex", "w-full", "max-w-(--layout-compact-width)", "flex-nowrap", "gap-2"]) {
  assert(wishActionsTag.includes(className), `WishDetailsModal action group is missing ${className}`);
}
assert(/role="group"/.test(wishActionsTag) && /aria-label="Действия с желанием"/.test(wishActionsTag), "WishDetailsModal action group must keep its accessible group name");
assert(!/(?:border-t|bg-muted\/50|p-4|rounded-b-xl|-mx-4|-mb-4)/.test(wishActionsTag), "WishDetailsModal action group must not restore footer chrome");
const activeGuestNotice = '{!owner && !sharedBy && wish.status === "active" && <Alert';
assert(
  primaryWishDetailsDialog.indexOf("wish-buy-action") < primaryWishDetailsDialog.indexOf("{screen && renderActions(primaryAction)}")
    && primaryWishDetailsDialog.indexOf("{screen && renderActions(primaryAction)}") < primaryWishDetailsDialog.indexOf(activeGuestNotice),
  "WishDetailsModal page actions must follow the buy action and precede the guest notice",
);
assert(primaryWishDetailsDialog.includes(activeGuestNotice), "WishDetailsModal must not ask visitors to reserve fulfilled wishes");
assert(!/<Modal\b/.test(primaryWishDetailsDialog), "WishDetailsModal must not wrap its primary detail view in the legacy Modal adapter");
assert(/<DrawerClose\b/.test(primaryWishDetailsDialog), "WishDetailsModal must render an explicit DrawerClose action (the shadcn Drawer has no built-in close button)");
assert(!/<DialogClose\b/.test(primaryWishDetailsDialog), "WishDetailsModal must use DrawerClose instead of the retired DialogClose");
assert(!/viewportClassName=/.test(primaryWishDetailsDialog), "WishDetailsModal must use the native shadcn Drawer overlay and positioning");
assert(!/showCloseButton=/.test(primaryWishDetailsDialog), "WishDetailsModal must not re-enable the retired Dialog close API");
const primaryWishDetailsContentTag = primaryWishDetailsDialog.match(/<DrawerContent\b[^>]*>/)?.[0] || "";
assert(/className="[^"]*\bwish-details-dialog\b/.test(primaryWishDetailsContentTag), "WishDetailsModal must mark its DrawerContent with the wish-details-dialog class");
const wishPriceTag = primaryWishDetailsDialog.match(/<strong\b[^>]*data-slot="wish-price"[^>]*>/)?.[0] || "";
for (const className of ["whitespace-nowrap", "tabular-nums", "text-3xl", "leading-none", "font-semibold", "sm:text-4xl"]) {
  assert(wishPriceTag.includes(className), `WishDetailsModal price must keep its enlarged ${className} typography`);
}
assert(!/\btext-lg\b/.test(wishPriceTag), "WishDetailsModal price must not return to the small text-lg size");
assert(
  /\.wish-details-dialog\s+\[data-slot="drawer-close"\]\s*,\s*\.catalog-wish-details\s+\[data-slot="drawer-close"\]\s*,\s*\.place-listing-details\s+\[data-slot="drawer-close"\]\s*,\s*\.profile-settings-dialog\s+\[data-slot="drawer-close"\]\s*\{[^}]*safe-area-inset-top[^}]*safe-area-inset-right[^}]*\}/s.test(theme),
  "Drawer close actions must stay inside the viewport safe area",
);
assert(!/\[data-slot="dialog-close"\]/.test(theme), "Theme must not keep retired Dialog close-action overrides");
const quickListPickerId = 'id={`wish-detail-lists-${wish.id}`}';
const quickListPickerStart = primaryWishDetailsDialog.indexOf(quickListPickerId);
const quickListPickerTag = quickListPickerStart < 0 ? "" : primaryWishDetailsDialog.slice(quickListPickerStart, primaryWishDetailsDialog.indexOf(">", quickListPickerStart) + 1);
assert(quickListPickerTag && !/\bw-64\b/.test(quickListPickerTag), "WishDetails quick-list popup must not override the trigger-width primitive with a fixed width");
assert(/\bmax-w-\(--available-width\)/.test(quickListPickerTag), "WishDetails quick-list popup must stay inside the Base UI available width");
assert((primaryWishDetailsDialog.match(/max-w-\(--layout-compact-width\)/g) || []).length === 9, "WishDetailsModal must align its content and targeted offer action to the 448px shadcn rail");
assert(!/max-w-\[35rem\]/.test(primaryWishDetailsDialog), "WishDetailsModal must not restore the oversized 560px content rail");
assert(!/(?:^|\s)(?:h-dvh|max-h-none|w-screen|top-0|left-0|translate-x-0|translate-y-0|auto-rows-max|max-w-none|sm:max-w-none|data-\[swipe-direction=down\]:rounded-t-none|data-\[swipe-direction=down\]:border-t-0)(?:\s|$)/.test(primaryWishDetailsContentTag), "WishDetailsModal must stay a native side drawer without fullscreen or Dialog positioning overrides");
const wishDetailsDrawerTag = primaryWishDetailsDialog.match(/<Drawer\b[^>]*>/)?.[0] || "";
assert(wishDetailsDrawerTag.includes('swipeDirection="right"') || wishDetailsDrawerTag.includes('swipeDirection={isMobile ? "down" : "right"}'), "WishDetailsModal must stay a right-side drawer");
assert(wishDetailsDrawerTag.includes("showSwipeHandle"), "WishDetailsModal drawer must show the swipe handle");
const wishMediaTag = primaryWishDetailsDialog.match(/<Card\b[^>]*data-slot="wish-media"[^>]*>/)?.[0] || "";
const wishMediaImageTag = primaryWishDetailsDialog.match(/<WishlistSnippetImage\b[\s\S]*?\/>/)?.[0] || "";
assert(wishMediaTag && !/aspect-\[/.test(wishMediaTag), "WishDetailsModal must not force photos into a fixed aspect ratio");
assert(/\bw-full\b/.test(wishMediaImageTag) && /\bh-auto\b/.test(wishMediaImageTag), "WishDetailsModal photos must fill the container width and keep their intrinsic height");
const listModalSource = appComponentSource("src/modules/wishlist/wish-editor.jsx", "ListModal", "WishModal");
for (const component of ["Drawer", "DrawerContent", "DrawerSectionHeader", "DrawerFooter", "Field", "FieldLabel", "FieldDescription", "Switch"]) {
  assert(new RegExp(`<${component}\\b`).test(listModalSource), `ListModal must compose the shared ${component}`);
}
assert(/<DrawerClose\b/.test(listModalSource), "ListModal must render an explicit DrawerClose action (the shadcn Drawer has no built-in close button)");
assert(/<Drawer open\b[^>]*onOpenChange=\{\(open\) => \{ if \(!open && !loading && !deleting\) onClose\(\); \}\}/.test(listModalSource), "ListModal must keep its Drawer close guard while saving or deleting");
assert(/<DrawerContent\b[^>]*finalFocus=\{returnFocusRef\}/.test(listModalSource), "ListModal DrawerContent must restore focus to its opener");
assert(!/<Select\b|<SelectTrigger\b/.test(listModalSource), "ListModal must not restore the multi-option privacy Select");
assert(!listModalSource.includes("Кто увидит"), "ListModal must not restore the retired privacy label");
assert(/>Секретный список<\//.test(listModalSource), "ListModal must label its privacy switch as Секретный список");
assert(/checked=\{form\.privacy === "private"\}/.test(listModalSource), "ListModal switch must reflect private-list state");
assert(/privacy: checked \? "private" : "public"/.test(listModalSource), "ListModal switch must map directly to private/public privacy");
const wishModalSource = appComponentSource("src/modules/wishlist/wish-editor.jsx", "WishModal");
const primaryWishEditorDialog = wishModalSource.slice(wishModalSource.indexOf("const fieldId"), wishModalSource.indexOf("{listCreatorOpen &&"));
assert(!/<FullscreenDialog\b/.test(primaryWishEditorDialog), "WishModal must not split editing into a fullscreen Dialog");
assert(/className="wish-editor-screen--drawer"/.test(primaryWishEditorDialog), "WishModal must retain its shared drawer content layout");
assert(!/<Modal\b/.test(primaryWishEditorDialog), "WishModal must not wrap its primary editor in the legacy Modal adapter");
assert((primaryWishEditorDialog.match(/<Drawer\b/g) || []).length === 1, "WishModal creation and editing must share one Drawer");
assert(/<Drawer\b[\s\S]*?mobileDrawer=\{editing\}/.test(primaryWishEditorDialog), "WishModal editing must stay a Drawer on mobile instead of becoming a local fullscreen page");
assert(/swipeDirection=\{isMobile \? "down" : "right"\}/.test(primaryWishEditorDialog), "WishModal must use a bottom drawer on mobile and a right drawer on desktop");
assert(/<DrawerContent\b[\s\S]*?className="wish-editor-drawer app-mobile-screen rollapp-body app-drawer--form"/.test(primaryWishEditorDialog), "WishModal must use the Rollapp drawer surface");
const primaryWishEditorContentTag = primaryWishEditorDialog.match(/<DrawerContent\b[^>]*className="wish-editor-drawer app-mobile-screen rollapp-body app-drawer--form"[^>]*>/)?.[0] || "";
assert(!/--drawer-content-width/.test(primaryWishEditorContentTag), "WishModal drawer must inherit the shared form drawer width");
assert(/<DrawerClose\b/.test(primaryWishEditorDialog) && !/<DialogClose\b/.test(primaryWishEditorDialog), "WishModal must close through the shared DrawerClose action");
assert(!/viewportClassName=/.test(primaryWishEditorDialog), "WishModal must use the native shadcn Drawer overlay and positioning");
assert(!/showCloseButton=/.test(primaryWishEditorDialog), "WishModal must not re-enable the retired Dialog close API");
assert(!/modal(?:-backdrop)?--wish-editor/.test(primaryWishEditorDialog), "WishModal must not restore the legacy fullscreen editor shell");
assert(/onOpenChange=\{\(nextOpen\) => \{ if \(!nextOpen\) requestClose\(\); \}\}/.test(primaryWishEditorDialog), "WishModal must keep its requestClose-guarded Drawer close path");
assert(
  !/<Tabs\b/.test(app) || /<TabsContent\b/.test(app),
  "Tabs must render associated TabsContent panels; use ToggleGroup for filters and route selectors",
);

const sourceFiles = [];
// All application date fields share Calendar/Popover and native mobile pages.
// No per-page browser-native date input exceptions remain.

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(target);
    else if (/\.(?:css|[cm]?[jt]sx?)$/.test(entry.name)) sourceFiles.push(target);
  }
}
await collect(path.join(root, "src"));
for (const file of sourceFiles) {
  const source = await readFile(file, "utf8");
  const relativeFile = path.relative(root, file);
  if (relativeFile !== "src/spacing.css") assert(!/--layout-control-size\s*:/.test(source), `${relativeFile}: do not override the shared control size`);
  assert(!/--layout-(?:navigation|planning)-control\b/.test(source), `${relativeFile}: use the one shared control size`);
  const nativeDateFields = [...source.matchAll(/\btype=["']date["']/g)].length;
  assert.equal(nativeDateFields, 0, `${relativeFile} adds a browser-native date picker; use shadcn Calendar and Popover`);
  assert(!source.includes("@radix-ui/"), `Base Nova source must not import Radix: ${relativeFile}`);
  assert(!source.includes("shadcn.css"), `Legacy shadcn.css must not be referenced: ${relativeFile}`);
  if (!file.startsWith(`${uiDir}${path.sep}`)) {
    if (source.includes("@/components/ui/drawer")) {
      // Messaging, group fundraising and digital contact cards keep modal panels on phones.
      assert(["src/components/form-surface.jsx", "src/components/messenger.jsx", "src/components/wish-group-fundraiser.jsx", "src/modules/contacts/contact-card-dialog.jsx"].includes(relativeFile), `${relativeFile}: use the responsive form-surface composition for mobile form pages`);
    }
    if (relativeFile !== "src/components/form-surface.jsx") {
      assert(!/import\s*\{[^}]*\b(?:DrawerHeader|DrawerTitle|DrawerDescription|DrawerFooter)\b[^}]*\}\s*from\s*["'][^"']*\/ui\/drawer(?:\.jsx)?["']/.test(source),
        `${relativeFile}: use product drawer headings and actions from form-surface`);
    }
    assert(!source.includes("@base-ui/react"), `Base UI must only be imported by owned shadcn components: ${relativeFile}`);
  }
  if (file.startsWith(`${uiDir}${path.sep}`)) continue;
  if (/\.[jt]sx$/.test(file)) checkUiComposition(source, relativeFile);
  for (const match of source.matchAll(/font-size\s*:\s*([0-9]*\.?[0-9]+)(px|rem)/g)) {
    const pixels = match[2] === "rem" ? Number(match[1]) * 16 : Number(match[1]);
    assert(pixels === 0 || pixels >= 13, `${relativeFile} declares a font size below 13px: ${match[0]}`);
  }
  for (const match of source.matchAll(/\btext-\[([0-9]*\.?[0-9]+)(px|rem)\]/g)) {
    const pixels = match[2] === "rem" ? Number(match[1]) * 16 : Number(match[1]);
    assert(pixels === 0 || pixels >= 13, `${relativeFile} declares a Tailwind font size below 13px: ${match[0]}`);
  }
}

console.log(`shadcn audit passed (${installedUiFiles.size} UI primitives; ${sourceFiles.filter((file) => /\.[jt]sx$/.test(file) && !file.startsWith(`${uiDir}${path.sep}`)).length} application JSX sources scanned).`);

const appRootStart = app.indexOf("export default function App(");
assert.notEqual(appRootStart, -1, "Missing App composition");
const appRootSource = app.slice(appRootStart);
assert(appRootSource.indexOf("<MobileFormPages>") >= 0 && appRootSource.indexOf("<MobileFormPages>") < appRootSource.indexOf("<ProfileEditorProvider>"), "Profile settings must share MobileFormPages with stories before opening a native form");

const publicProfileSource = appComponentSource("src/modules/wishlist/public-wishlist.jsx", "PublicProfile");
assert(!/<StoryAvatar\b/.test(publicProfileSource + relationshipPublicSource), "Public profile avatars must retain profile behavior without a stories entry");
