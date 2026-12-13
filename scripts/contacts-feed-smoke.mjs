import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { browserLaunchOptions } from './browser-runtime.mjs';
import { listenSmokeServer, smokePort, smokeOrigin } from './smoke-server.mjs';

async function openCardMenu(page, card) {
  await card.getByRole('button', { name: 'Ещё действия с визиткой', exact: true }).press('Enter');
  const menu = page.getByRole('menu');
  await menu.waitFor();
  return menu;
}

async function graphFrame(canvas, frames = 2) {
  for (let frame = 0; frame < frames; frame += 1) await new Promise(requestAnimationFrame);
  return canvas.toDataURL();
}

async function graphHasNodeInsideViewport(canvas) {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const left = Math.ceil(23 * canvas.width / canvas.clientWidth);
  const top = Math.ceil(23 * canvas.height / canvas.clientHeight);
  const pixels = canvas.getContext('2d').getImageData(left, top, canvas.width - left * 2, canvas.height - top * 2).data;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] > 210) return true;
  }
  return false;
}

function graphNodeCentres(canvas) {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const colors = probe.getContext('2d');
  colors.fillStyle = getComputedStyle(canvas).getPropertyValue('--foreground').trim();
  colors.fillRect(0, 0, 1, 1);
  const [r, g, b] = colors.getImageData(0, 0, 1, 1).data;
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  // The three fixture nodes have disjoint horizontal bounds at fit scale.
  // Their solid fill is more opaque than the connecting lines.
  const nodes = [];
  let current;
  for (let x = 0; x < width; x += 1) {
    let count = 0, sumY = 0;
    for (let y = 0; y < height; y += 1) {
      const i = (y * width + x) * 4;
      if (pixels[i + 3] < 210) continue;
      if (Math.abs(pixels[i] - r) > 5 || Math.abs(pixels[i + 1] - g) > 5
        || Math.abs(pixels[i + 2] - b) > 5) throw new Error('Graph nodes must share the foreground color');
      count += 1;
      sumY += y;
    }
    if (!count) {
      current = null;
      continue;
    }
    if (!current) {
      current = { sumX: 0, sumY: 0, count: 0 };
      nodes.push(current);
    }
    current.sumX += x * count;
    current.sumY += sumY;
    current.count += count;
  }
  return nodes.map(({ sumX, sumY, count }) => ({
    x: sumX / count * canvas.clientWidth / width,
    y: sumY / count * canvas.clientHeight / height,
  }));
}

const server = await createServer({ cacheDir: 'node_modules/.vite-contacts-smoke', server: { host: '127.0.0.1', port: smokePort(process.env.CONTACTS_PORT), strictPort: true, hmr: false, watch: null }, plugins: [{
  name: 'contacts-feed-fixture', enforce: 'pre',
  transform(source, id) { if (id.includes('/src/App.jsx?contacts-feed-test-export')) return `${source}\nexport { ContactsSpherePage } from \"./modules/contacts/contacts-page.jsx\";\nexport { ToastProvider } from \"./modules/shell/toast.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ProfileEditorProvider } from \"./modules/profile/profile-editor.jsx\";\nexport { PersistentProfileHero } from \"./modules/profile/profile-hero.jsx\";\nexport { PublicProfile } from \"./modules/wishlist/public-wishlist.jsx\";\nexport { CollectionNavigationProvider } from \"./modules/categories/collection-navigation.jsx\";`; },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith('/__contacts-feed')) return next();
    res.setHeader('Content-Type', 'text/html');
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/contacts-feed.jsx"></script></body></html>'));
  }); },
}] });
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
const viewports = [[320,844],[390,844],[768,844],[820,844],[1024,844],[1440,844],[1920,844],[1440,400],[390,400]];
try {
  for (const [width, height] of viewports) {
    const page = await browser.newPage({ viewport: { width, height } });
    const apiRequests = [];
    await page.route('**/api/**', route => {
      apiRequests.push(new URL(route.request().url()).pathname);
      return route.abort();
    });
    await page.goto(`${origin}/__contacts-feed`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.locator('.contact-card').first().waitFor();
    if ([320, 768, 1024, 1440].includes(width)) {
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
    }
    const friendNetwork = page.getByRole('button', { name: 'Сеть друзей', exact: true });
    assert.equal(await friendNetwork.count(), 0);
    assert.equal(await page.evaluate(() => window.feedTest.graphRequests), 0);
    await page.evaluate(() => window.feedTest.setGraphAccess(true));
    await friendNetwork.waitFor();
    assert.equal(await page.evaluate(() => window.feedTest.graphRequests), 0);
    if (width === 320) await page.evaluate(() => { window.feedTest.failGraph = true; });
    await friendNetwork.click();
    if (width === 320) {
      await page.getByRole('alert').getByText('Не удалось прочитать сеть').waitFor();
      await page.evaluate(() => { window.feedTest.failGraph = false; });
      await page.getByRole('button', { name: 'Попробовать снова', exact: true }).click();
    }
    const network = page.getByRole('region', { name: 'Сеть друзей Facebook', exact: true });
    const canvas = page.locator('canvas[aria-label^="Интерактивный граф связей друзей Facebook"]');
    await canvas.waitFor();
    await network.getByText('3 участника · 2 связи', { exact: true }).waitFor();
    const bounds = await canvas.boundingBox();
    assert.deepEqual([bounds.x, bounds.y, bounds.width, bounds.height], [0, 0, width, height], 'Graph must reach every viewport edge');
    const exitWorkspace = network.getByRole('button', { name: 'Вернуться к контактам' });
    assert.deepEqual(await exitWorkspace.evaluate(element => [element.offsetWidth, element.offsetHeight]), [48, 48]);
    const controls = network.getByRole('group', { name: 'Масштаб графа' });
    for (const button of await controls.getByRole('button').all()) {
      const size = await button.boundingBox();
      assert.deepEqual([size.width, size.height], [48, 48]);
      assert(size.x >= bounds.x && size.x + size.width <= bounds.x + bounds.width);
    }
    const still = await canvas.evaluate(graphFrame);
    assert.equal((await canvas.evaluate(graphNodeCentres)).length, 3, 'All nodes must paint with a shared color');
    assert.equal(await canvas.evaluate(graphFrame, 12), still, 'Graph positions and fit changed at rest');
    await controls.getByRole('button', { name: 'Увеличить масштаб' }).press('Enter');
    assert.notEqual(await canvas.evaluate(graphFrame), still, 'Zoom must repaint the canvas');
    await controls.getByRole('button', { name: 'Уменьшить масштаб' }).click();
    await controls.getByRole('button', { name: 'Показать весь граф' }).click();
    const restored = await canvas.evaluate(graphFrame);
    const pageScroll = await page.evaluate(() => window.scrollY);
    await page.mouse.move(8, height / 2);
    await page.mouse.wheel(0, height + 73);
    assert.equal(await page.evaluate(() => window.scrollY), pageScroll, 'Wheel should pan the workspace');
    assert.equal(await canvas.evaluate(graphHasNodeInsideViewport), false, 'Vertical pan must move beyond the graph');
    await canvas.press('Shift+ArrowDown');
    await controls.getByRole('button', { name: 'Показать весь граф' }).click();
    assert.equal(await canvas.evaluate(graphFrame), restored, 'Fit must recover the graph after panning away');
    if (width === 1440 && height === 844) {
      await canvas.evaluate(graphFrame);
      const before = await canvas.evaluate(graphNodeCentres);
      assert.equal(before.length, 3, 'Fit must bring all three nodes back into view');
      const box = await canvas.boundingBox();
      const dragged = before[2];
      await page.mouse.move(box.x + dragged.x, box.y + dragged.y);
      await page.mouse.down();
      await page.mouse.move(box.x + dragged.x + 34, box.y + dragged.y + 20, { steps: 4 });
      await page.mouse.up();
      await exitWorkspace.hover();
      const draggedFrame = await canvas.evaluate(graphFrame);
      assert.equal(await canvas.evaluate(graphFrame, 12), draggedFrame, 'Drag restarted layout');
      const after = await canvas.evaluate(graphNodeCentres);
      assert(Math.hypot(after[2].x - dragged.x, after[2].y - dragged.y) > 20, 'Dragged node must move');
      for (const index of [0, 1]) {
        assert(Math.hypot(after[index].x - before[index].x, after[index].y - before[index].y) <= 1.5, 'Drag must leave other nodes in place');
      }
      await controls.getByRole('button', { name: 'Показать весь граф' }).click();
      await page.mouse.move(8, height - 8);
      const fit = await canvas.evaluate(graphFrame);
      await page.keyboard.down('Control');
      await page.mouse.wheel(0, -1400);
      await page.keyboard.up('Control');
      assert.notEqual(await canvas.evaluate(graphFrame), fit, 'Modified wheel must zoom');
      await controls.getByRole('button', { name: 'Показать весь граф' }).click();
      await page.mouse.move(8, height / 2);
      const readGrid = () => canvas.evaluate(async element => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return element.parentElement.style.backgroundPosition;
      });
      await page.mouse.wheel(100007, 0);
      assert.equal(await canvas.evaluate(graphHasNodeInsideViewport), false);
      const first = await readGrid();
      await page.mouse.wheel(100007, 100009);
      assert.notEqual(await readGrid(), first, 'The grid must keep moving beyond the graph');
      assert.equal(await canvas.evaluate(graphHasNodeInsideViewport), false);
      await page.mouse.wheel(-200014, -100009);
      assert(await canvas.evaluate(graphHasNodeInsideViewport), 'Reversing the pan must return to the graph');
      await controls.getByRole('button', { name: 'Показать весь граф' }).click();
    }
    const native = width < 768;
    const participantCard = name => page.locator('[data-fb-graph-drawer]').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const switchToFriends = card => card.getByRole('button', { name: /^Друзья · /u }).click();
    const closeParticipant = card => (native ? page.locator('[data-mobile-form-page]:visible') : card).getByRole('button', { name: native ? 'Назад' : 'Закрыть карточку', exact: true }).click();
    const isNodeClickCheck = (width === 1440 && height === 844) || (width === 390 && height === 400);
    if (isNodeClickCheck) {
      await canvas.evaluate(graphFrame);
      const centers = await canvas.evaluate(graphNodeCentres);
      assert.equal(centers.length, 3);
      await canvas.click({ position: centers[2] });
      const selected = participantCard('Друг из примера');
      const companyField = selected.getByRole('combobox', { name: 'Компания' });
      await companyField.waitFor();
      assert.equal(await companyField.inputValue(), 'Компания');
      assert.equal(await selected.getByLabel('Имя', { exact: true }).inputValue(), 'Контакт 000');
      const notes = selected.getByLabel('Заметки', { exact: true });
      await notes.fill('Заметка из графа');
      await switchToFriends(selected);
      const friends = selected.getByRole('list', { name: 'Друзья в графе' }).getByRole('listitem');
      assert.deepEqual(await friends.locator('.text-rollapp-body').allTextContents(), ['Другой участник', 'Третий участник']);
      await selected.getByRole('button', { name: 'Контакт', exact: true }).click();
      assert.equal(await notes.inputValue(), 'Заметка из графа', 'Tabs must retain an unsaved draft');
      await page.evaluate(() => { window.feedTest.failGraphSave = true; });
      await selected.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await selected.getByRole('alert').getByText('Не удалось сохранить контакт из графа').waitFor();
      assert.equal(await notes.inputValue(), 'Заметка из графа', 'Failed save must retain an unsaved draft');
      await page.evaluate(() => { window.feedTest.failGraphSave = false; });
      await selected.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await page.getByText('Контакт обновлён', { exact: true }).waitFor();
      await closeParticipant(selected);
      await selected.waitFor({ state: 'hidden' });
    }
    const search = network.getByRole('searchbox');
    assert.equal((await search.boundingBox()).height, 48);
    await search.fill('нет совпадения');
    await network.getByRole('status').getByText('Ничего не найдено').waitFor();
    if (isNodeClickCheck) {
      await search.fill('третий');
      await network.getByRole('status').getByText('Найдено 1 · Enter открывает карточку').waitFor();
      const searchFrame = await canvas.evaluate(graphFrame);
      await search.press('Enter');
      const leaf = participantCard('Третий участник');
      await switchToFriends(leaf);
      const friends = leaf.getByRole('list', { name: 'Друзья в графе' }).getByRole('listitem');
      await friends.first().waitFor();
      assert.deepEqual(await friends.locator('.text-rollapp-body').allTextContents(), ['Друг из примера'], 'An incoming edge must appear without second-hop friends');
      if (!native) assert(await canvas.evaluate(graphFrame) !== searchFrame, 'Opening the drawer must highlight only direct edges');
      await closeParticipant(leaf);
      await leaf.waitFor({ state: 'hidden' });
      if (!native) assert(await canvas.evaluate(graphFrame) === searchFrame, 'Closing the drawer must restore search highlighting');
    }
    await search.fill('из примера');
    await network.getByRole('status').getByText('Найдено 1 · Enter открывает карточку').waitFor();
    await search.press('Enter');
    const drawer = participantCard('Друг из примера');
    if (isNodeClickCheck) assert.equal(await drawer.getByLabel('Заметки', { exact: true }).inputValue(), 'Заметка из графа');
    await switchToFriends(drawer);
    await drawer.getByText('24 общих друга').waitFor();
    await drawer.getByText('2 друга', { exact: true }).waitFor();
    assert.deepEqual(
      await drawer.getByRole('list', { name: 'Друзья в графе' }).getByRole('listitem').locator('.text-rollapp-body').allTextContents(),
      ['Другой участник', 'Третий участник'],
    );
    assert.equal(await drawer.getByText('Сообщество', { exact: true }).count(), 0);
    const backName = 'Назад к предыдущему участнику';
    assert.equal(await drawer.getByRole('button', { name: backName }).count(), 0);
    const shell = page.locator('[data-fb-graph-drawer]');
    const sourceUrl = page.url();
    await shell.evaluate(element => { element.dataset.sameDrawer = 'true'; });
    const friendRow = drawer.getByRole('button', { name: 'Другой участник', exact: true });
    assert((await friendRow.boundingBox()).height >= 48, 'Friend rows need a 48px target');
    if (native) await friendRow.press('Enter');
    else await friendRow.click();
    const friendDrawer = participantCard('Другой участник');
    const nameInput = friendDrawer.getByLabel('Имя', { exact: true });
    assert.equal(await nameInput.inputValue(), 'Другой участник');
    if (isNodeClickCheck) {
      await friendDrawer.getByLabel('Заметки', { exact: true }).fill('Новый контакт из графа');
      await friendDrawer.getByRole('button', { name: 'Добавить контакт', exact: true }).click();
      await friendDrawer.getByRole('button', { name: 'Сохранить', exact: true }).waitFor();
    }
    await switchToFriends(friendDrawer);
    const reverse = friendDrawer.getByRole('button', { name: 'Друг из примера', exact: true });
    await reverse.waitFor();
    assert.equal(await shell.getAttribute('data-same-drawer'), 'true');
    assert.equal(page.url(), sourceUrl);
    assert.equal(await friendDrawer.getByRole('link', { name: 'Профиль в Facebook' }).count(), 0);
    const back = friendDrawer.getByRole('button', { name: backName });
    assert.deepEqual(await back.evaluate(element => {
      const css = getComputedStyle(element);
      return [css.width, css.height, css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius];
    }), ['48px', '48px', '24px', '24px', '24px', '24px']);
    if (isNodeClickCheck) {
      await reverse.click();
      await drawer.getByRole('button', { name: backName }).click();
      await reverse.waitFor();
      assert(await reverse.evaluate(element => element === document.activeElement), 'Back must restore the previously selected row');
    }
    await back.click();
    await friendRow.waitFor();
    assert(await friendRow.evaluate(element => element === document.activeElement), 'Back must restore focus to the original friend');
    assert.equal(await drawer.getByRole('button', { name: backName }).count(), 0);
    const profileLink = drawer.getByRole('link', { name: 'Профиль в Facebook' });
    assert.equal((await profileLink.boundingBox()).height, 48);
    assert.equal(await profileLink.getAttribute('href'), 'https://www.facebook.com/example');
    await closeParticipant(drawer);
    await drawer.waitFor({ state: 'hidden' });
    await search.waitFor();
    if (width === 768) await search.press('Escape');
    else await exitWorkspace.click();
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'Сеть друзей');
    await friendNetwork.click();
    assert.equal(await search.inputValue(), 'из примера');
    assert.equal(await page.evaluate(() => window.feedTest.graphRequests), width === 320 ? 2 : 1);
    await search.press('Enter');
    await switchToFriends(drawer);
    await friendRow.click();
    await friendDrawer.waitFor();
    if (isNodeClickCheck) assert.equal(await friendDrawer.getByLabel('Заметки', { exact: true }).inputValue(), 'Новый контакт из графа');
    await page.evaluate(() => window.feedTest.setGraphAccess(false));
    await friendDrawer.waitFor({ state: 'detached' });
    await drawer.waitFor({ state: 'detached' });
    await friendNetwork.waitFor({ state: 'detached' });
    await canvas.waitFor({ state: 'detached' });
    await page.locator('.contact-card').first().waitFor();
    if (isNodeClickCheck) {
      await page.evaluate(() => {
        window.feedTest.largeGraph = true;
        window.feedTest.setGraphAccess(true);
      });
      await friendNetwork.click();
      await search.fill('с длинным списком');
      await network.getByRole('status').getByText('Найдено 1 · Enter открывает карточку').waitFor();
      await search.press('Enter');
      const longDrawer = participantCard('Участник с длинным списком');
      await switchToFriends(longDrawer);
      await longDrawer.getByText('72 друга', { exact: true }).waitFor();
      const friendRows = longDrawer.getByRole('list', { name: 'Друзья в графе' }).getByRole('listitem');
      assert.equal(await friendRows.count(), 72, 'Every distinct friend must appear, including reverse edges');
      const headerPhoto = longDrawer.locator('h1 [data-slot="avatar-image"], [data-slot="drawer-title"] [data-slot="avatar-image"]');
      await headerPhoto.waitFor();
      assert(await headerPhoto.evaluate(image => image.naturalWidth > 0), 'Participant photo must display');
      await friendRows.first().locator('[data-slot="avatar-fallback"]').waitFor();
      assert.equal(await friendRows.first().getByRole('button', { name: 'Связь 1', exact: true }).count(), 1);
      const scrollPosition = () => native ? page.evaluate(() => window.scrollY) : page.locator('[data-fb-graph-drawer] [data-slot="scroll-area-viewport"]:visible').evaluate(element => element.scrollTop);
      await friendRows.last().scrollIntoViewIfNeeded();
      const lastFriendPhoto = friendRows.last().locator('[data-slot="avatar-image"]');
      await lastFriendPhoto.waitFor();
      assert(await lastFriendPhoto.evaluate(image => image.naturalWidth > 0), 'Friend photo must display');
      const previousScroll = await scrollPosition();
      assert(previousScroll > 0);
      const lastFriend = friendRows.last().getByRole('button');
      const lastFriendName = await lastFriend.locator('.text-rollapp-body').textContent();
      assert.match(lastFriendName, /^Яна /u);
      await lastFriend.press('Enter');
      const lastFriendDrawer = participantCard(lastFriendName);
      await switchToFriends(lastFriendDrawer);
      await lastFriendDrawer.getByRole('button', { name: 'Участник с длинным списком', exact: true }).waitFor();
      assert.equal(await scrollPosition(), 0);
      await lastFriendDrawer.getByRole('button', { name: backName }).click();
      await lastFriend.waitFor();
      assert(Math.abs(await scrollPosition() - previousScroll) <= 1, 'Back must restore a deep position in the friend list');
      assert(await lastFriend.evaluate(element => element === document.activeElement), 'Back must focus the last opened friend');
      await closeParticipant(longDrawer);
      await longDrawer.waitFor({ state: 'hidden' });
      await search.fill('без связей');
      await search.press('Enter');
      const emptyDrawer = participantCard('Участник без связей');
      await switchToFriends(emptyDrawer);
      await emptyDrawer.getByText('У этого участника нет связей в графе.').waitFor();
      assert.equal(await emptyDrawer.getByRole('list').count(), 0);
    }
    assert.deepEqual(apiRequests, []);
    await page.close();
    console.log(`PASS ${width}×${height}: private fullscreen Facebook network, free pan, zoom, friend navigation, drawer focus and access revocation`);
  }
  for (const [width, height] of viewports) {
    const errors = [];
    const newContactsPage = async () => {
      const page = await browser.newPage({ viewport: { width, height } });
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('request', (request) => { if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) errors.push('Unexpected external request'); });
      await page.addInitScript(() => {
        window.cardTest = { copied: '', failCopy: false, shareMode: 'success', shares: [] };
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { async writeText(value) { if (window.cardTest.failCopy) throw Error('Denied'); window.cardTest.copied = value; } } });
        Object.defineProperty(navigator, 'share', { configurable: true, value: async (value) => { window.cardTest.shares.push(value); if (window.cardTest.shareMode === 'cancel') throw new DOMException('Cancelled', 'AbortError'); } });
        const encodeCanvas = HTMLCanvasElement.prototype.toDataURL;
        HTMLCanvasElement.prototype.toDataURL = function (...args) {
          if (window.cardTest.failQr) throw new Error('QR encoding failed');
          return encodeCanvas.apply(this, args);
        };
      });
      await page.route('**/api/**', (route) => { errors.push(`Unexpected API request: ${route.request().method()} ${new URL(route.request().url()).pathname}`); return route.abort(); });
      await page.goto(`${origin}/__contacts-feed`, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 48);
      return page;
    };
    let page = await newContactsPage();
    await page.getByText('Рядом · около 600 м', { exact: true }).waitFor();
    assert.equal(await page.locator('.contact-card').nth(1).getByText('Сейчас недоступно', { exact: true }).count(), 1);
    assert.equal(await page.getByRole('switch', { name: /^Определять мою геопозицию/ }).isChecked(), true);
    await page.evaluate(() => document.fonts.ready);
    {
      const view = page.getByRole('group', { name: 'Вид контактов' });
      const graph = page.getByRole('region', { name: 'Граф контактов' });
      await view.getByRole('button', { name: 'Граф', exact: true }).click();
      assert.equal(await page.locator('.contact-card').count(), 0);
      const input = graph.locator('input[type=file]');
      const graphFile = (ownerId) => ({ name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        format: 'rollapp-contact-graph', version: 1, ownerId, contacts: [0, 1, 2, 3, 4, 5, 6, 7, 8, 134].map(id => ({ id: String(id), name: `Контакт ${String(id).padStart(3, '0')}` })),
      })) });
      await input.setInputFiles(graphFile('other-owner'));
      await graph.getByRole('alert').getByText('Граф подготовлен для другого аккаунта Rollapp.').waitFor();
      await input.setInputFiles(graphFile('PRIVATE-ID'));
      await graph.getByText('Прямые связи Facebook: 10', { exact: true }).waitFor();
      const plot = graph.getByRole('group', { name: 'Подтверждённые прямые связи' });
      assert.equal(await plot.locator('line').count(), 8);
      const fits = await plot.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const nodes = [...element.querySelectorAll('button')].map(node => node.getBoundingClientRect());
        return nodes.every(node => node.height >= 47.5 && node.left >= bounds.left && node.top >= bounds.top && node.right <= bounds.right && node.bottom <= bounds.bottom);
      });
      assert(fits, 'Graph nodes must remain inside the plot with 48px targets');
      if ((width === 390 || width === 1440) && height === 844) await plot.screenshot({ path: `/tmp/rollapp-contacts-graph-${width}.png`, animations: 'disabled' });
      await graph.getByRole('button', { name: 'Далее', exact: true }).click();
      assert.equal(await plot.locator('line').count(), 2);
      const search = graph.getByRole('searchbox');
      await search.fill('134');
      await graph.getByText('Прямые связи Facebook: 1 из 10', { exact: true }).waitFor();
      const node = graph.getByRole('button', { name: 'Открыть контакт Контакт 134', exact: true });
      await node.focus();
      await node.press('Enter');
      await page.locator('.contact-detail__identity').getByRole('heading', { name: 'Контакт 134', exact: true }).waitFor();
      await page.getByRole('button', { name: width < 768 ? 'Назад' : 'Закрыть карточку контакта', exact: true }).click();
      await view.getByRole('button', { name: 'Список', exact: true }).click();
      await page.locator('.contact-card').first().waitFor();
      await view.getByRole('button', { name: 'Граф', exact: true }).click();
      assert.equal(await search.inputValue(), '134');
      await view.getByRole('button', { name: 'Список', exact: true }).click();
    }
    for (const index of [0, 1]) {
      const card = page.locator('.contact-card').nth(index);
      const footer = card.locator('.contact-card__footer');
      const favorite = footer.getByRole('button', { name: /в избранное$/ });
      assert.equal(await card.locator('.contact-card__avatar-wrap button').count(), 0);
      assert.equal(await favorite.count(), 1);
      const fits = await footer.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const star = element.querySelector('.contact-card__favorite').getBoundingClientRect();
        const actions = [...element.querySelectorAll('.contact-card__secondary-actions :is(button, a)')].map(action => action.getBoundingClientRect());
        return star.left - bounds.left <= 9 && star.bottom <= bounds.bottom && bounds.bottom - star.bottom <= 13 &&
          star.height === star.width && actions.every(action => action.left >= star.right + 7 && action.right <= bounds.right + 1);
      });
      assert(fits, 'Favorite must remain in the lower-left corner without overlapping notes or links');
      if (index === 0 && ((width === 390 && height === 844) || (width === 1440 && height === 844))) {
        await card.screenshot({ path: `/tmp/rollapp-contact-list-favorite-${width}.png`, animations: 'disabled' });
      }
    }
    const mobile = width < 768;
    {
      const create = page.locator('[data-add-fab]').getByRole('button', { name: 'Добавить контакт' });
      await create.click();
      const field = page.locator('.contact-detail__edit-form').getByRole('combobox', { name: 'Компания', exact: true });
      await field.waitFor();
      assert.equal(await page.getByRole('listbox', { name: 'Названия компаний' }).count(), 0);
      await field.fill('сев');
      const options = page.getByRole('listbox', { name: 'Названия компаний' }).getByRole('option');
      await options.first().waitFor();
      assert.deepEqual(await options.allTextContents(), ['Северная звезда', 'Группа Север']);
      assert.equal(await page.locator('.contact-card').filter({ hasText: 'Северная звезда' }).count(), 0, 'Company must be suggested before its contact page is loaded');
      const popup = page.locator('[data-slot="combobox-content"]').filter({ has: options.first() });
      await popup.evaluate(async element => Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))));
      const bounds = await options.first().boundingBox();
      assert(bounds && bounds.height >= 47.5 && bounds.x >= -0.5 && bounds.x + bounds.width <= width + 1, `${width}×${height}: company option bounds ${JSON.stringify(bounds)}`);
      if ((width === 390 && height === 400) || width === 1440) await page.screenshot({ path: `/tmp/rollapp-contact-companies-${width}-${height}.png` });
      await field.press('ArrowDown');
      await field.press('Enter');
      assert.equal(await field.inputValue(), 'Северная звезда');
      await field.fill('зелен');
      await page.getByRole('option', { name: 'Зелёный город', exact: true }).click({ timeout: 5000 });
      assert.equal(await field.inputValue(), 'Зелёный город');
      await field.fill('не отс');
      assert.equal(await options.count(), 0);
      await field.fill('сев');
      await options.first().waitFor();
      await field.press('Escape');
      await options.first().waitFor({ state: 'hidden' });
      assert.equal(await field.inputValue(), 'сев');
      await field.fill('Новая компания');
      await field.press('Tab');
      assert.equal(await field.inputValue(), 'Новая компания');
      await page.getByRole('button', { name: mobile ? 'Назад' : 'Закрыть добавление контакта', exact: true }).click();
      await field.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Открыть контакт Контакт 000', exact: true }).click();
      await field.waitFor();
      assert.equal(await field.inputValue(), 'Компания');
      await field.fill('сев');
      await options.first().click();
      assert.equal(await field.inputValue(), 'Северная звезда');
      await page.getByRole('button', { name: mobile ? 'Назад' : 'Закрыть карточку контакта', exact: true }).click();
      await field.waitFor({ state: 'hidden' });
      console.log(`PASS ${width}×${height}: company suggestions on create/edit, unloaded contact pages, keyboard and free text`);
    }
    const profileButton = page.getByRole('button', { name: 'Редактировать профиль Тестовый Пользователь', exact: false });
    assert.equal(await page.locator('[data-persistent-profile]').getByRole('button', { name: /QR-код/ }).count(), 0);
    const menu = page.getByRole('navigation', { name: 'Разделы профиля' });
    const cardButton = menu.getByRole('button', { name: 'Визитка и QR-код', exact: true });
    const heading = page.getByRole('heading', { name: 'Визитка и QR-код', exact: true });
    const ownerCard = page.locator(mobile ? '.mobile-form-page__surface' : '.profile-settings-dialog').filter({ has: heading });
    const requestsBeforeCard = await page.evaluate(() => window.feedTest.requests.length);
    await profileButton.click();
    assert((await cardButton.boundingBox()).height >= 48);
    await cardButton.click();
    const qrImage = ownerCard.getByRole('img', { name: 'QR-код профиля Тестовый Пользователь' });
    await qrImage.waitFor();
    await ownerCard.evaluate(async (element) => { await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => {}))); });
    assert.equal(await ownerCard.getByRole('region', { name: 'Проверка подписанной визитки' }).count(), 0);
    const cardMenu = await openCardMenu(page, ownerCard);
    assert.deepEqual(await cardMenu.getByRole('menuitem').allTextContents(), [
      'Скопировать ссылку', 'Скачать данные профиля (JSON)', 'Подписать в TON Testnet', 'Проверить подпись файла',
    ]);
    await page.keyboard.press('Escape');
    await cardMenu.waitFor({ state: 'hidden' });
    assert((await qrImage.getAttribute('src')).startsWith('data:image/png;base64,'));
    await qrImage.evaluate(image => image.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const body = ownerCard.locator('[data-contact-card-body]');
    assert(await body.evaluate((element) => element.scrollWidth <= element.clientWidth), 'Card body horizontal overflow');
    const closeButton = ownerCard.getByRole('button', { name: 'Назад', exact: true });
    const vcardButton = ownerCard.getByRole('button', { name: 'Сохранить контакт', exact: true });
    const closeBounds = await closeButton.boundingBox();
    assert.equal(Math.round(closeBounds.width), 48);
    const vcardBounds = await vcardButton.boundingBox();
    const bodyBounds = await body.boundingBox();
    const qrBounds = await qrImage.boundingBox();
    let scrollTop;
    if (mobile) {
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await body.evaluate(el => getComputedStyle(el).overflowY), 'visible');
      assert(qrBounds.y >= 0 && qrBounds.y + qrBounds.height <= vcardBounds.y + 1);
      assert.equal(closeBounds.y, vcardBounds.y);
      scrollTop = await page.evaluate(() => {
        scrollTo({ top: document.scrollingElement.scrollHeight, behavior: 'instant' });
        return scrollY;
      });
      const bottom = await body.boundingBox();
      assert(bottom.y + bottom.height <= vcardBounds.y + 1);
    } else {
      const bounds = await ownerCard.boundingBox();
      assert.equal(await ownerCard.getAttribute('data-swipe-direction'), 'right');
      assert(Math.abs(bounds.x + bounds.width - width) <= 1 && bounds.y <= 1 && Math.abs(bounds.height - height) <= 1);
      assert(qrBounds.y >= bodyBounds.y - 1 && qrBounds.y + qrBounds.height <= bodyBounds.y + bodyBounds.height + 1);
      assert(closeBounds.y + closeBounds.height <= bodyBounds.y && vcardBounds.y >= bodyBounds.y + bodyBounds.height);
      scrollTop = await body.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return element.scrollTop;
      });
    }
    if (height === 400) assert(scrollTop > 0, 'Card body must scroll in a short viewport');
    assert.deepEqual(await closeButton.boundingBox(), closeBounds, 'Close moved with the body');
    assert.deepEqual(await vcardButton.boundingBox(), vcardBounds, 'vCard moved with the body');
    for (const button of await ownerCard.locator('[data-control-bar] button').all()) {
      assert.equal(Math.round((await button.boundingBox()).height), 48);
      assert.deepEqual(await button.evaluate((element) => { const css = getComputedStyle(element); return [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius]; }), ['24px','24px','24px','24px']);
    }
    const vcardWait = page.waitForEvent('download');
    await vcardButton.click();
    const vcard = await vcardWait;
    assert.equal(vcard.suggestedFilename(), 'synthetic-user.vcf');
    const cardText = await readFile(await vcard.path(), 'utf8');
    assert(cardText.includes('FN:Тестовый Пользователь\r\n'));
    assert(cardText.includes(`URL:${origin}/synthetic-user\r\n`));
    assert.doesNotMatch(cardText, /PRIVATE|private@example/);
    const jsonWait = page.waitForEvent('download');
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скачать данные профиля (JSON)', exact: true }).click();
    const json = await jsonWait;
    const jsonText = await readFile(await json.path(), 'utf8');
    assert.deepEqual(Object.keys(JSON.parse(jsonText)), ['format','version','name','username','url']);
    assert.doesNotMatch(jsonText, /PRIVATE|private@example/);
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скопировать ссылку', exact: true }).click();
    assert.equal(await page.evaluate(() => window.cardTest.copied), `${origin}/synthetic-user`);
    await page.evaluate(() => { window.cardTest.failCopy = true; });
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скопировать ссылку', exact: true }).click();
    await ownerCard.getByRole('alert').waitFor();
    await page.evaluate(() => { window.cardTest.failCopy = false; });
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скопировать ссылку', exact: true }).click();
    assert.equal(await ownerCard.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate(() => window.cardTest.copied), `${origin}/synthetic-user`);
    await ownerCard.getByRole('button', { name: 'Поделиться ссылкой', exact: true }).click();
    assert.equal(await ownerCard.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate(() => window.cardTest.shares[0].url), `${origin}/synthetic-user`);
    await page.evaluate(() => { window.cardTest.shareMode = 'cancel'; });
    await ownerCard.getByRole('button', { name: 'Поделиться ссылкой', exact: true }).click();
    assert.equal(await ownerCard.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate(() => window.cardTest.shares.length), 2, 'Native Share cancellation was not exercised');
    await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); window.cardTest.copied = ''; });
    await ownerCard.getByRole('button', { name: 'Поделиться ссылкой', exact: true }).click();
    assert.equal(await page.evaluate(() => window.cardTest.copied), `${origin}/synthetic-user`, 'Share fallback did not copy the profile');
    await page.screenshot({ path: `/tmp/rollapp-contact-card-${width}-${height}.png` });
    await closeButton.click();
    await ownerCard.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === 'Визитка и QR-код');
    assert.equal(await page.evaluate(() => window.feedTest.requests.length), requestsBeforeCard, 'Card changed feed');
    if (height === 400) await page.evaluate(() => { window.cardTest.failQr = true; });
    await cardButton.press('Enter');
    if (height === 400) {
      const retryQr = ownerCard.getByRole('button', { name: 'Повторить QR-код', exact: true });
      await retryQr.waitFor();
      assert(await retryQr.evaluate((button) => button.checkVisibility() && button.offsetWidth <= button.parentElement.clientWidth && button.closest('[aria-busy]') === null), 'QR retry must fit in the body without clipping');
      await page.evaluate(() => { window.cardTest.failQr = false; });
      await retryQr.click();
    }
    await qrImage.waitFor();
    if (mobile) await page.goBack();
    else await page.keyboard.press('Escape');
    await ownerCard.waitFor({ state: 'detached' });
    await menu.waitFor();
    await page.getByRole('button', { name: mobile ? 'Назад' : 'Закрыть', exact: true }).click();
    await menu.waitFor({ state: 'detached' });
    console.log(`PASS ${width}×${height}: card integration, local QR, private-field isolation, real downloads, clipboard retry, share/cancel, focus, 48px controls`);
    await page.close();
    page = await newContactsPage();
    await page.evaluate(() => { window.firstCard = document.querySelector('.contact-card'); window.feedTest.failNext = true; scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}); });
    await page.getByRole('button', { name: 'Попробовать снова', exact: true }).waitFor();
    assert.equal(await page.locator('.contact-card').count(), 48, 'Failed append must retain cards');
    await page.getByRole('button', { name: 'Попробовать снова', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 96);
    assert(await page.evaluate(() => window.firstCard === document.querySelector('.contact-card')), 'Append remounted the grid');
    const star = page.getByRole('button', { name: 'Добавить Контакт 070 в избранное', exact: true });
    await star.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const before = await page.evaluate(() => ({ y: scrollY, requests: window.feedTest.requests.length }));
    await page.evaluate(() => { window.framesY = []; window.track = true; const frame = () => { window.framesY.push(scrollY); if(window.track) requestAnimationFrame(frame); }; frame(); });
    await star.click();
    await page.getByRole('button', { name: 'Убрать Контакт 070 из избранного', exact: true }).waitFor();
    await page.waitForTimeout(250);
    await page.evaluate(() => { window.track = false; });
    assert(await page.evaluate((y) => window.framesY.every((value) => Math.abs(value-y)<2), before.y), 'Favorite moved scroll position');
    assert.equal(await page.evaluate(() => window.feedTest.requests.length), before.requests, 'Favorite reloaded list');
    assert(await page.evaluate(() => window.firstCard === document.querySelector('.contact-card')));
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 144);
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 145);
    assert.equal(await page.locator('.contacts-load-more').count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal page overflow');
    assert.equal(await page.locator('.contact-card__name-row strong').first().textContent(), 'Контакт 000');
    await page.screenshot({ path: `/tmp/rollapp-contacts-${width}-${height}.png` });
    await page.evaluate(() => { window.feedTest.failPatch = true; });
    await page.getByRole('button', {name:'Добавить Контакт 144 в избранное',exact:true}).click();
    await page.getByText('Не удалось сохранить', {exact:true}).waitFor();
    assert.equal(await page.getByRole('button', {name:'Добавить Контакт 144 в избранное',exact:true}).getAttribute('aria-pressed'), 'false');
    await page.evaluate(() => scrollTo({top:0,behavior:'instant'}));
    await page.getByRole('button', {name:/^Избранные/}).click();
    await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 1);
    await page.evaluate(() => { window.feedTest.failPatch = false; });
    await page.getByRole('button', {name:'Убрать Контакт 070 из избранного',exact:true}).click();
    await page.getByText('В избранном пока нет контактов', {exact:true}).waitFor();
    await page.getByRole('button', {name:/^Избранные/}).click();
    await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 48);
    await page.evaluate(() => { window.feedTest.delay = 450; scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}); });
    await page.waitForFunction(() => document.querySelector('.contacts-load-more[aria-busy="true"]'));
    await page.evaluate(() => scrollTo({top:0,behavior:'instant'}));
    await page.getByRole('searchbox').fill('Контакт 001');
    await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 1);
    await page.waitForTimeout(550);
    assert.equal(await page.locator('.contact-card__name-row strong').textContent(), 'Контакт 001');
    const search = page.getByRole('searchbox', { name: 'Поиск по контактам', exact: true });
    await search.fill('Не существует');
    await page.getByText('Контакты не найдены', {exact:true}).waitFor();
    const clear = page.getByRole('button', { name: 'Очистить поиск', exact: true });
    assert.equal(await clear.count(), 1);
    if ((width === 390 && height === 844) || (width === 1440 && height === 844)) {
      await page.locator('.contacts-sphere__search').screenshot({ path: `/tmp/rollapp-contacts-search-${width}-${height}.png`, animations: 'disabled' });
    }
    await clear.press('Enter');
    await clear.waitFor({ state: 'detached' });
    assert.equal(await search.inputValue(), '');
    await page.locator('.contact-card').first().waitFor();
    await page.goto(`${origin}/__contacts-feed/public/synthetic-user`, { waitUntil: 'domcontentloaded' });
    const visitorCard = page.getByRole('button', { name: 'Визитка', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Цифровая визитка' });
    assert.deepEqual(await visitorCard.evaluate(button => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        width: box.width,
        height: box.height,
        text: button.textContent.trim(),
        iconOnly: button.hasAttribute('data-control-icon'),
        radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map(parseFloat),
      };
    }), { width: 48, height: 48, text: '', iconOnly: true, radii: [24, 24, 24, 24] });
    await visitorCard.click();
    await dialog.getByRole('img', { name: 'QR-код профиля Тестовый Пользователь' }).waitFor();
    const guestMenu = await openCardMenu(page, dialog);
    assert.equal(await guestMenu.getByRole('menuitem', { name: 'Подписать в TON Testnet', exact: true }).count(), 0);
    await guestMenu.getByRole('menuitem', { name: 'Проверить подпись файла', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await guestMenu.waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: 'Закрыть визитку', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert(await visitorCard.evaluate((element) => document.activeElement === element));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Public profile horizontal overflow');
    // Also inspect the card in the light theme and a short viewport.
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await visitorCard.click();
    await dialog.getByRole('img').waitFor();
    await dialog.evaluate(async (element) => { await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => {}))); });
    await page.screenshot({ path: `/tmp/rollapp-contact-card-light-${width}-${height}.png` });
    await page.mouse.click(8, height / 2);
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}×${height}: append, retry, end, favorite scroll/DOM, failure, filters, stale request, overflow; guest public card, light/dark`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
