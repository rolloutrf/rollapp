import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { listenSmokeServer, smokeOrigin } from "./smoke-server.mjs";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { localizedPageUrl } from "../shared/modules/shell/page-urls.js";

const server = await createServer({ server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, watch: null }, plugins: [{
  name: "member-invites-fixture", enforce: "pre",
  transform(source, id) {
    if (id.endsWith("/src/App.jsx?member-invites-smoke")) return `${source}\nexport { RegistrationForm } from \"./modules/auth/auth-pages.jsx\";\nexport { ProfileSettingsModal } from \"./modules/profile/profile-settings.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";`;
  },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith("/member-fixture")) return next();
    res.setHeader("Content-Type", "text/html");
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/member-invites.jsx"></script></body></html>'));
  }); },
}] });
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
const origin = smokeOrigin(server);
await mkdir("/tmp/rollapp-member-invites", { recursive: true });
try {
  for (const width of [320, 390, 768, 820, 1024, 1440, 1920]) {
    for (const height of width === 390 ? [844, 400] : [844]) {
      const authVariant = `&auth=1&invite=${"a".repeat(43)}`;
      const legacyError = width === 390 && height === 844 ? [`${authVariant}&auth_error=INVITE_INVALID`] : [];
      for (const variant of ["", "&assigned=1", "&invites=1", authVariant,
        `${authVariant}&auth_error=YANDEX_EMAIL_REQUIRED`, ...legacyError, "&profile=1", "&profile=1&assigned=1"]) {
        const page = await browser.newPage({ viewport: { width, height } });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        // Presentation checks run with all API traffic blocked.
        await page.route("**/api/**", route => route.abort());
        await page.goto(`${origin}/member-fixture?screen=1${variant}`, { waitUntil: "domcontentloaded" });
        await page.locator(variant.includes("profile") ? ".profile-settings-dialog" : variant.includes("invites") ? "#account-invite-email" : variant.includes("auth") ? ".auth-form" : ".member-flip-board").waitFor();
        if (variant.includes("auth")) {
          const submit = page.getByRole("button", { name: "Создать с Яндекс ID" });
          assert(await submit.isVisible());
          assert.equal(await page.locator("form button[type=submit]").count(), 1);
          assert.equal(await page.locator("form input[type=password], form input[type=email], .or, .member-flip-board").count(), 0);
          assert(await page.getByText("invited@example.com").isVisible());
          const emailButton = page.getByRole("button", { name: "Регистрация по почте" });
          await emailButton.press("Enter");
          assert.equal(await page.getByLabel("Почта", { exact: true }).inputValue(), "invited@example.com");
          assert.equal(await page.getByLabel("Почта", { exact: true }).isEditable(), false);
          if (variant === authVariant) {
            for (const theme of ["light", "dark"]) {
              await page.evaluate(value => document.documentElement.classList.toggle("dark", value === "dark"), theme);
              await page.evaluate(() => document.fonts.ready);
              const create = page.getByRole("button", { name: "Создать аккаунт", exact: true });
              await create.focus();
              assert(await create.evaluate(button => button === document.activeElement && button.getBoundingClientRect().height >= 48));
              assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
              if ([390, 1440].includes(width)) {
                await page.screenshot({ path: `/tmp/rollapp-member-invites/${width}-${height}-email-${theme}.png`, fullPage: true, animations: "disabled" });
              }
            }
          }
          await page.getByRole("button", { name: "Вернуться к Яндекс ID" }).click();
          const missingEmail = variant.includes("YANDEX_EMAIL_REQUIRED");
          if (missingEmail) {
            assert(await page.getByText("Яндекс не передал email", { exact: true }).isVisible());
            assert(await page.getByText(/разрешите передать адрес почты выбранного аккаунта/).isVisible());
          }
          if (legacyError.includes(variant)) {
            assert.equal(await page.getByText("Приглашение недействительно", { exact: true }).count(), 0);
          }
          const seller = variant === authVariant && width === 390 && height === 844;
          if (seller) {
            await page.getByRole("radio", { name: /^Бизнес/ }).check();
            await page.getByRole("combobox", { name: "Категория бизнеса" }).click();
            await page.getByRole("option", { name: /Продавец/ }).click();
            await page.getByRole("combobox", { name: "Раздел Вишлиста" }).click();
            await page.getByRole("option", { name: "Транспорт", exact: true }).click();
            await page.locator('[data-slot="select-content"]').filter({ hasText: "Транспорт" }).waitFor({ state: "hidden" });
          }
          if ((width === 390 || width === 1440) && height === 844 && !legacyError.includes(variant)) {
            await page.evaluate(() => document.fonts.ready);
            await page.screenshot({ path: `/tmp/rollapp-member-invites/${width}-yandex-registration${missingEmail ? "-email-required" : ""}.png`, fullPage: true, animations: "disabled" });
          }
          const [request] = await Promise.all([
            page.waitForRequest(request => new URL(request.url()).pathname.startsWith("/api/auth/")),
            submit.click(),
          ]);
          assert.equal(new URL(request.url()).pathname, "/api/auth/yandex/start");
          assert.equal(request.method(), "POST");
          assert.deepEqual(request.postDataJSON(), {
            invite: "a".repeat(43), next: "/app/wishes",
            accountType: seller ? "business" : "personal", businessCategory: seller ? "seller" : null, sellerSpace: seller ? "transport" : null,
          });
          await page.getByRole("alert").getByText(/Сервер временно недоступен/).waitFor();
          assert(await submit.isEnabled());
        }
        const profile = variant.includes("profile");
        const assignedProfile = profile && variant.includes("assigned");
        if (profile) await page.getByRole("button", { name: assignedProfile ? "Персональная информация" : "Инвайты", exact: true }).click();
        await page.evaluate(() => document.fonts.ready);
        if (profile && !assignedProfile) await page.locator("#account-invite-email").scrollIntoViewIfNeeded();
        if (assignedProfile) await page.locator(".member-flip-board").scrollIntoViewIfNeeded();
        if (!variant || variant.includes("assigned")) {
          const board = page.locator(".member-flip-board");
          const digits = board.locator(".member-flip-digit");
          assert.equal(await board.getAttribute("aria-hidden"), assignedProfile ? null : "true");
          assert.equal(await page.locator(".member-number-confetti").count(), 0);
          assert.equal(await digits.count(), 5);
          const faces = digits.locator(".member-flip-face--top");
          const number = assignedProfile ? "01234" : variant ? "30000" : "–––––";
          assert.equal((await faces.allTextContents()).join(""), number);
          if (assignedProfile) {
            const form = page.locator("#profile-editor-form");
            assert.equal(await form.getByRole("img", { name: "Ваш номер — #01234", exact: true }).count(), 1);
            assert.equal(await form.getByRole("heading", { name: "Номер участника", exact: true }).count(), 0);
            assert.equal(await form.getByText("Ваш номер — #01234", { exact: true }).count(), 0);
            assert.equal(await board.locator(".member-flip-face--out,.member-flip-face--in").count(), 0);
            const rail = await board.evaluate(element => {
              const outer = element.parentElement;
              const parent = outer.getBoundingClientRect();
              const gutters = getComputedStyle(outer);
              const style = getComputedStyle(element);
              const [first, , , , last] = element.children;
              return {
                direct: outer.id === "profile-editor-form",
                left: first.getBoundingClientRect().left - parent.left - parseFloat(gutters.paddingLeft),
                right: parent.right - last.getBoundingClientRect().right - parseFloat(gutters.paddingRight),
                border: style.borderTopWidth, padding: style.paddingLeft,
                background: [style.backgroundColor, style.backgroundImage],
                shadow: style.boxShadow,
              };
            });
            assert(rail.direct && Math.abs(rail.left) < 1 && Math.abs(rail.right) < 1, "Digits span the profile form content rail");
            assert.deepEqual([rail.border, rail.padding, ...rail.background, rail.shadow], ["0px", "0px", "rgba(0, 0, 0, 0)", "none", "none"]);
          }
          const boxes = await digits.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
          assert(boxes.every((box, index) => box.width >= 32 && box.top === boxes[0].top && (!index || box.left > boxes[index - 1].right)));
          const actions = page.locator(".member-number-page [data-page-action]");
          for (const action of await actions.all()) {
            const geometry = await action.evaluate(node => {
              const style = getComputedStyle(node);
              return [node.getBoundingClientRect().height, style.paddingInlineStart, style.paddingInlineEnd];
            });
            assert.deepEqual(geometry, [48, "24px", "24px"]);
          }
        }
        const measured = await page.evaluate(() => {
          const controls = [...document.querySelectorAll("button, input, .member-flip-board, .member-flip-digit")].filter(node => getComputedStyle(node).display !== "none").map(node => {
            const box = node.getBoundingClientRect();
            return { name: node.textContent || node.getAttribute("aria-label") || node.tagName, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
          }).filter(box => box.bottom >= 0 && box.top <= innerHeight);
          return { scrollWidth: document.documentElement.scrollWidth, controls };
        });
        assert(measured.scrollWidth <= width + 1, `${width}x${height} ${variant}: horizontal overflow`);
        for (const control of measured.controls) assert(control.left >= -1 && control.right <= width + 1, `${width}x${height} ${variant}: clipped ${control.name}`);
        if (profile && !assignedProfile) {
          const invite = await page.locator("#account-invite-email").boundingBox();
          assert(invite && invite.y < height && invite.y + invite.height > 0, `${width}x${height}: invite field is unreachable`);
        }
        assert.equal(errors.length, 0, `${width}x${height} ${variant}: ${errors.join("; ")}`);
        if ((width === 390 || width === 1440) && height === 844) await page.screenshot({ path: `/tmp/rollapp-member-invites/${width}-${variant || "empty"}.png`, fullPage: true });
        console.log(`PASS ${width}x${height} ${variant || "empty"}`);
        await page.close();
      }
      const page = await browser.newPage({ viewport: { width, height } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const token = width < 768 ? "a".repeat(43) : `v1.00000000-0000-0000-0000-000000000000.${"a".repeat(43)}`;
      const expiredToken = "b".repeat(43);
      const nextPath = "/app/wishes";
      let validations = 0;
      await page.route("**/api/**", route => route.abort());
      await page.route("**/api/me", route => route.fulfill({ json: { user: null } }));
      await page.route("**/api/auth/yandex/config", route => route.fulfill({ json: { enabled: true, legacySignInEnabled: false } }));
      await page.route("**/api/auth/invite/validate", route => {
        validations++;
        const { invite } = route.request().postDataJSON();
        if (invite === expiredToken) return route.fulfill({ status: 403, json: { code: "INVITE_INVALID" } });
        assert.equal(invite, token);
        return route.fulfill({ json: { valid: true, emailRegistration: !token.startsWith("v1."), email: "invited@example.com" } });
      });
      await page.goto(origin + localizedPageUrl(`/login?next=${encodeURIComponent(nextPath)}&auth_error=INVITE_REQUIRED`));
      const existingLogin = page.getByRole("link", { name: "Войти с Яндекс ID", exact: true });
      assert.equal(await existingLogin.getAttribute("href"), `/api/auth/yandex/start?next=${encodeURIComponent(nextPath)}`);
      await page.getByRole("link", { name: "Открыть приглашение", exact: true }).click();
      const input = page.getByLabel("Ссылка на приглашение", { exact: true });
      const submit = page.getByRole("button", { name: "Открыть приглашение", exact: true });
      await input.fill(`https://example.org/register#invite=${token}`);
      await input.press("Enter");
      assert.equal(await input.getAttribute("aria-invalid"), "true");
      assert.equal(validations, 0);
      if ([390, 1440].includes(width)) {
        await page.screenshot({ path: `/tmp/rollapp-member-invites/${width}-${height}-invite-recovery.png`, fullPage: true });
      }
      const geometry = await submit.evaluate(button => {
        const rect = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        return [rect.height, style.paddingInlineStart, style.paddingInlineEnd, rect.left >= 0, rect.right <= innerWidth];
      });
      assert.deepEqual(geometry, [48, "24px", "24px", true, true]);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await input.fill(origin + localizedPageUrl(`/register#invite=${expiredToken}`));
      await submit.click();
      await page.getByRole("heading", { name: "Приглашение недействительно", exact: true }).waitFor();
      await input.fill(origin + localizedPageUrl(`/register#invite=${token}`));
      await input.press("Enter");
      const signup = page.getByRole("button", { name: "Создать с Яндекс ID", exact: true });
      await signup.waitFor();
      const emailSignup = page.getByRole("button", { name: "Регистрация по почте" });
      assert.equal(await emailSignup.count(), token.startsWith("v1.") ? 0 : 1);
      if (!token.startsWith("v1.")) {
        await page.route("**/api/auth/register", route => route.fulfill({ status: 409, json: { error: "Аккаунт уже существует" } }));
        await emailSignup.click();
        await page.getByLabel("Имя", { exact: true }).fill("Анна");
        const password = page.getByLabel("Пароль", { exact: true });
        await password.fill("short");
        assert.equal(await password.evaluate(input => input.checkValidity()), false);
        await password.fill("sample-test-only");
        const [registration] = await Promise.all([
          page.waitForRequest(req => new URL(req.url()).pathname === "/api/auth/register"),
          password.press("Enter"),
        ]);
        assert.deepEqual(registration.postDataJSON(), {
          invite: token, email: "invited@example.com", name: "Анна", password: "sample-test-only",
          accountType: "personal", businessCategory: null, sellerSpace: null,
        });
        await page.getByText("Аккаунт уже существует").waitFor();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.getByRole("button", { name: "Вернуться к Яндекс ID" }).click();
      }
      const [request] = await Promise.all([
        page.waitForRequest(req => new URL(req.url()).pathname === "/api/auth/yandex/start"),
        signup.click(),
      ]);
      assert.equal(request.method(), "POST");
      assert.deepEqual(request.postDataJSON(), {
        invite: token, next: nextPath, accountType: "personal", businessCategory: null, sellerSpace: null,
      });
      assert.equal(validations, 2);
      assert.deepEqual(errors, []);
      console.log(`PASS ${width}x${height} invite recovery from login`);
      await page.close();
    }
  }
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion });
    const board = page.locator(".member-flip-board");
    const confetti = page.locator(".member-number-confetti");
    const status = page.getByRole("status");
    const submit = page.getByRole("button", { name: "Получить номер", exact: true });
    const pending = page.getByRole("button", { name: "Подбираем номер…", exact: true });
    const result = { number: "00217", receiptHash: "a".repeat(64) };
    let requests = 0;
    await page.route("**/api/**", route => route.abort());
    // Fulfill this one browser request inside the fixture. All other API calls are blocked.
    await page.route("**/api/me/member-number/draw", async route => {
      requests++;
      assert.equal(route.request().method(), "POST");
      assert.deepEqual(route.request().postDataJSON(), {});
      await pending.waitFor();
      assert(await pending.isDisabled());
      assert.equal(await confetti.count(), 0);
      if (reducedMotion === "no-preference") await board.locator(".member-flip-face--out").first().waitFor();
      else assert.equal(await board.locator(".member-flip-face--out").count(), 0);
      if (requests === 1 && reducedMotion === "no-preference") {
        await route.fulfill({ status: 409, json: { error: "Свободных номеров больше нет" } });
      } else {
        await route.fulfill({ json: result });
      }
    });
    await page.goto(`${origin}/member-fixture?screen=1`);
    await submit.press("Enter");
    if (reducedMotion === "no-preference") {
      await page.getByRole("alert").getByText("Свободных номеров больше нет").waitFor();
      assert.equal(await status.textContent(), "");
      assert.equal(await confetti.count(), 0);
      await submit.click();
      await page.waitForFunction(() => {
        const digits = document.querySelectorAll(".member-flip-digit");
        return digits[0]?.textContent === "00"
          && digits[4]?.querySelector(".member-flip-face--out")?.getAnimations().length > 0;
      });
    }
    await status.getByText(`#${result.number}`).waitFor();
    if (reducedMotion === "no-preference") {
      await confetti.waitFor({ state: "visible" });
      assert(await confetti.locator("span").evaluateAll(pieces => pieces.some(piece => piece.getAnimations().length > 0)));
      const edges = await confetti.evaluate(layer => {
        const { left, right } = layer.getBoundingClientRect();
        const [fromLeft, fromRight] = layer.children;
        return [left, right, fromLeft.offsetLeft, fromRight.offsetLeft + fromRight.offsetWidth];
      });
      assert.deepEqual(edges, [0, 390, 0, 390]);
    } else {
      assert.equal(await confetti.count(), 0);
    }
    const faces = await board.locator(".member-flip-face--top").allTextContents();
    assert.equal(faces.join(""), result.number);
    assert.equal(await board.locator(".member-flip-face--out").count(), 0);
    assert.equal(requests, reducedMotion === "no-preference" ? 2 : 1);
    assert(await page.getByText(result.receiptHash).isVisible());
    await confetti.waitFor({ state: "detached" });
    await page.screenshot({ path: `/tmp/rollapp-member-invites/390-revealed-${reducedMotion}.png`, fullPage: true });
    console.log(`PASS draw ${reducedMotion}`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
