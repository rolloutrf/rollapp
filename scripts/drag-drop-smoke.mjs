import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { browserLaunchOptions, smokePort } from './browser-runtime.mjs';
import { instrumentSmokeBrowser, smokeBrowserDiagnostics } from './smoke-browser-diagnostics.mjs';
const port = smokePort(5195);
const server = await createServer({ cacheDir: 'node_modules/.vite-drag-drop', server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null }, plugins: [{
  name: 'drag-drop-fixture', enforce: 'pre',
  transform(source, id) { if (id.includes('/src/modules/health/workouts.jsx?collection-badges-export')) return `${source}\nexport { WorkoutCard };`; if (id.includes('/src/App.jsx?drag-drop-test-export')) return `${source}\nexport { WishesPage } from \"./modules/wishlist/wishes-page.jsx\";\nexport { ProfileEditorProvider } from \"./modules/profile/profile-editor.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";\nexport { PublicWishGrid } from \"./modules/wishlist/public-wishlist.jsx\";`; },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => { if (!req.url.startsWith('/__drag-drop')) return next(); res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/drag-drop.jsx"></script></body></html>')); }); },
}] });
await server.listen();
const browser = instrumentSmokeBrowser(await chromium.launch(browserLaunchOptions()));
await mkdir('/tmp/rollapp-drag-drop', { recursive: true });
const calls = page => page.evaluate(() => window.dragTest.calls);
const order = (page, mode) => page.locator(mode === 'collection' ? '[data-sortable-card-id]' : '.wishes-page > .wish-grid > *').evaluateAll(nodes => nodes.map(node => node.dataset.sortableCardId || node.dataset.groupWishId || node.dataset.groupId));
async function load(page, query = '') {
  const destination = `http://127.0.0.1:${port}/__drag-drop${query}`;
  if (page.url().startsWith(`http://127.0.0.1:${port}/__drag-drop`)) await page.evaluate(query => window.dragTest.reset(query), query);
  else await page.goto(destination);
  const ready = query.includes('profile=guest') ? '[data-wishlist-list-navigation]'
    : query.includes('mode=list-tiles') ? '[data-wish-list-tile]'
    : query.includes('mode=badges') ? '[data-snippet-badge-case]'
    : '[data-group-wish-id], [data-sortable-card-id], .schedule-event';
  await page.locator(ready).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
}
async function start(page, mode = 'wishes', id = 'w0') {
  const source = page.locator(mode === 'collection' ? `[data-sortable-card-id="${id}"]` : `.wishes-page > .wish-grid [data-group-wish-id="${id}"]`);
  await source.scrollIntoViewIfNeeded();
  const rect = await source.boundingBox();
  // On a short viewport the card's top can be inside the auto-scroll band.
  // Pick it up at its visible centre so revealing the intended target cannot
  // start an unrelated edge-scroll reorder before the pointer moves there.
  const point = { x: rect.x + rect.width / 2, y: rect.y + (mode === 'wishes' ? rect.height / 2 : 20) };
  await page.mouse.move(point.x, point.y);
  assert(await source.evaluate((element, position) => element.contains(document.elementFromPoint(position.x, position.y)), point), 'The native pickup point must hit its source card');
  await page.mouse.down();
  if (mode === 'wishes') await page.waitForTimeout(280);
  await page.mouse.move(point.x + 12, point.y);
  const preview = page.locator(mode === 'collection' ? '.education-card--drag-preview' : '.wish-card--drag-preview');
  await preview.waitFor();
  const sizes = await source.evaluate(element => ({ width: element.offsetWidth, height: element.offsetHeight }));
  const snapshot = await preview.evaluate(element => ({ width: element.offsetWidth, height: element.offsetHeight, hidden: element.getAttribute('aria-hidden'), inert: element.inert }));
  assert(Math.abs(snapshot.width - sizes.width) <= 1 && Math.abs(snapshot.height - sizes.height) <= 1, 'Preview must retain source dimensions outside page CSS');
  assert(snapshot.inert && snapshot.hidden === 'true', 'Preview is isolated from interaction and accessibility');
}

const tileStorageKey = 'rollapp:wishlist-list-order:owner:media';
const tiles = page => page.locator('[data-wish-list-tile]');
const listOrder = page => tiles(page).evaluateAll(nodes => nodes.map(node => node.dataset.wishListTile));
const row = page => page.locator('[data-wishlist-list-navigation]');
const listPreview = page => page.locator('.wish-list-tile--preview');
async function showListTiles(page) {
  await page.evaluate(key => localStorage.removeItem(key), tileStorageKey);
  await load(page, '?mode=list-tiles');
  await row(page).evaluate(node => node.scrollTo({ left: 138, behavior: 'instant' }));
}
async function listPoints(page) {
  const bounds = await row(page).boundingBox();
  const source = await tiles(page).nth(0).boundingBox();
  const target = await tiles(page).nth(1).boundingBox();
  const x = Math.max(bounds.x + 25, source.x + 48);
  const y = source.y + 35;
  return { start: { x, y }, end: { x: x + target.x - source.x, y }, bounds };
}

const waitForTileShift = page => page.waitForFunction(() =>
  [...document.querySelectorAll('[data-wish-list-tile]')].some(tile => Number.parseFloat((tile.closest('.list-tabs__editable-tile') ?? tile).style.getPropertyValue('--list-tile-shift')) < 0),
null, { polling: 50, timeout: 5000 });

async function dragListWithMouse(page) {
  const { start, end } = await listPoints(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y);
  await listPreview(page).waitFor({ timeout: 2000 });
  await page.mouse.move(end.x, end.y);
  await waitForTileShift(page);
  await page.mouse.up();
  await listPreview(page).waitFor({ state: 'detached' });
}

async function checkDirectMouseListDrag(page) {
  await showListTiles(page);
  const initial = await listOrder(page);
  await dragListWithMouse(page);
  const moved = [initial[1], initial[0], ...initial.slice(2)];
  assert.deepEqual(await listOrder(page), moved);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), tileStorageKey), moved);
  assert.equal(await page.getByRole('button', { name: /Не отсортированные/ }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await calls(page), []);
}

async function checkListTileScopes(page) {
  await showListTiles(page);
  const initial = await listOrder(page);
  await dragListWithMouse(page);
  const moved = [initial[1], initial[0], ...initial.slice(2)];

  await load(page, '?mode=list-tiles&profile=owner');
  assert.deepEqual(await listOrder(page), moved, 'Owner profile shares the Media order with the dashboard');
  await row(page).evaluate(node => node.scrollTo({ left: 138, behavior: 'instant' }));
  await dragListWithMouse(page);
  await page.reload();
  await tiles(page).first().waitFor();
  assert.deepEqual(await listOrder(page), initial, 'Mouse reorder in the owner profile survives reload');

  await load(page, '?mode=list-tiles&products');
  assert.equal(await page.evaluate(() => localStorage.getItem('rollapp:wishlist-list-order:owner:products')), null);
  assert.deepEqual(await listOrder(page), initial, 'Products uses its own order');
  await row(page).evaluate(node => node.scrollTo({ left: 138, behavior: 'instant' }));
  await dragListWithMouse(page);
  assert.deepEqual(await listOrder(page), moved);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), tileStorageKey), initial, 'Products does not change Media');

  await load(page, '?mode=list-tiles&profile=guest');
  assert.equal(await tiles(page).count(), 0, 'Guest profile exposes no reorder targets');
  assert.equal(await row(page).locator('[data-list-tile]').count(), initial.length + 1);
  assert.deepEqual(await calls(page), [], 'List preferences require no API writes');
  await page.evaluate(() => localStorage.removeItem('rollapp:wishlist-list-order:owner:products'));
}

async function checkMouseListTiles(page, width) {
  await showListTiles(page);
  const initial = await listOrder(page);
  const { start } = await listPoints(page);
  assert.equal(await tiles(page).first().getAttribute('aria-pressed'), 'false');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await listPreview(page).waitFor();
  assert.equal(await listPreview(page).evaluate(node => getComputedStyle(node).backgroundImage), 'none',
    'Lifting an inactive tile must not add a mood gradient');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await listPreview(page).waitFor({ state: 'detached' });
  assert.deepEqual(await listOrder(page), initial);
  await page.mouse.click(start.x, start.y);
  assert.equal(await tiles(page).first().getAttribute('aria-pressed'), 'true', 'Short click still selects the tile');
  assert.equal(await listPreview(page).count(), 0);
  const settings = page.getByRole('button', { name: 'Настройки списка «Список 2»', exact: true });
  const selectedSettings = row(page).locator('.list-tabs__editable-tile').first().getByRole('button', { name: /Настройки списка/ });
  for (const dark of [false, true]) {
    await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
    for (const trigger of [selectedSettings, settings]) {
      await trigger.hover();
      assert.deepEqual(await trigger.evaluate(async button => {
        await Promise.all(button.getAnimations().map(animation => animation.finished));
        const style = getComputedStyle(button);
        const tile = button.closest('.list-tabs__editable-tile').querySelector('[data-list-tile]');
        return [style.backgroundColor, style.borderWidth, style.boxShadow,
          tile.getAttribute('aria-pressed') !== 'true' || style.color === getComputedStyle(tile).color];
      }), ['rgba(0, 0, 0, 0)', '0px', 'none', true], 'Only the dots are painted, including on hover and on the selected tile');
    }
  }
  await settings.scrollIntoViewIfNeeded();
  assert.deepEqual(await settings.evaluate(button => {
    const box = button.getBoundingClientRect();
    const glyph = button.querySelector('svg').getBoundingClientRect();
    const tile = button.closest('.list-tabs__editable-tile').querySelector('[data-list-tile]');
    const title = tile.querySelector('[data-slot="list-tile-label"]').getBoundingClientRect();
    return [box.width, box.height, glyph.width, glyph.height, title.right <= box.left];
  }), [48, 48, 20, 20, true]);
  if ([390, 1440].includes(width)) {
    await page.mouse.move(0, 0);
    await row(page).screenshot({ path: `/tmp/rollapp-drag-drop/${width}-list-settings.png` });
  }
  await settings.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Изменить список' });
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute('data-swipe-direction'), width < 768 ? 'down' : 'right');
  assert.equal(await dialog.getByRole('textbox', { name: 'Название' }).inputValue(), 'Список 2');
  assert.equal(await tiles(page).first().getAttribute('aria-pressed'), 'true', 'Opening another list preserves selection');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await settings.evaluate(button => {
    if (document.activeElement !== button) throw new Error('List settings did not restore focus');
    const glyph = getComputedStyle(button.querySelector('svg'));
    if (glyph.outlineStyle !== 'solid' || glyph.outlineWidth !== '2px') throw new Error('List settings lost its keyboard focus cue');
  });
  await row(page).evaluate(node => node.scrollTo({ left: 138, behavior: 'instant' }));
  for (const action of ['escape', 'outside', 'capture', 'drop']) {
    const point = await listPoints(page);
    await page.mouse.move(point.start.x, point.start.y);
    await page.mouse.down();
    await listPreview(page).waitFor();
    assert.equal(await listPreview(page).evaluate(node => node.inert && node.offsetWidth === 130 && node.offsetHeight === 100), true);
    const sourceTint = await tiles(page).first().evaluate(node => getComputedStyle(node).backgroundImage);
    assert.match(sourceTint, /^radial-gradient/);
    assert.equal(await listPreview(page).evaluate(node => getComputedStyle(node).backgroundImage), sourceTint,
      'The lifted tile must keep the original mood gradient outside the rail');
    await page.mouse.move(point.end.x, point.end.y);
    await waitForTileShift(page);
    if (action === 'escape') {
      await tiles(page).nth(1).evaluate(async node => {
        await Promise.all(node.getAnimations().map(animation => animation.finished));
      });
      await page.screenshot({ path: `/tmp/rollapp-drag-drop/${width}-list-tiles-lifted.png` });
      await page.keyboard.press('Escape');
    }
    if (action === 'outside') {
      const outsideY = point.bounds.y >= 15 ? point.bounds.y - 15 : point.bounds.y + point.bounds.height + 15;
      await page.mouse.move(point.end.x, outsideY);
    }
    if (action === 'capture') await row(page).evaluate(node => {
      if (!node.hasPointerCapture(1)) throw new Error('Wishlist row lost its native mouse capture');
      node.releasePointerCapture(1);
    });
    await page.mouse.up();
    await listPreview(page).waitFor({ state: 'detached' });
    const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), tileStorageKey);
    if (action === 'drop') {
      const moved = [initial[1], initial[0], ...initial.slice(2)];
      assert.deepEqual(stored, moved);
      assert.deepEqual(await listOrder(page), moved);
      assert.equal(await page.locator('[data-wish-list-tile="list0"]').getAttribute('aria-pressed'), 'true');
    } else {
      assert.equal(stored, null, `${action} leaves the saved order untouched`);
      assert.deepEqual(await listOrder(page), initial);
    }
  }
  await page.reload();
  await tiles(page).first().waitFor();
  assert.deepEqual(await listOrder(page), [initial[1], initial[0], ...initial.slice(2)]);
  const movedTile = page.locator('[data-wish-list-tile="list0"]');
  await movedTile.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual(await listOrder(page), initial);
  assert.equal(await movedTile.evaluate(node => document.activeElement === node), true);
  assert.deepEqual(await calls(page), [], 'List navigation is a browser preference');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
}

async function checkTouchListTiles(page, client) {
  await showListTiles(page);
  const initial = await listOrder(page);
  const { start } = await listPoints(page);
  const touch = (type, point) => client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  const scrollBefore = await row(page).evaluate(node => node.scrollLeft);
  await touch('touchStart', { x: start.x + 55, y: start.y });
  for (const delta of [20, 45, 85]) await touch('touchMove', { x: start.x + 55 - delta, y: start.y });
  await touch('touchEnd');
  await page.waitForFunction(before => document.querySelector('[data-wishlist-list-navigation]').scrollLeft > before, scrollBefore);
  assert.equal(await listPreview(page).count(), 0, 'A swipe before the hold scrolls normally');
  for (const finish of ['touchCancel', 'touchEnd']) {
    await showListTiles(page);
    const { start, end } = await listPoints(page);
    await touch('touchStart', start);
    await listPreview(page).waitFor();
    await touch('touchMove', end);
    await waitForTileShift(page);
    await touch(finish);
    await listPreview(page).waitFor({ state: 'detached' });
    assert.deepEqual(await listOrder(page), finish === 'touchEnd' ? [initial[1], initial[0], ...initial.slice(2)] : initial);
    assert.equal(await page.getByRole('button', { name: /Не отсортированные/ }).getAttribute('aria-pressed'), 'true');
  }
  await showListTiles(page);
  await page.getByRole('button', { name: 'Настройки списка «Список 2»', exact: true }).tap();
  const dialog = page.getByRole('dialog', { name: 'Изменить список' });
  await dialog.getByRole('textbox', { name: 'Название' }).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('button', { name: /Не отсортированные/ }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await calls(page), []);
}

async function checkListTileEdgeAndStorage(page) {
  await showListTiles(page);
  const initial = await listOrder(page);
  const { start, bounds } = await listPoints(page);
  const scrollBefore = await row(page).evaluate(node => node.scrollLeft);
  await page.mouse.move(bounds.x + 25, start.y);
  await page.mouse.down();
  await listPreview(page).waitFor();
  await page.waitForTimeout(240);
  assert.equal(await row(page).evaluate(node => node.scrollLeft), scrollBefore, 'A stationary hold at an edge does not auto-scroll');
  await page.mouse.move(bounds.x + bounds.width - 12, start.y, { steps: 5 });
  await page.waitForFunction(before => document.querySelector('[data-wishlist-list-navigation]').scrollLeft > before + 138, scrollBefore);
  await page.mouse.up();
  await listPreview(page).waitFor({ state: 'detached' });
  assert((await listOrder(page)).indexOf(initial[0]) > 1, 'Edge scrolling reaches beyond the initial visible tiles');

  await showListTiles(page);
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('Storage disabled', 'SecurityError');
      setItem.call(this, name, value);
    };
    window.dragTest.restoreStorage = () => { Storage.prototype.setItem = setItem; };
  }, tileStorageKey);
  try {
    const { start, end } = await listPoints(page);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await listPreview(page).waitFor();
    await page.mouse.move(end.x, end.y);
    await waitForTileShift(page);
    await page.mouse.up();
    assert.deepEqual(await listOrder(page), initial);
    assert.deepEqual(await page.evaluate(() => window.dragTest.errors), ['Не удалось сохранить порядок списков']);
    assert.deepEqual(await calls(page), []);
  } finally {
    await page.evaluate(() => window.dragTest.restoreStorage());
  }
}
const page = await browser.newPage({ viewport: { width: 320, height: 900 } });
const touch = await browser.newPage({ viewport: { width: 320, height: 900 }, hasTouch: true, isMobile: true });
const client = await touch.context().newCDPSession(touch);
let errors = [];
page.setDefaultNavigationTimeout(120000); touch.setDefaultNavigationTimeout(120000);
page.on('pageerror', error => errors.push(error.message));
touch.on('pageerror', error => errors.push(error.message));
for (const target of [page, touch]) await target.route('**/*', route => { const url = new URL(route.request().url()); if (url.pathname.startsWith('/api/')) { errors.push('Unexpected API request'); return route.abort(); } return url.origin === `http://127.0.0.1:${port}` ? route.continue() : route.abort(); });
try {
  for (const width of (process.env.DRAG_WIDTHS || '320,390,767,768,820,1024,1440,1920').split(',').map(Number)) {
    await page.setViewportSize({ width, height: width === 820 ? 450 : 900 });
    errors = [];
    await touch.setViewportSize({ width, height: width === 820 ? 450 : 900 });
    console.log(`RUN ${width}: drag/drop matrix`);
    await load(page, "?mode=list-tiles");
    await load(touch, "?mode=list-tiles");
    await checkDirectMouseListDrag(page);
    await checkMouseListTiles(page, width);
    await checkTouchListTiles(touch, client);
    if (width === 390) await checkListTileEdgeAndStorage(page);
    if ([390, 1440].includes(width)) await checkListTileScopes(page);
    console.log(`PASS ${width}: list tiles mouse/touch hold, swipe, cancellation, reload and keyboard reorder`);
    if (process.argv.includes('--list-tiles-only')) {
      assert.deepEqual(errors, []);
      continue;
    }

    for (const [target, input] of [[page, 'mouse'], [touch, 'touch']]) {
      await load(target, '?mode=badges');
      for (const dark of [true, false]) {
        await target.evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
        const badges = await target.locator('[data-snippet-badge-case]').evaluateAll(cards => cards.map(card => {
          const badge = card.querySelector('.collection-snippet__badge'), label = badge.querySelector('span'), icon = badge.querySelector('svg'), media = card.querySelector('.collection-snippet__media');
          const box = el => { const r = el.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height }; };
          const range = document.createRange(); range.selectNodeContents(label);
          return { status:card.dataset.snippetBadgeCase, badge:box(badge), media:box(media), icon:box(icon), glyphs:[...range.getClientRects()].map(r => ({left:r.left,right:r.right,top:r.top,bottom:r.bottom})) };
        }));
        assert.equal(badges.length, 6, 'All owner/read-only workout statuses must be rendered');
        for (const {status,badge,media,icon,glyphs} of badges) {
          assert(badge.left >= media.left && badge.right <= media.right && badge.top >= media.top && badge.bottom <= media.bottom, `${width} ${input} ${status}: badge leaves the media`);
          assert.equal(icon.width,12, 'Status icon must not shrink beside a long label');
          assert(glyphs.length && glyphs.every(r => r.left >= badge.left - .5 && r.right <= badge.right + .5 && r.top >= badge.top - .5 && r.bottom <= badge.bottom + .5), `${width} ${input} ${status}: status text is clipped`);
        }
        assert(await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Status labels must not widen the document');
      }
      await target.evaluate(() => document.documentElement.classList.add('dark'));
      if ([390,1440].includes(width)) await target.screenshot({path:`/tmp/rollapp-drag-drop/status-tags-${input}-${width}.png`});
    }
    console.log(`PASS ${width}: complete workout status labels in both themes with mouse, touch and read-only cards`);
    for(const interleaved of [false,true]) for(const id of ['w1','w4']) for(const result of ['save','outside','fail']) {
      await load(page, `?groups${interleaved?'&interleaved':''}${result==='fail'?'&fail':''}`);
      const before=await order(page,'wishes');
      await start(page,'wishes',id);
      const target=page.locator('.wishes-page > .wish-grid [data-group-id="g0"]');
      await target.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
      const box=await target.boundingBox();
      assert.deepEqual(await order(page,'wishes'),before,'Revealing the target must not reorder unrelated cards before the intended hover');
      // Use the card's left edge, but keep the pointer out of the viewport's
      // vertical auto-scroll bands while the reorder intent is confirmed.
      const point={ x:box.x+3, y:box.y+box.height/2 };
      assert(point.y>=88 && point.y<=page.viewportSize().height-88,'Target edge must be outside the auto-scroll bands');
      assert(await target.evaluate((element, {x,y}) => element.contains(document.elementFromPoint(x,y)), point),'Reorder pointer must hit the group tile');
      await page.mouse.move(point.x,point.y); await page.waitForTimeout(380);
      const expected=before.filter(key=>key!==id),index=expected.indexOf('g0');
      expected.splice(index+(before.indexOf(id)<before.indexOf('g0')?1:0),0,id);
      assert.deepEqual(await order(page,'wishes'),expected,`${width}: item and whole group must reorder at the edge (${id})`);
      if(result==='outside') await page.mouse.move(1,1);
      else {const moved=await page.locator(`[data-group-wish-id="${id}"]`).boundingBox();await page.mouse.move(moved.x+moved.width/2,moved.y+20);}
      await page.mouse.up();await page.waitForTimeout(100);
      const writes=await calls(page);
      assert.equal(writes.filter(call=>call.path==='/wishes/reorder').length,result==='outside'?0:1,'Mixed reorder saves exactly once, outside cancels');
      assert(!writes.some(call=>call.path.includes('/groups')),'Edge reorder must not change membership');
      assert.deepEqual(await order(page,'wishes'),result==='save'?expected:before,'Mixed reorder result/rollback');
      if(result==='save') {
        const saved=writes.find(call=>call.path==='/wishes/reorder').payload.wishIds;
        assert(saved.indexOf(interleaved?'w8':'w3')===saved.indexOf('w2')+1,'Group members remain one ordered block');
        await page.evaluate(()=>window.dragTest.remount());
        await page.locator('[data-group-id="g0"]').waitFor();
        assert.deepEqual(await order(page,'wishes'),expected,'Canonical dashboard reload retains mixed order');
      }
    }
    console.log(`PASS ${width}: item/group edge reorder both directions, save/reload, outside/failure rollback`);
    for(const confirmed of [false,true]) {
      await load(page,'?groups');await start(page,'wishes','w1');
      const target=page.locator('[data-group-id="g0"]');await target.scrollIntoViewIfNeeded();
      const box=await target.locator('.wish-group-tile__preview').boundingBox();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
      if(confirmed) await page.locator('[data-group-id="g0"].is-drop-target').waitFor();
      await page.mouse.up();await page.waitForFunction(()=>window.dragTest.calls.length===1);
      const writes=await calls(page);
      const remaining=Array.from({length:8},(_,index)=>`w${index+4}`);
      assert.deepEqual(writes,confirmed
        ? [{path:'/lists/general/groups/g0/wishes',payload:{wishId:'w1'}}]
        : [{path:'/wishes/reorder',payload:{wishIds:['w0','w2','w3','w1',...remaining]}}],
      'A quick center drop reorders once; only confirmed grouping changes membership and never writes order');
      const expected=confirmed?['w0','g0',...remaining]:['w0','g0','w1',...remaining];
      assert.deepEqual(await order(page,'wishes'),expected);
      await page.evaluate(()=>window.dragTest.remount());
      await page.locator('[data-group-id="g0"]').waitFor();
      assert.deepEqual(await order(page,'wishes'),expected,'Quick transfer and confirmed membership both survive canonical reload');
    }


    for (const sourceId of ['w2','w3']) for (const outcome of ['save','Escape','fail']) {
      await load(page, `?groups&products${outcome === 'fail' ? '&fail' : ''}`);
      await page.getByRole('button',{name:'Открыть группу «Группа», 2 желания',exact:true}).click();
      const grid = page.locator('.wish-group-open > .wish-grid');
      await grid.waitFor();
      const source = grid.locator(`[data-group-wish-id="${sourceId}"]`);
      const targetId = sourceId === 'w2' ? 'w3' : 'w2';
      const expected = ['w3','w2'];
      await source.scrollIntoViewIfNeeded();
      const sourceBox = await source.boundingBox();
      await page.mouse.move(sourceBox.x+sourceBox.width/2,sourceBox.y+20); await page.mouse.down();
      await page.waitForTimeout(280);
      const targetBox = await grid.locator(`[data-group-wish-id="${targetId}"]`).boundingBox();
      await page.mouse.move(targetBox.x+targetBox.width/2,targetBox.y+20,{steps:24});
      await page.waitForFunction(expected => JSON.stringify([...document.querySelector('.wish-group-open > .wish-grid').children].map(e=>e.dataset.groupWishId)) === JSON.stringify(expected),expected);
      await page.waitForTimeout(380);
      const gap = await grid.evaluate(grid=>{
        const boxes=[...grid.children].map(e=>e.getBoundingClientRect());
        if(boxes[0].right<=boxes[1].left||boxes[1].right<=boxes[0].left){
          boxes.sort((a,b)=>a.left-b.left);
          return {x:(boxes[0].right+boxes[1].left)/2,y:Math.max(boxes[0].top,boxes[1].top)+20};
        }
        boxes.sort((a,b)=>a.top-b.top);
        return {x:Math.max(boxes[0].left,boxes[1].left)+20,y:(boxes[0].bottom+boxes[1].top)/2};
      });
      await page.mouse.move(gap.x,gap.y);
      assert(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)===document.querySelector('.wish-group-open > .wish-grid'),gap),'Open-group drop must hit a real gap in the source grid');
      assert.deepEqual(await calls(page),[]);
      if(outcome==='Escape')await page.keyboard.press('Escape');
      await page.mouse.up();
      if(outcome!=='Escape')await page.waitForFunction(()=>window.dragTest.calls.length===1);
      if(outcome==='fail')await page.waitForFunction(()=>window.dragTest.errors.length>0);
      const finalOrder=outcome==='save'?expected:['w2','w3'];
      await page.waitForFunction(expected=>JSON.stringify([...document.querySelector('.wish-group-open > .wish-grid').children].map(e=>e.dataset.groupWishId))===JSON.stringify(expected),finalOrder);
      assert.deepEqual(await calls(page),outcome==='Escape'?[]:[{path:'/wishes/reorder',payload:{wishIds:['w0','w1','w3','w2',...Array.from({length:8},(_,i)=>`w${i+4}`)]}}]);
      if(outcome==='Escape'){
        await page.keyboard.press('Escape');
        await grid.waitFor({state:'hidden'});
      }
    }
    console.log(`PASS ${width}: open-group grid-gap reorder, Escape and failed-save rollback in both directions`);
    for (const sourceFirst of [false, true]) for (const intent of ['quick-center', 'edge-jitter', 'group']) {
      console.log(`RUN ${width}: two tiles ${sourceFirst ? 'after' : 'before'}/${intent}`);
      await load(page, `?pair&products${sourceFirst ? '&sourcefirst' : ''}`);
      const source = page.locator('[data-group-wish-id="w1"]');
      await source.scrollIntoViewIfNeeded();
      const sourceBox = await source.locator('.wish-card__image').boundingBox();
      const target = page.locator('[data-group-id="g0"]');
      const targetBox = await target.locator('.wish-group-tile__preview').boundingBox();
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
      await page.mouse.down();
      const x = intent === 'edge-jitter' ? targetBox.x + (sourceFirst ? targetBox.width - 3 : 3) : targetBox.x + targetBox.width / 2;
      const y = targetBox.y + targetBox.height / 2;
      // Playwright paces each step by a browser frame. Keep the approach to
      // the center short so a slow run cannot turn it into a sustained edge hover.
      const steps = { 'quick-center': 1, 'edge-jitter': 24, group: 6 }[intent];
      await page.mouse.move(x, y, { steps });
      if (intent === 'edge-jitter') {
        for (let step = 0; step < 16; step++) {
          await page.mouse.move(x, y + step % 2);
          await page.waitForTimeout(35);
        }
        assert.deepEqual(await order(page, 'wishes'), sourceFirst ? ['g0', 'w1'] : ['w1', 'g0'], 'The two tiles must stay reordered while the pointer remains at the original edge');
        await page.screenshot({ path: `/tmp/rollapp-drag-drop/${width}-two-tiles-${sourceFirst ? 'after' : 'before'}-before-drop.png` });
      } else if (intent === 'group') await target.locator('xpath=self::*[contains(@class,"is-drop-target")]').waitFor();
      assert.deepEqual(await calls(page), [], 'A two-tile gesture must not save before release');
      await page.mouse.up();
      await page.waitForFunction(() => window.dragTest.calls.length === 1);
      const expected = intent === 'group'
        ? [{ path: '/lists/general/groups/g0/wishes', payload: { wishId: 'w1' } }]
        : [{ path: '/wishes/reorder', payload: { wishIds: sourceFirst ? ['w0', 'w1'] : ['w1', 'w0'] } }];
      assert.deepEqual(await calls(page), expected, 'Two visible tiles must reorder in both directions and still allow confirmed grouping');
      assert.deepEqual(await order(page, 'wishes'), intent === 'group' ? ['g0'] : sourceFirst ? ['g0', 'w1'] : ['w1', 'g0']);
    }
    console.log(`PASS ${width}: two-tile center drop, stationary edge release and confirmed grouping`);
    for (const sourceKind of ['wish', 'group']) for (const sourceFirst of [false, true]) for (const outcome of ['save', 'Escape', 'fail']) {
      await load(page, `?pair&products${sourceFirst ? '&sourcefirst' : ''}${outcome === 'fail' ? '&fail' : ''}`);
      const original = await order(page, 'wishes');
      const expected = [...original].reverse();
      const source = page.locator(sourceKind === 'wish' ? '[data-group-wish-id="w1"]' : '[data-group-id="g0"]');
      await source.scrollIntoViewIfNeeded();
      const sourceBox = await source.boundingBox();
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + 20);
      await page.mouse.down();
      await page.waitForTimeout(280);
      const target = page.locator(sourceKind === 'wish' ? '[data-group-id="g0"]' : '[data-group-wish-id="w1"]');
      const box = await target.boundingBox();
      await page.mouse.move(box.x + 3, box.y + 20, { steps: 24 });
      await page.waitForFunction(expected => JSON.stringify([...document.querySelector('.wishes-page > .wish-grid').children].map(e => e.dataset.groupId || e.dataset.groupWishId)) === JSON.stringify(expected), expected);
      await page.waitForTimeout(380);
      const gap = await page.locator('.wishes-page > .wish-grid').evaluate(grid => {
        const boxes = [...grid.children].map(e => e.getBoundingClientRect()).sort((a,b) => a.left-b.left);
        return { x: (boxes[0].right + boxes[1].left) / 2, y: Math.max(boxes[0].top, boxes[1].top) + 20 };
      });
      await page.mouse.move(gap.x, gap.y);
      assert(await page.evaluate(({x,y}) => {
        const element = document.elementFromPoint(x,y);
        return element === document.querySelector('.wishes-page > .wish-grid');
      }, gap), 'Gap drop must hit the grid itself, not a card or its descendants');
      assert.deepEqual(await calls(page), [], 'A preview in a grid gap must remain unsaved until release');
      if (outcome === 'Escape') await page.keyboard.press('Escape');
      await page.mouse.up();
      if (outcome !== 'Escape') await page.waitForFunction(() => window.dragTest.calls.length === 1);
      if (outcome === 'fail') await page.waitForFunction(() => window.dragTest.errors.length > 0);
      const finalOrder = outcome === 'save' ? expected : original;
      await page.waitForFunction(expected => JSON.stringify([...document.querySelector('.wishes-page > .wish-grid').children].map(e => e.dataset.groupId || e.dataset.groupWishId)) === JSON.stringify(expected), finalOrder);
      assert.deepEqual(await calls(page), outcome === 'Escape' ? [] : [{ path:'/wishes/reorder', payload:{wishIds:expected.map(id => id === 'g0' ? 'w0' : id)} }], `${sourceKind}/${outcome}: a grid-gap drop must preserve the proposed order, cancellation and failed-save rollback`);
      assert.equal(await page.locator('[data-group-id="g0"]').count(), 1, 'Moving through a gap must preserve the group');
    }
    // Exercise both features successively without resetting presentation state.
    await load(page, '?pair&products');
    for (const expectedIds of [['w1','w0'], ['w0','w1']]) {
      await start(page, 'wishes', 'w1');
      const source = await page.locator('[data-group-wish-id="w1"] .wish-card__image').boundingBox();
      const target = await page.locator('[data-group-id="g0"] .wish-group-tile__preview').boundingBox();
      const targetX = source.x < target.x ? target.x+3 : target.x+target.width-3;
      await page.mouse.move(targetX,target.y+target.height/2,{steps:24});
      const expectedTiles = expectedIds[0] === 'w1' ? ['w1','g0'] : ['g0','w1'];
      await page.waitForFunction(expected=>JSON.stringify([...document.querySelector('.wishes-page > .wish-grid').children].map(e=>e.dataset.groupId||e.dataset.groupWishId))===JSON.stringify(expected),expectedTiles);
      // This round trip releases on the moved card. The preceding two-tile
      // cases separately cover a stationary release at the group's edge.
      const moved = page.locator('.wishes-page > .wish-grid [data-group-wish-id="w1"]');
      const releasePoint = await moved.evaluate(async element => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
        const rect = element.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      await page.mouse.move(releasePoint.x, releasePoint.y);
      assert(await moved.evaluate((element, { x, y }) => element.contains(document.elementFromPoint(x, y)), releasePoint), 'Reorder release must hit the moved card');
      await page.mouse.up();
      await page.waitForFunction(n => window.dragTest.calls.length === n, expectedIds[0] === 'w1' ? 1 : 2);
      assert.deepEqual((await calls(page)).at(-1), {path:'/wishes/reorder',payload:{wishIds:expectedIds}});
      await page.waitForTimeout(380);
    }
    const roundTripSource = await page.locator('[data-group-wish-id="w1"] .wish-card__image').boundingBox();
    const roundTripTarget = page.locator('[data-group-id="g0"]');
    const roundTripCenter = await roundTripTarget.locator('.wish-group-tile__preview').boundingBox();
    await page.mouse.move(roundTripSource.x+roundTripSource.width/2,roundTripSource.y+roundTripSource.height/2); await page.mouse.down();
    await page.mouse.move(roundTripCenter.x+roundTripCenter.width/2,roundTripCenter.y+roundTripCenter.height/2,{steps:24});
    await roundTripTarget.locator('xpath=self::*[contains(@class,"is-drop-target")]').waitFor(); await page.mouse.up();
    await page.waitForFunction(() => window.dragTest.calls.length === 3);
    assert.deepEqual((await calls(page)).at(-1), {path:'/lists/general/groups/g0/wishes',payload:{wishId:'w1'}});
    await page.waitForFunction(() => !document.querySelector('.wishes-page > .wish-grid [data-group-wish-id="w1"]'));
    assert.match(await roundTripTarget.getByRole('button',{name:/^Открыть группу/}).getAttribute('aria-label'), /2 желания/);
    console.log(`PASS ${width}: grid-gap wish/group drop, Escape, failed save and reorder/reorder/group in one session`);
    // The owner's grid can contain just one loose wish among group tiles.
    // It must still move in both directions without changing group membership.
    for (const direction of ['before', 'after']) for (const outcome of ['save', 'Escape', 'outside', 'capture', 'fail']) {
      console.log(`RUN ${width}: mixed ${direction}/${outcome}`);
      await load(page, `?mixed&products${outcome === 'fail' ? '&fail' : ''}`);
      const original = await order(page, 'wishes');
      const expected = direction === 'before' ? ['g0', 'w4', 'g1', 'g2', 'g3', 'g4'] : ['g0', 'g1', 'g2', 'w4', 'g3', 'g4'];
      await start(page, 'wishes', 'w4');
      const target = page.locator(`[data-group-id="${direction === 'before' ? 'g1' : 'g2'}"]`);
      await target.scrollIntoViewIfNeeded();
      const box = await target.locator('.wish-group-tile__preview').boundingBox();
      await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
      await page.waitForFunction(expected => {
        const ids = [...document.querySelector('.wishes-page > .wish-grid').children].map(node => node.dataset.groupWishId || node.dataset.groupId);
        return JSON.stringify(ids) === JSON.stringify(expected);
      }, expected, { timeout: 3000 });
      assert.equal(await page.locator('.wish-group-tile.is-drop-target').count(), 0, 'A group edge must offer reordering');
      assert.deepEqual(await calls(page), [], 'Live sorting must not save before release');
      if (outcome === 'Escape') await page.keyboard.press('Escape');
      else if (outcome === 'outside') await page.mouse.move(1, 1);
      else if (outcome === 'capture') await page.evaluate(() => {
        const grid = document.querySelector('.wish-grid');
        for (let id = 1; id < 10; id++) if (grid.hasPointerCapture(id)) grid.releasePointerCapture(id);
      });
      else {
        await page.waitForTimeout(380);
        const moved = await page.locator('[data-group-wish-id="w4"]').boundingBox();
        await page.mouse.move(moved.x + moved.width / 2, moved.y + 20);
      }
      await page.mouse.up();
      const saved = outcome === 'save' || outcome === 'fail';
      if (saved) await page.waitForFunction(() => window.dragTest.calls.length === 1);
      if (outcome === 'fail') await page.waitForFunction(() => window.dragTest.errors.length > 0);
      const finalOrder = outcome === 'save' ? expected : original;
      await page.waitForFunction(expected => {
        const ids = [...document.querySelector('.wishes-page > .wish-grid').children].map(node => node.dataset.groupWishId || node.dataset.groupId);
        return JSON.stringify(ids) === JSON.stringify(expected);
      }, finalOrder, { timeout: 3000 });
      assert.deepEqual(await order(page, 'wishes'), finalOrder, `${direction}/${outcome}: mixed-grid drop or cancellation must keep the exact tile order`);
      const expectedIds = direction === 'before' ? ['w0', 'w4', 'w1', 'w2', 'w3', 'w5', 'w6', 'w7', 'w8', 'w9', 'w10', 'w11'] : ['w0', 'w1', 'w2', 'w3', 'w5', 'w9', 'w4', 'w6', 'w7', 'w8', 'w10', 'w11'];
      assert.deepEqual(await calls(page), saved ? [{ path: '/wishes/reorder', payload: { wishIds: expectedIds } }] : [], 'Reordering around groups must never add the wish to a group');
      assert.equal(await page.locator('[data-group-id]').count(), 5, 'Every group must remain intact');
    }
    console.log(`PASS ${width}: lone wish reorders around group tiles, Escape/outside/capture and failed-save rollback`);
    await load(page, '?mixed&products');
    await start(page, 'wishes', 'w4');
    const movingEdgeTarget = page.locator('[data-group-id="g2"]');
    await movingEdgeTarget.scrollIntoViewIfNeeded();
    const movingEdge = await movingEdgeTarget.locator('.wish-group-tile__preview').boundingBox();
    for (let step = 0; step < 7; step++) {
      await page.mouse.move(movingEdge.x + movingEdge.width - 3, movingEdge.y + movingEdge.height / 2 + step % 2);
      await page.waitForTimeout(35);
    }
    assert.deepEqual(await order(page, 'wishes'), ['g0', 'g1', 'g2', 'w4', 'g3', 'g4'], 'Small ongoing pointer movements at an edge must not postpone sorting forever');
    await page.screenshot({ path: `/tmp/rollapp-drag-drop/${width}-mixed-edge-reorder.png` });
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.deepEqual(await calls(page), [], 'Cancelling a moving edge intent must not save');
    await load(page, '?mixed&products');
    await start(page, 'wishes', 'w4');
    const quickTarget = page.locator('[data-group-id="g2"]');
    await quickTarget.scrollIntoViewIfNeeded();
    const quickEdge = await quickTarget.locator('.wish-group-tile__preview').boundingBox();
    await page.mouse.move(quickEdge.x + quickEdge.width - 3, quickEdge.y + quickEdge.height / 2);
    await page.mouse.up();
    await page.waitForFunction(() => window.dragTest.calls.length === 1);
    assert.deepEqual(await calls(page), [{ path: '/wishes/reorder', payload: { wishIds: ['w0', 'w1', 'w2', 'w3', 'w5', 'w9', 'w4', 'w6', 'w7', 'w8', 'w10', 'w11'] } }], 'A quick edge drop must reorder without waiting for the hover timer');
    await load(page, '?mixed&products');
    await start(page, 'wishes', 'w4');
    const mixedGroup = page.locator('[data-group-id="g2"]');
    await mixedGroup.scrollIntoViewIfNeeded();
    const mixedCenter = await mixedGroup.locator('.wish-group-tile__preview').boundingBox();
    await page.mouse.move(mixedCenter.x + mixedCenter.width / 2, mixedCenter.y + mixedCenter.height / 2, { steps: 24 });
    await page.locator('[data-group-id="g2"].is-drop-target').waitFor();
    await page.mouse.up();
    await page.waitForFunction(() => !document.querySelector('.wishes-page > .wish-grid [data-group-wish-id="w4"]'));
    assert.deepEqual(await calls(page), [{ path: '/lists/general/groups/g2/wishes', payload: { wishId: 'w4' } }], 'The same mixed grid must still allow confirmed grouping');
    assert.match(await mixedGroup.getByRole('button', { name: /^Открыть группу/ }).getAttribute('aria-label'), /3 желания/);
    console.log(`PASS ${width}: moving edge intent and confirmed mixed-grid grouping`);
    for (const mode of ['wishes', 'collection']) {
      await load(page, `?mode=${mode}`);
      const original = await order(page, mode);
      await start(page, mode);
      await page.screenshot({ path: `/tmp/rollapp-drag-drop/${width}-${mode}-mouse-preview.png` });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      assert.equal(await page.locator('.wish-card--drag-preview,.education-card--drag-preview').count(), 0, `${width} ${mode}: Escape removes preview`);
      assert.deepEqual(await order(page, mode), original);
      assert.deepEqual(await calls(page), [], 'Escape must not save');
      console.log(`PASS ${width} ${mode}: Escape`);
      // Reorder at an edge, then cancel after the DOM has actually moved.
      for (const cancellation of ['Escape', 'outside', 'capture', ...(mode === 'collection' ? ['disabled'] : [])]) {
        await load(page, `?mode=${mode}`);
        await start(page, mode);
        const targetNode = page.locator(mode === 'collection' ? '[data-sortable-card-id="w1"]' : '.wishes-page > .wish-grid [data-group-wish-id="w1"]');
        await targetNode.scrollIntoViewIfNeeded();
        const box = await targetNode.boundingBox();
        await page.mouse.move(box.x + box.width - 3, box.y + 4);
        await page.waitForFunction(({ mode, original }) => {
          const selector = mode === 'collection' ? '[data-sortable-card-id]' : '.wishes-page > .wish-grid > *';
          const ids = [...document.querySelectorAll(selector)].map(node => node.dataset.sortableCardId || node.dataset.groupWishId || node.dataset.groupId);
          return JSON.stringify(ids) !== JSON.stringify(original);
        }, { mode, original });
        assert.notDeepEqual(await order(page, mode), original, `${width} ${mode}: live edge reorder`);
        if (cancellation === 'Escape') await page.keyboard.press('Escape');
        if (cancellation === 'outside') await page.mouse.move(1, 1);
        if (cancellation === 'capture') await page.evaluate(() => {
          const grid = document.querySelector('.wish-grid');
          // Real pointer capture, not a synthetic cancellation event.
          for (let id = 1; id < 10; id++) if (grid.hasPointerCapture(id)) grid.releasePointerCapture(id);
        });
        if (cancellation === 'disabled') { await page.evaluate(() => window.dragTest.disable()); await page.locator('[data-card-drag-handle]:disabled').first().waitFor({ state: 'attached' }); }
        await page.mouse.up();
        await page.waitForTimeout(30);
        assert.deepEqual(await calls(page), [], `${mode}: ${cancellation} must not save`);
        assert.deepEqual(await order(page, mode), original, `${mode}: ${cancellation} restores exact order`);
        assert.equal(await page.locator('.wish-card--drag-preview,.education-card--drag-preview').count(), 0);
      }
      for (const fail of [false, true]) {
        await load(page, `?mode=${mode}${fail ? '&fail' : ''}`);
        await start(page, mode);
        const targetNode = page.locator(mode === 'collection' ? '[data-sortable-card-id="w1"]' : '.wishes-page > .wish-grid [data-group-wish-id="w1"]');
        await targetNode.scrollIntoViewIfNeeded();
        const box = await targetNode.boundingBox();
        await page.mouse.move(box.x + box.width - 3, box.y + 4);
        await page.waitForTimeout(380);
        const moved = await page.locator(mode === 'collection' ? '[data-sortable-card-id="w0"]' : '.wishes-page > .wish-grid [data-group-wish-id="w0"]').boundingBox();
        await page.mouse.move(moved.x + moved.width / 2, moved.y + 20);
        await page.mouse.up();
        await page.waitForTimeout(100);
        assert.equal((await calls(page)).length, 1, `${mode}: save once`);
        if (fail) assert.deepEqual(await order(page, mode), original, `${mode}: failed save restores order`);
        else assert.notDeepEqual(await order(page, mode), original);
      }
      console.log(`PASS ${width} ${mode}: dirty Escape/outside/capture${mode === 'collection' ? '/access' : ''} cancellation, reorder, failed save`);
    }
    await load(page, '?mode=collection&hold');
    await start(page, 'collection');
    const pendingTarget = await page.locator('[data-sortable-card-id="w1"]').boundingBox();
    await page.mouse.move(pendingTarget.x + pendingTarget.width - 3, pendingTarget.y + 4);
    await page.waitForTimeout(380);
    const pendingSource = await page.locator('[data-sortable-card-id="w0"]').boundingBox();
    await page.mouse.move(pendingSource.x + pendingSource.width / 2, pendingSource.y + 20);
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('[data-order-busy]')?.textContent === 'true');
    await page.evaluate(() => window.dragTest.switchScope());
    await page.waitForFunction(() => document.querySelector('[data-sortable-card-id]')?.dataset.sortableCardId === 'w6');
    await page.evaluate(() => window.dragTest.rejectPendingOrder());
    await page.waitForFunction(() => document.querySelector('[data-order-busy]')?.textContent === 'false');
    assert.deepEqual(await order(page, 'collection'), ['w6','w7','w8','w9','w10','w11'], 'Late save failure must not restore old list data into a new scope');
    console.log(`PASS ${width}: pending save failure preserves newly selected collection`);
    await load(page);
    await start(page);
    const target = await page.locator('.wishes-page > .wish-grid [data-group-wish-id="w1"] .wish-card__image').boundingBox();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
    await page.mouse.up();
    assert(!(await calls(page)).some(call => call.path.includes('/groups')), `${width}: unconfirmed hover must not create a group`);
    console.log(`PASS ${width}: no unconfirmed grouping`);
    await load(page);
    await start(page);
    const groupTarget = page.locator('.wishes-page > .wish-grid [data-group-wish-id="w1"]');
    await groupTarget.scrollIntoViewIfNeeded();
    const groupBox = await groupTarget.locator('.wish-card__image').boundingBox();
    await page.mouse.move(groupBox.x + groupBox.width / 2, groupBox.y + groupBox.height / 2);
    await groupTarget.locator('xpath=self::*[contains(@class,"is-group-target")]').waitFor();
    await page.mouse.up();
    assert.equal((await calls(page)).filter(call => call.path.includes('/groups')).length, 1, 'Confirmed grouping saves once');
    // A real gesture crosses the target's edge before reaching its center.
    // Teleporting the pointer directly to the center misses live-sort races.
    for (const space of ['media', 'products']) for (const destination of ['wish', 'group']) {
      await load(page, `?${new URLSearchParams({ ...(destination === 'group' ? { groups: '' } : {}), ...(space === 'products' ? { products: '' } : {}) })}`);
      const source = page.locator('.wishes-page > .wish-grid [data-group-wish-id="w0"]');
      await source.scrollIntoViewIfNeeded();
      const sourceBox = await source.locator('.wish-card__image').boundingBox();
      const target = page.locator(destination === 'group'
        ? '.wishes-page > .wish-grid [data-group-id="g0"]'
        : '.wishes-page > .wish-grid [data-group-wish-id="w1"]');
      const targetBox = await target.locator(destination === 'group' ? '.wish-group-tile__preview' : '.wish-card__image').boundingBox();
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
      await page.mouse.down();
      if ([320, 1440].includes(width) && space === 'products') {
        // Deliberately spend longer than the edge grace period on the way in.
        // Inward progress must reach grouping without an intermediate reorder.
        for (let step = 1; step <= 24; step += 1) {
          await page.mouse.move(sourceBox.x + sourceBox.width / 2 + (targetBox.x + targetBox.width / 2 - sourceBox.x - sourceBox.width / 2) * step / 24,
            sourceBox.y + sourceBox.height / 2 + (targetBox.y + targetBox.height / 2 - sourceBox.y - sourceBox.height / 2) * step / 24);
          await page.waitForTimeout(35);
        }
      } else await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 24 });
      await target.locator(`xpath=self::*[contains(@class,"${destination === 'group' ? 'is-drop-target' : 'is-group-target'}")]`).waitFor({ timeout: 3000 });
      await page.screenshot({ path: `/tmp/rollapp-drag-drop/${width}-${space}-${destination}-grouping.png` });
      assert.deepEqual(await calls(page), [], 'Highlight alone must not save or reorder');
      await page.mouse.up();
      assert.deepEqual((await calls(page)).map(call => ({ path: call.path, payload: call.payload })), [destination === 'group'
        ? { path: '/lists/general/groups/g0/wishes', payload: { wishId: 'w0' } }
        : { path: '/lists/general/groups', payload: { wishIds: ['w0', 'w1'], space } }], 'Continuous mouse grouping saves the intended destination once without reordering');
    }
    console.log(`PASS ${width}: continuous mouse grouping into a wish and existing group`);
    for (const cancel of [true, false]) {
      await load(page, '?groups');
      const before = await order(page, 'wishes');
      const group = page.locator('.wishes-page > .wish-grid [data-group-id="g0"]');
      await group.scrollIntoViewIfNeeded();
      const groupBox = await group.boundingBox();
      await page.mouse.move(groupBox.x + groupBox.width / 2, groupBox.y + 20);
      await page.mouse.down(); await page.waitForTimeout(280);
      await page.locator('.wish-card--drag-preview').waitFor();
      const target = page.locator('.wishes-page > .wish-grid [data-group-wish-id="w0"]');
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + 20);
      await page.waitForTimeout(380);
      assert.notDeepEqual(await order(page, 'wishes'), before, 'Group moves as one block');
      if (cancel) await page.mouse.move(1, 1);
      else { const moved = await group.boundingBox(); await page.mouse.move(moved.x + moved.width / 2, moved.y + 20); }
      await page.mouse.up(); await page.waitForTimeout(50);
      assert.equal((await calls(page)).length, cancel ? 0 : 1, 'Group outside drop cancels; inside saves once');
      if (cancel) assert.deepEqual(await order(page, 'wishes'), before);
    }
    console.log(`PASS ${width}: group reorder/outside cancellation`);
    await load(page, '?mode=calendar');
    await page.locator('.schedule-event').scrollIntoViewIfNeeded();
    // A foreign drag with a valid task id must not reschedule existing data.
    await page.locator('.schedule-time-column').evaluate(column => {
      const dataTransfer = new DataTransfer(); dataTransfer.setData('application/x-rollapp-calendar', 't0');
      column.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientY: column.getBoundingClientRect().top + 1100 }));
    });
    assert.deepEqual(await calls(page), [], 'Foreign calendar drag rejected');
    const resize = page.getByRole('button', { name: 'Изменить длительность: Событие' });
    await resize.scrollIntoViewIfNeeded();
    const resizeBox = await resize.boundingBox();
    await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2);
    await page.mouse.down(); await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + 45);
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.deepEqual(await calls(page), [], 'Calendar resize Escape must not save');
    console.log(`PASS ${width}: confirmed grouping, calendar foreign drop/resize Escape`);
    // The public owner collection uses native mouse DnD and a captured touch handle.
    await load(page, '?mode=public');
    const first = page.locator('[data-group-wish-id="w0"] .wish-card__open');
    const second = page.locator('[data-group-wish-id="w1"] .wish-card__open');
    await first.dragTo(second);
    await page.waitForTimeout(50);
    assert.equal((await calls(page)).length, 1, 'Public native reorder saves once');
    await load(page, '?mode=calendar');
    await page.locator('.schedule-event').scrollIntoViewIfNeeded();
    const eventBox = await page.locator('.schedule-event').boundingBox();
    await page.mouse.move(eventBox.x + eventBox.width / 2, eventBox.y + 10);
    await page.mouse.down();
    await page.mouse.move(eventBox.x + eventBox.width / 2, eventBox.y + 150, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(50);
    assert.equal((await calls(page)).length, 1, 'Native calendar drag saves once');
    console.log(`PASS ${width}: public native reorder, calendar native move`);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: `/tmp/rollapp-drag-drop/${width}.png`, fullPage: true });
    await touch.setViewportSize({ width, height: 900 });
    await load(touch, '?groups');
    for (const selector of ['[data-group-wish-id="w1"]', '[data-group-id="g0"]']) {
      const controls = await touch.locator(selector).first().evaluate(card => {
        const bounds = card.getBoundingClientRect();
        return ['.wish-card__drag-handle', '.wish-card__menu-trigger'].map((selector, index) => {
          const element = card.querySelector(selector);
          const rect = element.getBoundingClientRect();
          const icon = element.querySelector('svg').getBoundingClientRect();
          const style = getComputedStyle(element);
          return [rect.width, rect.height, icon.width, icon.height, rect.top - bounds.top,
            index ? bounds.right - rect.right : rect.left - bounds.left,
            style.borderRadius === '50%' || style.borderRadius === '24px', style.backgroundColor];
        });
      });
      const inset = width <= 820 ? 6 : 10;
      assert.deepEqual(controls[0].slice(0, 7), [48, 48, 20, 20, inset, inset, true]);
      assert.deepEqual(controls[1], controls[0], `${width}: ${selector} menu and drag handle must match`);
    }
    for(const id of ['w1','w4']) for(const cancel of [false,true]) {
      await load(touch,'?groups');const before=await order(touch,'wishes');
      const handle=touch.locator(`[data-group-wish-id="${id}"] [data-wish-drag-handle]`);
      await handle.scrollIntoViewIfNeeded();
      const target=touch.locator('[data-group-id="g0"]');await target.scrollIntoViewIfNeeded();
      // Keep both targets in the viewport before beginning the native captured gesture.
      await handle.scrollIntoViewIfNeeded();const startBox=await handle.boundingBox();const box=await target.boundingBox();
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:startBox.x+20,y:startBox.y+20}]});
      await touch.locator('.wish-card--drag-preview').waitFor();
      await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+3,y:box.y+8}]});
      await touch.waitForTimeout(380);
      const expected=before.filter(key=>key!==id),index=expected.indexOf('g0');expected.splice(index+(before.indexOf(id)<before.indexOf('g0')?1:0),0,id);
      assert.deepEqual(await order(touch,'wishes'),expected,'Native touch reorders item/group as complete blocks');
      if(!cancel){const moved=await touch.locator(`[data-group-wish-id="${id}"]`).boundingBox();await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:moved.x+moved.width/2,y:moved.y+20}]});}
      await client.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]});
      await touch.waitForTimeout(60);const writes=await calls(touch);
      assert.equal(writes.length,cancel?0:1);assert(!writes.some(call=>call.path.includes('/groups')));
      assert.deepEqual(await order(touch,'wishes'),cancel?before:expected);
    }


    for (const direction of ['before', 'after']) for (const cancel of [true, false]) {
      await load(touch, '?mixed&products');
      const handle = touch.locator('[data-group-wish-id="w4"] [data-wish-drag-handle]');
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox();
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y: box.y + 20 }] });
      await touch.locator('.wish-card--drag-preview').waitFor();
      const target = touch.locator(`[data-group-id="${direction === 'before' ? 'g1' : 'g2'}"]`);
      await target.scrollIntoViewIfNeeded();
      const targetBox = await target.locator('.wish-group-tile__preview').boundingBox();
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: targetBox.x + targetBox.width - 3, y: targetBox.y + targetBox.height / 2 }] });
      const expected = direction === 'before' ? ['g0', 'w4', 'g1', 'g2', 'g3', 'g4'] : ['g0', 'g1', 'g2', 'w4', 'g3', 'g4'];
      await touch.waitForFunction(expected => {
        const ids = [...document.querySelector('.wishes-page > .wish-grid').children].map(node => node.dataset.groupWishId || node.dataset.groupId);
        return JSON.stringify(ids) === JSON.stringify(expected);
      }, expected);
      if (cancel) await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      else {
        await touch.waitForTimeout(380);
        const moved = await touch.locator('[data-group-wish-id="w4"]').boundingBox();
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: moved.x + moved.width / 2, y: moved.y + 20 }] });
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
      assert.deepEqual(await order(touch, 'wishes'), cancel ? ['g0', 'g1', 'w4', 'g2', 'g3', 'g4'] : expected);
      assert.deepEqual((await calls(touch)).map(call => call.path), cancel ? [] : ['/wishes/reorder'], 'Touch sorting around groups must not group the card');
    }
    console.log(`PASS ${width}: native touch reordering around groups and cancellation`);
    for (const mode of ['wishes', 'collection', 'public']) {
      await load(touch, `?mode=${mode}`);
      const handle = touch.locator(mode === 'collection' ? '[data-sortable-card-id="w0"] [data-card-drag-handle]' : '[data-group-wish-id="w0"] [data-wish-drag-handle]');
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox();
      const target = await touch.locator(mode === 'collection' ? '[data-sortable-card-id="w1"]' : '[data-group-wish-id="w1"]').boundingBox();
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 20, y: box.y + 20 }] });
      await touch.locator('.wish-card--drag-preview,.education-card--drag-preview').waitFor();
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: target.x + target.width - 4, y: target.y + 20 }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      assert.deepEqual(await calls(touch), [], `${mode}: native touch cancellation must not save`);
      assert.equal(await touch.locator('.wish-card--drag-preview,.education-card--drag-preview').count(), 0);
      await load(touch, `?mode=${mode}`);
      await handle.scrollIntoViewIfNeeded();
      const beginBox = await handle.boundingBox();
      const targetNode = touch.locator(mode === 'collection' ? '[data-sortable-card-id="w1"]' : '[data-group-wish-id="w1"]');
      const endBox = await targetNode.boundingBox();
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: beginBox.x + 20, y: beginBox.y + 20 }] });
      await touch.locator('.wish-card--drag-preview,.education-card--drag-preview').waitFor();
      await touch.screenshot({ path: `/tmp/rollapp-drag-drop/${width}-${mode}-touch-preview.png` });
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: endBox.x + endBox.width - 4, y: endBox.y + 20 }] });
      await touch.waitForTimeout(380);
      if (mode !== 'public') {
        const moved = await touch.locator(mode === 'collection' ? '[data-sortable-card-id="w0"]' : '[data-group-wish-id="w0"]').boundingBox();
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: moved.x + moved.width / 2, y: moved.y + 20 }] });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await touch.waitForTimeout(50);
      assert.equal((await calls(touch)).length, 1, `${mode}: native touch drop saves once`);
    }
    console.log(`PASS ${width}: native touch handles/cancellation in Wishlist, collections and public lists`);
    assert.deepEqual(errors, []);
  }
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) {
    console.error('BROWSER NETWORK/CONSOLE', JSON.stringify(smokeBrowserDiagnostics(page)));
    console.error('FAIL STATE', page.url(), await page.locator('body').innerText({ timeout: 3000 }).catch(() => 'unavailable'));
    await page.screenshot({ path: '/tmp/rollapp-drag-drop/failure.png', timeout: 5000 }).catch(() => {});
  }
  throw error;
} finally { await browser.close(); await server.close(); }
