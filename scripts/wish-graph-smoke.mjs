import {checkAnalysis} from "./graph-analysis-smoke.mjs";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";

const server = await createServer({ cacheDir: "node_modules/.vite-wish-graph", server: { host: "127.0.0.1", port: smokePort(), hmr: false, watch: null }, plugins: [{
  name: "wish-graph-fixture",
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith("/app/wishes")) return next();
    res.setHeader("Content-Type", "text/html");
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/wish-graph.jsx"></script></body></html>'));
  }); },
}] });
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    // Follow image draws from the thumbnail through the cached graph layer.
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
      const result = draw.call(this, image, ...args);
      if (image instanceof HTMLImageElement) this.canvas.photo = new URL(image.src).pathname;
      if (image.photo) {
        const [x, y, w, h] = args.slice(-4);
        const point = this.getTransform().transformPoint({ x: x + w / 2, y: y + h / 2 });
        (this.canvas.photos ??= []).push({ x: point.x, y: point.y, url: image.photo });
      }
      if (image.photos && this.canvas.isConnected) {
        const [x, y, w, h] = args;
        this.canvas.visiblePhotos = image.photos.map(photo => {
          const point = this.getTransform().transformPoint({ x: x + w * photo.x / image.width, y: y + h * photo.y / image.height });
          return { x: point.x, y: point.y, url: photo.url };
        });
      }
      return result;
    };
    const clear = CanvasRenderingContext2D.prototype.setTransform;
    CanvasRenderingContext2D.prototype.setTransform = function (...args) {
      this.canvas.photos = [];
      return clear.apply(this, args);
    };
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (name, x, y, ...args) {
      if (this.canvas.isConnected) (this.canvas.labels ??= {})[name] = { x, y };
      return paint.call(this, name, x, y, ...args);
    };
  });
  await page.route("**/api/**", route => route.abort());
  let edges = [];
  const entities = [{key:"wishlist:1",kind:"wishlist",title:"Кофемолка"},{key:"list:b",kind:"list",title:"Спорт"},{key:"wishlist:0", kind:"wishlist", title:"Чайник"}, {key:"task:t", kind:"task", title:"Зайти в магазин"}];
  await page.route("**/api/planning/entity-links**", route => {
    if (route.request().url().includes("diagnostics=1")) return route.fulfill({json:{
      ranked:[{key:"task:t",title:"Проверка",score:75}],issues:{missingProjects:[],missingTasks:[],orphanTasks:[],conflicts:[],stale:[],deficit:[]},unknownBudget:0,unknownActivity:0}});
    if (route.request().method() === "PATCH") {
      const {source,target,linked,relation} = route.request().postDataJSON();
      if (source.startsWith("goal:") && !linked) entities.splice(entities.findIndex(item => item.key === source),1);
      if (target.startsWith("goal:") && linked) entities.push({key:target,kind:"goal",title:target.slice(5)});
      edges = linked ? [{source,target,relation}] : [];
    }
    return route.fulfill({json:{entities,edges}});
  });
  let friendReads = 0;
  let friendMode = "ready";
  await page.route("**/api/wish-graph/friends", route => {
    friendReads++;
    if (friendMode === "error") return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { friends: friendMode === "empty" ? [] : [{
      id: "friend", name: "Ирина", username: "irina", avatarUrl: "/art/camera.svg",
      wishes: [{ id: "bike", title: "Велосипед", spaces: ["transport"], status: "active", imageUrl: "/art/plant.svg" }],
    }] } });
  });
  const trigger = page.getByRole("button", { name: "Открыть граф желаний" });
  const spaces = page.getByRole("combobox", { name: "Пространство графа" });
  const chooseSpace = async label => {
    await spaces.press("Enter");
    await page.getByRole("option", { name: label, exact: true }).click();
    await page.getByLabel("Интерактивный граф желаний · " + label).waitFor();
    assert.equal(await spaces.innerText(), label === "Все пространства" && page.viewportSize().width < 420 ? "Все" : label);
  };
  for (const [space, label] of [["places", "Места"], ["events", "События"], ["media", "Медиа"], ["food", "Еда"], ["transport", "Транспорт"], ["property", "Пространство"], ["products", "Товары"]]) {
    await page.goto(smokeOrigin(server) + "/app/wishes?tab=" + space);
    await trigger.waitFor();
    const box = await trigger.boundingBox();
    const assistant = await page.locator(".assistant-fab").boundingBox();
    assert.equal(box.width, 48);
    assert.equal(box.height, 48);
    assert.equal(box.x, assistant.x);
    assert.equal(box.y + box.height + 8, assistant.y);
    await trigger.click();
    await page.getByLabel("Интерактивный граф желаний · Все пространства").waitFor();
    await page.waitForFunction(() => document.querySelector(".fb-graph__canvas")?.visiblePhotos?.length === 10);
    const field = page.getByRole("searchbox");
    await chooseSpace(label);
    await page.waitForFunction(count => document.querySelector(".fb-graph__canvas").visiblePhotos?.length === count, space === "products" ? 4 : 2);
    await field.fill(space === "products" ? "Музей" : "Чайник");
    await page.getByText("Ничего не найдено").waitFor();
    await field.fill("");
    await chooseSpace("Все пространства");
    await field.fill(label);
    await page.waitForFunction(count => document.querySelector(".fb-graph__canvas").visiblePhotos?.length === count, space === "products" ? 4 : 2);
    await field.fill("");
    if (space !== "products") await page.getByLabel("Вернуться к вишлисту").click();
  }
  const canvas = page.locator(".fb-graph__canvas");
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const picture = async () => {
    await frame();
    return canvas.evaluate(el => el.toDataURL());
  };
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos?.length === 10);
  for (const width of [320,390,768,820,1024,1440,1920,844]) {
    await page.setViewportSize({ width, height: width === 844 ? 390 : 820 });
    await page.waitForFunction(() => document.querySelector(".fb-graph__canvas").height === innerHeight);
    for (const dark of [false, true]) {
      await page.evaluate(value => document.documentElement.classList.toggle("dark", value), dark);
      await frame();
      assert.equal((await canvas.boundingBox()).width, width);
      assert(await page.locator(".fb-graph__header").evaluate(el => el.scrollWidth <= el.clientWidth));
      if ([320,844,1440].includes(width)) {
        await page.getByRole("button",{name:"Диагностика графа"}).press("Enter");
        await page.getByText("75 из 100").waitFor();
        await page.getByText("Не хватает бюджета · 0").waitFor();
        await page.keyboard.press("Escape");
        await page.getByText("75 из 100").waitFor({state:"hidden"});
      }
      assert.equal((await spaces.boundingBox()).height, 48);
      const statusPicker = page.getByRole("combobox", {name:"Статус желания"});
      assert.equal((await statusPicker.boundingBox()).height, 48);
      await statusPicker.press("Enter");
      await page.getByRole("option", {name:"Продаю", exact:true}).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Статус желания");
      const scope = page.getByRole("combobox", { name: "Чьи желания" });
      assert.equal((await scope.boundingBox()).height, 48);
      await scope.press("Enter");
      await page.getByRole("option", { name: "Мои и друзей" }).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Чьи желания");
      await frame();
      const avatar = await canvas.evaluate(el => el.visiblePhotos.find(photo => photo.url.endsWith("black-cool.webp")));
      const header = await page.locator(".fb-graph__header").boundingBox();
      const actions = await page.locator(".fb-graph__actions").boundingBox();
      const centerY = (header.y + header.height + actions.y) / 2;
      assert.equal(header.height, width < 1024 ? 120 : 64);
      assert(Math.abs(avatar.x - width / 2) < 1 && Math.abs(avatar.y - centerY) < 1);
      await page.screenshot({ path: `/tmp/wg-round-${width}-${dark}.png` });
      const initial = await picture();
      await page.getByLabel("Увеличить масштаб").click();
      const zoomed = await picture();
      assert(initial !== zoomed);
      await page.getByLabel("Уменьшить масштаб").click();
      assert(zoomed !== await picture());
      await page.getByLabel("Показать весь граф").click();
      assert(initial === await picture());
    }
  }
  await page.setViewportSize({ width: 390, height: 400 });
  await frame();
  await chooseSpace("Пространство");
  await spaces.press("Enter");
  await page.getByRole("option", { name: "Все пространства" }).waitFor();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Пространство графа");
  assert.equal(await spaces.innerText(), "Пространство");
  await chooseSpace("Все пространства");
  await page.setViewportSize({ width: 390, height: 844 });
  await frame();
  const audience = page.getByRole("combobox", { name: "Чьи желания" });
  const toggle = async label => {
    await audience.press("Enter");
    await page.getByRole("option", { name: label, exact: true }).click();
    assert.equal(await audience.innerText(), label);
  };
  assert.equal(friendReads, 0);
  assert.equal(await audience.innerText(), "Только мои");
  await toggle("Мои и друзей");
  await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos?.length === 12);
  await chooseSpace("Транспорт");
  const lookup = page.getByRole("searchbox");
  await lookup.fill("Ирина");
  await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos?.length === 3);
  await lookup.fill("Велосипед");
  await lookup.press("Enter");
  await page.getByRole("button", { name: "Открыть «Велосипед» · Ирина" }).click();
  await page.waitForURL("**/detail");
  assert.equal(await page.title(), "bike");
  await page.goBack();
  await page.getByRole("button", { name: "Открыть «Велосипед» · Ирина" }).waitFor();
  assert.equal(await audience.innerText(), "Мои и друзей");
  await toggle("Только мои");
  await page.getByText("Ничего не найдено").waitFor();
  await lookup.fill("");
  await chooseSpace("Все пространства");
  for (const [mode, message] of [["empty", "У друзей пока нет доступных желаний"], ["error", "Не удалось загрузить желания друзей"]]) {
    friendMode = mode;
    await toggle("Мои и друзей");
    await page.getByText(message).waitFor();
    await toggle("Только мои");
    await page.getByText(message).waitFor({ state: "hidden" });
  }
  await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos?.length === 10);
  const separation = async () => {
    await frame();
    return canvas.evaluate(el => Math.hypot(el.visiblePhotos[1].x - el.visiblePhotos[0].x, el.visiblePhotos[1].y - el.visiblePhotos[0].y));
  };
  const filter = page.getByRole("group", { name: "Статус желания" });
  for (const [name, count] of [["Хочу", 8], ["Есть", 2], ["Продаю", 2], ["Все", 10]]) {
    const picker = filter.getByRole("combobox");
    await picker.click();
    await page.getByRole("option", { name, exact: true }).click();
    assert.equal(await picker.innerText(), name);
    await page.waitForFunction(n => document.querySelector("canvas").visiblePhotos?.length === n, count);
    if (name === "Есть") {
      await page.getByRole("searchbox").fill("лампа");
      await page.getByText("Ничего не найдено").waitFor();
      await page.getByRole("searchbox").fill("");
    }
  }
  const fitted = await separation();
  const cdp = await page.context().newCDPSession(page);
  const pinch = (type, distance) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: distance ? [{ id: 1, x: 195 - distance, y: 420 }, { id: 2, x: 195 + distance, y: 420 }] : [],
  });
  await pinch("touchStart", 40);
  await pinch("touchMove", 100);
  await pinch("touchEnd", 0);
  assert(await separation() > fitted * 1.5);
  await page.getByLabel("Показать весь граф").click();
  assert(Math.abs(fitted - await separation()) < 1);
  await page.setViewportSize({ width: 844, height: 390 });
  const search = page.getByRole("searchbox");
  await frame();
  await canvas.evaluate(el => { el.labels = {}; });
  await filter.getByRole("combobox").click();
  await page.getByRole("option", { name: "Есть", exact: true }).click();
  await chooseSpace("Пространство");
  await page.getByText("Ничего не найдено").waitFor();
  await chooseSpace("Товары");
  await search.fill("кофе");
  await page.waitForFunction(() => document.querySelector("canvas").labels["Кофемолка"]);
  await page.screenshot({ path: "/tmp/wg-search.png" });
  await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos?.length === 2);
  const point = await canvas.evaluate(el => el.visiblePhotos.find(photo => photo.url.endsWith("coffee.svg")));
  await page.mouse.click(point.x, point.y);
  const open = page.getByRole("button", { name: "Открыть «Кофемолка»" });
  await open.waitFor();
  await frame();
  await page.getByLabel("Увеличить масштаб").click();
  await frame();
  const focused = await canvas.evaluate(el => el.labels["Кофемолка"]);
  await open.click();
  await page.waitForURL("**/detail");
  assert.equal(await page.title(), "1");
  await page.goBack();
  await search.waitFor();
  assert.equal(await filter.getByRole("combobox").innerText(), "Есть");
  assert.equal(await spaces.innerText(), "Товары");
  assert.equal(await search.inputValue(), "кофе");
  await open.waitFor();
  await frame();
  assert.deepEqual(await canvas.evaluate(el => el.labels["Кофемолка"]), focused);
  await search.fill("несуществующее");
  await page.getByText("Ничего не найдено").waitFor();
  await search.fill("");
  await page.keyboard.press("Escape");
  await trigger.waitFor();
  await page.goto(smokeOrigin(server) + "/app/wishes?tab=products&dense");
  await trigger.click();
  await page.waitForFunction(() => document.querySelector(".fb-graph__canvas")?.visiblePhotos?.length === 101);
  await page.screenshot({ path: "/tmp/wg-dense.png" });
  for (const [width,height] of [[390,844],[1280,810],[320,460],[844,390]]) {
    await page.setViewportSize({width,height});
    for (const dark of [true,false]) {
      await page.goto(smokeOrigin(server)+"/app/wishes?tab=products&size="+width+"&dark="+dark);
      await page.evaluate(value => document.documentElement.classList.toggle("dark",value),dark);
      const tile = page.getByRole("button",{name:"Настройки списка «Спорт»"});
      await tile.press("Enter");
      await page.getByText("Настройки",{exact:true}).click();
      await page.waitForFunction(() => document.title === "b:Настройки списка «Спорт»");
      await tile.click();
      await page.getByText("Связать с…",{exact:true}).click();
      await page.getByLabel("Поиск объектов").waitFor();
      await page.getByRole("button",{name:"Закрыть связи"}).click();
      assert.match(await page.locator('[data-list-tile][aria-pressed=true]').innerText(),/Дом/);
      await trigger.click();
      const search = page.getByRole("searchbox", {name:"Поиск по графу"});
      await search.fill("Чайник");
      await search.press("Enter");
      await page.getByRole("button",{name:"Действия · Чайник"}).press("Enter");
      await page.getByText("Связать с…",{exact:true}).click();
      const input = page.getByLabel("Поиск объектов");
      await page.getByRole("combobox",{name:"Тип новой связи"}).click();
      await page.getByRole("option",{name:"Зависит от"}).click();
      await input.fill("магазин");
      await page.getByRole("button",{name:"Связать с «Зайти в магазин»"}).click();
      await page.getByText("Связано · 1").waitFor();
      await page.getByText("«Чайник» зависит от «Зайти в магазин»").waitFor();
      await page.screenshot({path:`/tmp/links-${width}-${dark}.png`});
      assert(await input.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
      await page.getByRole("button",{name:"Закрыть связи"}).click();
      await page.waitForFunction(() => document.querySelector("canvas").labels?.["Зависит от"]);
      await page.screenshot({path:`/tmp/typed-${width}-${dark}.png`});
      const types = page.getByRole("button",{name:"Типы сущностей и связей"});
      const type = name => page.getByRole("menuitemcheckbox",{name,exact:true});
      await types.press("Enter");
      await type("Задача").click();
      await page.waitForFunction(() => document.querySelector(".fb-graph__canvas").visiblePhotos.length === 1);
      await type("Желание").click();
      assert.equal(await type("Задача").getAttribute("aria-checked"),"true");
      assert.equal(await type("Желание").getAttribute("aria-checked"),"true");
      await page.waitForFunction(() => document.querySelector(".fb-graph__canvas").visiblePhotos.length === 2);
      await page.screenshot({path:`/tmp/graph-types-${width}-${dark}.png`});
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Типы сущностей и связей");
      assert.equal(await types.getAttribute("aria-description"),"Задача, Желание");
      await types.click();
      await type("Все типы").click();
      assert.equal(await type("Задача").getAttribute("aria-checked"),"false");
      await page.keyboard.press("Escape");
      assert.equal(await search.inputValue(),"Чайник");
      await search.fill("Зайти в магазин");
      await search.press("Enter");
      await page.getByRole("button",{name:"Действия · Зайти в магазин"}).click();
      await page.getByText("Связать с…",{exact:true}).click();
      await page.getByText("«Чайник» зависит от «Зайти в магазин»").waitFor();
      await page.getByRole("button",{name:"Поменять направление связи"}).click();
      await page.getByText("«Зайти в магазин» зависит от «Чайник»").waitFor();
      await page.getByRole("combobox",{name:"Тип связи с «Чайник»"}).click();
      await page.getByRole("option",{name:"Противоречит"}).click();
      await page.getByText("«Зайти в магазин» противоречит «Чайник»").waitFor();
      assert.equal(await page.getByRole("button",{name:"Поменять направление связи"}).count(),0);
      await page.getByRole("button",{name:"Убрать связь с «Чайник»"}).click();
      await page.getByText("Связано · 0").waitFor();
      await page.getByLabel("Тип объекта").click();
      await page.getByRole("option",{name:"Цель",exact:true}).click();
      const goal = "Цель " + width + " " + dark;
      await input.fill(goal);
      await page.getByRole("button",{name:"Создать и связать"}).click();
      await page.getByRole("button",{name:"Открыть связи «" + goal + "»"}).click();
      await page.getByRole("button",{name:"Убрать связь с «Зайти в магазин»"}).click();
      await page.getByText("Связано · 0").waitFor();
      await page.keyboard.press("Escape");
      await page.getByText("Ничего не найдено").waitFor();
      await search.fill("Кухня");
      const drawLink = page.getByRole("button",{name:"Связать перетаскиванием"});
      await drawLink.click();
      await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos.length === 3);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const [from,to] = await page.locator("canvas").evaluate(el => ["camera.svg","coffee.svg"].map(file => el.visiblePhotos.find(p => p.url.endsWith(file))));
      await page.mouse.move(from.x,from.y);
      await page.mouse.down();
      await page.mouse.move(to.x,to.y,{steps:6});
      await page.keyboard.press("Escape");
      await page.mouse.up();
      assert.equal(edges.length,0);
      if (width < 768) {
        const touch = await page.context().newCDPSession(page);
        const send = (type,point) => touch.send("Input.dispatchTouchEvent", {
          type, touchPoints:point ? [{id:1,x:point.x,y:point.y}] : [],
        });
        await send("touchStart",from);
        await send("touchMove",to);
        await send("touchEnd");
        await touch.detach();
      } else {
        await page.mouse.move(from.x,from.y);
        await page.mouse.down();
        await page.mouse.move(to.x,to.y,{steps:6});
        await page.mouse.up();
      }
      await page.getByText("Чайник → Кофемолка").waitFor();
      assert.equal(edges.length,0);
      await page.getByRole("combobox",{name:"Тип новой связи"}).click();
      await page.getByRole("option",{name:"Вдохновляет"}).click();
      await page.getByRole("button",{name:"Связать",exact:true}).click();
      await search.fill("");
      await types.click();
      await type("Вдохновляет").click();
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos.length === 3);
      assert.deepEqual(edges,[{source:"wishlist:0",target:"wishlist:1",relation:"inspires"}]);
      await search.fill("Чайник");
      await search.press("Enter");
      await page.getByRole("button",{name:"В фокус · Чайник"}).click();
      const depth = page.getByRole("combobox",{name:"Глубина связей"});
      await depth.click();
      await page.getByRole("option",{name:"Все уровни"}).click();
      await page.waitForFunction(() => document.querySelector("canvas").visiblePhotos.length === 2);
      await page.screenshot({path:`/tmp/rlfocus-${width}-${dark}.png`});
      await page.getByRole("button",{name:"Выйти из фокуса"}).click();
      assert.equal(await search.inputValue(),"Чайник");
      edges = [];
    }
  }
  await checkAnalysis(page,smokeOrigin(server));
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
