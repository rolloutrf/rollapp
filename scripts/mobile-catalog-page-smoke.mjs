import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { browserLaunchOptions } from './browser-runtime.mjs';
const server=await createServer({cacheDir:"node_modules/.vite-mobile-page-smoke",server:{host:'127.0.0.1',port: smokePort(),strictPort: true,hmr:false,watch:null},plugins:[{
  name:'mobile-page-fixture',enforce:'pre',
  transform(source,id){if(id.includes('/src/App.jsx?mobile-page-test-export'))return `${source}\nexport { AppShell } from \"./modules/shell/app-shell.jsx\";\nexport { CatalogBusinessDirectoryScope } from \"./modules/catalog-marketplace/catalog-scope.jsx\";\nexport { CatalogWishDetailsContent, WishCatalogPage } from \"./modules/catalog-marketplace/wish-catalog.jsx\";\nexport { CollectionNavigationProvider } from \"./modules/categories/collection-navigation.jsx\";\nexport { GlobalAppChrome } from \"./modules/shell/app-chrome.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";`;},
  configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(!req.url.startsWith('/__mobile-page-smoke')&&!req.url.startsWith('/app/wishes/catalog'))return next();res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/mobile-catalog-page.jsx"></script></body></html>'));});}
}]});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser=await chromium.launch(browserLaunchOptions());

const feedUrl = `${origin}/__mobile-page-smoke/feed`;
const directoryUrl = `${origin}/app/wishes/catalog?source=brands`;
const scrollNearFeedEnd = (page) => page.locator('.catalog-wish-grid').evaluate((grid) => {
  const top = scrollY + grid.getBoundingClientRect().bottom - innerHeight - 200;
  scrollTo({ top, behavior: 'instant' });
  return scrollY;
});
const requestOffsets = (page) => page.evaluate(() => catalogFeedTest.requests.map(({ offset }) => offset));
const waitForCard = (page, number) => page.getByRole('heading', { name: `Карточка каталога ${number}`, exact: true }).waitFor();
const cardCount = (page) => page.locator('.catalog-wish-card').count();

async function checkCatalogFeed(page, width) {
  await page.goto(feedUrl);
  await waitForCard(page, 48);
  const first = await page.locator('.catalog-wish-card').first().elementHandle();
  assert.deepEqual(await requestOffsets(page), [0]);
  assert.equal(await page.getByRole('button', { name: 'Показать ещё' }).count(), 0);

  await page.evaluate(() => { catalogFeedTest.holdNext = true; });
  const top = await scrollNearFeedEnd(page);
  await page.getByText('Загружаем карточки каталога').waitFor();
  assert(await page.locator('.catalog-wish-grid').evaluate((grid) => grid.getBoundingClientRect().bottom > innerHeight));
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await scrollNearFeedEnd(page);
  assert.deepEqual(await requestOffsets(page), [0, 48]);
  await page.evaluate(() => catalogFeedTest.release());
  await waitForCard(page, 96);
  assert.equal(await cardCount(page), 96);
  assert(await first.evaluate((node) => node.isConnected), 'Earlier cards must stay mounted');
  assert.equal(await page.evaluate(() => scrollY), top, 'Appending must preserve scroll position');

  await page.evaluate(() => { catalogFeedTest.failNext = true; });
  await scrollNearFeedEnd(page);
  await page.getByText('Временная ошибка каталога').waitFor();
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await scrollNearFeedEnd(page);
  assert.equal(await cardCount(page), 96);
  assert.deepEqual(await requestOffsets(page), [0, 48, 96]);
  await page.getByRole('button', { name: 'Повторить' }).click();
  await waitForCard(page, 103);
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  assert.equal(await cardCount(page), 103);
  assert.equal(await page.locator('.wish-catalog-page__more').count(), 0);
  assert.equal(await page.getByRole('alert').count(), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(await requestOffsets(page), [0, 48, 96, 96]);
  if (width === 390 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-catalog-feed-${width}.png` });
}

async function checkBusinessDirectory(page, width) {
  await page.goto(`${directoryUrl}&tab=products`);
  const list = page.getByRole('list', { name: 'Бизнес-аккаунты' });
  await page.getByRole('list', { name: 'Места рядом' }).getByText('Соседний магазин').waitFor();
  await list.getByRole('button', { name: 'Открыть доступ · Аккаунт продавца', exact: true }).waitFor();
  const seller = list.getByRole('link', { name: /Аккаунт продавца/ });
  await seller.waitFor();
  assert.equal(await seller.getAttribute('href'), '/seller-fixture/products');
  if (width < 768) {
    const opener = page.getByRole('button', { name: 'Открыть карточку места Соседний магазин' });
    await opener.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const initialY = await page.evaluate(() => scrollY);
    await opener.click();
    const detail = page.locator('.place-listing-details[data-mobile-page]');
    await detail.getByRole('heading', { name: 'Соседний магазин' }).waitFor();
    assert.equal(await page.locator('.global-app-chrome:visible,.mobile-app-navigation:visible,.planning-fab-controls:visible,[data-slot=drawer-popup]').count(), 0);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.goBack();
    await opener.waitFor();
    await page.waitForFunction(node => node === document.activeElement, await opener.elementHandle());
    assert.equal(await page.evaluate(() => scrollY), initialY);
  }
  const directoryRequests = await page.evaluate(() => businessDirectoryTest.requests.slice().sort());
  assert.deepEqual(directoryRequests, ['/wishlist-business/products/accounts', '/wishlist-business/products/places']);
  assert.deepEqual(await page.evaluate(() => catalogFeedTest.requests), []);
  assert.equal(await cardCount(page), 0);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const selector = page.getByRole('combobox', { name: 'Разделы каталога бизнес-аккаунтов', exact: true });
  const checkSelector = async (text, glyph) => {
    await selector.getByText(text, { exact: true }).waitFor();
    const control = await selector.evaluate(node => {
      const button = node.getBoundingClientRect();
      const icon = node.querySelector('[data-slot="select-value"] svg');
      const label = node.querySelector('.space-select__label');
      const chevron = node.querySelector(':scope > svg').getBoundingClientRect();
      const iconBox = icon.getBoundingClientRect();
      const labelBox = label.getBoundingClientRect();
      const cell = node.closest('.mobile-app-navigation__section');
      return {
        box: [button.width, button.height], icon: [iconBox.width, iconBox.height],
        glyph: icon.getAttribute('class'), chevron: [chevron.width, chevron.height],
        radius: getComputedStyle(node).borderRadius,
        fits: button.left >= 0 && button.right <= innerWidth && iconBox.right < labelBox.left &&
          label.scrollWidth <= label.clientWidth && labelBox.right < chevron.left && chevron.right < button.right,
        cell: cell?.getBoundingClientRect().width,
      };
    });
    assert.equal(control.box[1], 48);
    assert.equal(control.radius, '24px');
    assert.deepEqual(control.icon, [20, 20]);
    assert.deepEqual(control.chevron, [20, 20]);
    assert(control.glyph.includes(glyph), control.glyph);
    assert(control.fits, JSON.stringify(control));
    if (width < 768) {
      assert.equal(control.box[0], control.cell);
      const left = await page.locator('.mobile-app-navigation .sphere-switcher__trigger').boundingBox();
      const center = await selector.boundingBox();
      const right = await page.locator('.planning-fab--launcher').boundingBox();
      assert.deepEqual([left.y, right.y], [center.y, center.y]);
      assert.deepEqual([center.x - left.x - left.width, right.x - center.x - center.width], [8, 8]);
    }
  };
  await checkSelector('Товары', 'lucide-shopping-bag');
  if (width === 390 || width === 1440) {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `/tmp/rollapp-directory-selector-${width}-${page.viewportSize().height}.png` });
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await checkSelector('Товары', 'lucide-shopping-bag');
    await page.evaluate(() => document.documentElement.classList.add('dark'));
  }
  await seller.click();
  await page.getByRole('heading', { name: 'Профиль продавца' }).waitFor();
  await page.goBack();

  await selector.press('Enter');
  const events = page.getByRole('option', { name: 'События', exact: true });
  await events.waitFor();
  const menu = page.locator('.global-service-select__content');
  await menu.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
  const popup = await menu.boundingBox();
  const trigger = await selector.boundingBox();
  assert(popup.x >= 0 && popup.x + popup.width <= width + 1, 'Catalog section menu must stay within the viewport');
  assert(width < 768 ? popup.y + popup.height <= trigger.y + 1 : popup.y >= trigger.y + trigger.height - 1,
    `Section menu opens on the wrong side at ${width}px: ${JSON.stringify({ popup, trigger })}`);
  assert.equal(await page.getByRole('option', { name: 'Аккаунт продавца' }).count(), 0);
  assert.equal(await page.getByRole('option', { name: 'Рекомендации' }).count(), 0);
  if ((width === 390 && page.viewportSize().height > 400) || width === 1440) await page.screenshot({ path: `/tmp/rollapp-business-directory-${width}.png` });
  await events.click();
  await page.waitForURL(`${directoryUrl}&tab=events`);
  await page.getByText('В этом разделе пока нет бизнес-аккаунтов').waitFor();
  assert.equal(page.url(), `${directoryUrl}&tab=events`);
  await checkSelector('События', 'lucide-calendar-days');
  assert.deepEqual(await page.evaluate(() => catalogFeedTest.requests), []);
  await selector.click();
  await page.getByRole('option', { name: 'Еда', exact: true }).click();
  await page.waitForURL(`${directoryUrl}&tab=food`);
  await page.getByRole('alert').getByText('Не удалось загрузить бизнес-аккаунты').waitFor();
  await checkSelector('Еда', 'lucide-utensils-crossed');
  assert.deepEqual(await page.evaluate(() => catalogFeedTest.requests), []);
}

try{
 for(const width of [320,390,768,820,1024,1440,1920]){
  const page=await browser.newPage({viewport:{width,height:width===820?450:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/**',route=>{errors.push('Unexpected API request in UI fixture');return route.abort();});
  await page.goto(`${origin}/__mobile-page-smoke`);
  await page.getByRole('link',{name:'Открыть карточку'}).click();
  await page.getByRole('heading',{name:'Позиция каталога: Карточка места'}).waitFor();
  assert(page.url().endsWith('/item/fixture'));
  assert.equal(await page.locator('[data-slot="drawer-popup"], [role="dialog"], [aria-modal="true"]').count(),0);
  assert(await page.evaluate(()=>getComputedStyle(document.documentElement).overflow!=='hidden'));
  if(width<768){const back=await page.getByRole('button',{name:'Назад: Каталог'}).boundingBox();assert.equal(back.height,48);assert(back.y>700,'Detail Back remains at the top');}
  await page.evaluate(()=>scrollTo({top:1000,behavior:"instant"}));assert(await page.evaluate(()=>scrollY)>0);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width<768){
    await page.evaluate(()=>scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"}));
    const content=await page.locator('.app-drawer-body').boundingBox(),back=await page.getByRole('button',{name:'Назад: Каталог'}).boundingBox();
    assert(content.y+content.height<=back.y+1,'Detail content cannot scroll above Back');
  }
  await page.reload();await page.getByRole('heading',{name:'Позиция каталога: Карточка места'}).waitFor();
  if(width===390){await page.evaluate(()=>scrollTo({top:0,behavior:"instant"}));await page.screenshot({path:'/tmp/rollapp-native-catalog-page.png'});}
  await page.getByRole('button',{name:'Назад: Каталог'}).click();
  await page.getByRole('link',{name:'Открыть карточку'}).waitFor();
  await checkCatalogFeed(page, width);
  await checkBusinessDirectory(page, width);
  assert.deepEqual(errors,[]);
  console.log(`PASS ${width}: catalog detail, feed and business directory, including profile links and empty/error states`);
  await page.close();
 }

 const page = await browser.newPage({ viewport: { width: 390, height: 400 } });
 const unexpected = [];
 page.on('pageerror', (error) => unexpected.push(error.message));
 await page.route('**/api/**', (route) => { unexpected.push('Unexpected API request'); return route.abort(); });
 await page.goto(feedUrl);
 await waitForCard(page, 48);
 await page.evaluate(() => { catalogFeedTest.holdNext = true; });
 await scrollNearFeedEnd(page);
 await page.getByText('Загружаем карточки каталога').waitFor();
 await page.getByRole('link', { name: 'Открыть бренд' }).click();
 await page.getByRole('heading', { name: 'Карточка бренда' }).waitFor();
 await page.evaluate(() => catalogFeedTest.release());
 await page.waitForFunction(() => catalogFeedTest.requests.length === 3);
 assert.deepEqual(await page.evaluate(() => catalogFeedTest.requests), [
   { offset: 0, brand: null }, { offset: 48, brand: null }, { offset: 0, brand: 'fixture' },
 ]);
 assert.equal(await cardCount(page), 1, 'An earlier response must not append to the new filter');

 await page.goto(feedUrl);
 await waitForCard(page, 48);
 await page.evaluate(() => { catalogFeedTest.emptyNext = true; });
 await scrollNearFeedEnd(page);
 await page.waitForFunction(() => catalogFeedTest.requests.length === 2 && !document.querySelector('.wish-catalog-page__more'));
 assert.equal(await cardCount(page), 48);
 assert.deepEqual(await requestOffsets(page), [0, 48], 'An empty page must not request the same offset again');
 await checkBusinessDirectory(page, 390);
 assert.deepEqual(unexpected, []);
 await page.close();

 const fallback = await browser.newPage({ viewport: { width: 390, height: 400 } });
 await fallback.addInitScript(() => { window.IntersectionObserver = undefined; });
 await fallback.route('**/api/**', (route) => { unexpected.push('Unexpected API request'); return route.abort(); });
 await fallback.goto(feedUrl);
 await waitForCard(fallback, 48);
 await scrollNearFeedEnd(fallback);
 assert.deepEqual(await requestOffsets(fallback), [0]);
 await fallback.getByRole('button', { name: 'Показать ещё' }).click();
 await waitForCard(fallback, 96);
 assert.deepEqual(await requestOffsets(fallback), [0, 48]);
 assert.deepEqual(unexpected, []);
 await fallback.close();
 console.log('PASS 390×400: catalog filter switch, empty page, manual fallback and business directory');
}finally{await browser.close();await server.close();}
