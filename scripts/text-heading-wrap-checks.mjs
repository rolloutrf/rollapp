import assert from "node:assert/strict";

const title = "Расскажи про свой самый крутой проект? Почему он?";
const source = `## ${title}\n\nТекст под заголовком.`;
const viewports = [[320, 844], [390, 844], [390, 400], [768, 844], [820, 844], [1024, 844], [1440, 844], [1920, 844]];

export async function checkHeadingWrap(browser, origin) {
  for (const [width, height] of viewports) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => {
      errors.push("Unexpected API request");
      return route.abort();
    });
    for (const reader of [false, true]) {
      const query = new URLSearchParams({ source, chrome: "1" });
      if (reader) query.set("public", "1");
      await page.goto(`${origin}/__text-edit?${query}`);
      const heading = page.getByRole("heading", { level: 2, name: title, exact: true });
      await heading.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const geometry = await heading.evaluate(element => {
        const range = document.createRange();
        const bounds = element.getBoundingClientRect();
        const lines = new Map();
        let fits = true;
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (let index = 0; index < node.length; index++) {
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            const rect = range.getBoundingClientRect();
            if (!rect.width) continue;
            const character = node.data[index];
            lines.set(rect.top, (lines.get(rect.top) || "") + character);
            if (!/\s/u.test(character)) fits &&= rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
          }
        }
        return { fits, width: bounds.width, lines: [...lines.values()].map(line => line.trim()), hardBreaks: element.querySelectorAll("br").length };
      });
      assert(geometry.fits, `${width} × ${height}: heading glyphs must fit the document rail`);
      assert.equal(geometry.hardBreaks, 0, "Automatic wrapping must not insert a hard break");
      if (width >= 1024) {
        assert.equal(geometry.width, 768, "The fixture must use the same document width as the reported heading");
        assert.deepEqual(geometry.lines, ["Расскажи про свой самый крутой проект?", "Почему он?"]);
      }
      assert.deepEqual(await page.evaluate(() => window.inlineTest.saves), []);
      if (width === 390 || width === 1440) {
        await heading.screenshot({ path: `/tmp/rollapp-heading-wrap-${width}-${height}-${reader ? "read" : "edit"}.png` });
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS heading wrap ${width}×${height}: actual line breaks and width in editing and reading, no writes`);
  }
}
