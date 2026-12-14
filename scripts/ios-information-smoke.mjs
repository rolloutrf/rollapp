import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import information from "../shared/modules/runtime/ios-information.json" with { type: "json" };

const origin = new URL(process.argv[2]).origin;
const screenshots = process.env.ROLLAPP_IOS_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch(browserLaunchOptions());
let checks = 0;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => { if (!response.ok()) errors.push(response.url()); });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith("/api/")) return route.continue();
    errors.push(url.pathname);
    return route.abort();
  });
  for (const [width, height] of [[320, 660], [390, 844], [768, 1024], [820, 1180], [1024, 768], [1440, 900], [1920, 1080], [844, 390]]) {
    await page.setViewportSize({ width, height });
    for (const name of ["support", "privacy"]) {
      const url = origin + "/ios/" + name;
      const response = await page.goto(url);
      assert.equal(response.status(), 200);
      assert.equal(page.url(), url);
      assert.equal(await page.locator("script").count(), 0);
      assert.equal(await page.locator("h1").innerText(), information[name].title);
      assert.equal(await page.locator("h2").count(), information[name].sections.length);
      const email = page.locator('a[href^="mailto:"]');
      assert.equal(await email.getAttribute("href"), "mailto:" + information.email);
      for (const theme of ["dark", "light"]) {
        await page.evaluate(async dark => {
          document.documentElement.classList.toggle("dark", dark);
          await document.fonts.ready;
          window.scrollTo(0, 0);
          document.activeElement?.blur();
        }, theme === "dark");
        const layout = await page.evaluate(() => {
          const article = document.querySelector("article");
          const text = getComputedStyle(article.querySelector("p"));
          const overflows = Array.from(document.querySelectorAll("article, article *"))
            .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.tagName);
          return [document.documentElement.scrollWidth, text.fontSize, text.lineHeight,
            article.getBoundingClientRect().width <= 768, overflows];
        });
        assert.deepEqual(layout, [width, "18px", "28px", true, []], `${name} ${theme} ${width}`);
        if (screenshots) await page.screenshot({ path: `${screenshots}/${name}-${theme}-${width}.png` });
        await page.locator("h1").evaluate(el => { el.tabIndex = -1; el.focus(); });
        await page.keyboard.press("Tab");
        assert.ok(await email.evaluate(el => el.matches(":focus-visible")));
        const related = page.locator('a[href^="/ios/"]');
        await page.keyboard.press("Tab");
        assert.ok(await related.evaluate(el => el.matches(":focus-visible")));
        await related.scrollIntoViewIfNeeded();
        assert.ok(await related.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1));
        checks++;
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(`PASS iOS public documents, ${checks} page/theme/viewport checks`);
} finally {
  await browser.close();
}
