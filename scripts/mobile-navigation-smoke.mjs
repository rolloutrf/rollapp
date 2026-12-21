import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {chromium} from 'playwright-core';
import {browserLaunchOptions} from './browser-runtime.mjs';
const server=await createServer({cacheDir:'node_modules/.vite-navigation-smoke',server:{host:'127.0.0.1',port: smokePort(),strictPort: true,hmr:false,watch:null},plugins:[{
 name:'navigation-fixture',enforce:'pre',
 transform(source,id){
  if(!id.endsWith('/src/App.jsx?navigation-smoke') && !id.endsWith('/src/modules/social/friends-page.jsx'))return;
  if(id.endsWith('/src/modules/social/friends-page.jsx')){
  // Exercise the real FriendsPage with empty presentation data and no API.
  const fixture=source.replace(/api\.get\(`\/people\?scope=[^\n]+\)/,'Promise.resolve({ people: [] })');
  assert.notEqual(fixture,source,'Friends loader was not isolated');
  return fixture;
  }
  return source+'\nexport { FriendsPage } from \"./modules/social/friends-page.jsx\";\nexport { GlobalAppChrome } from \"./modules/shell/app-chrome.jsx\";\nexport { PlanningFab } from \"./modules/planning/planning-fab.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";\nexport { CollectionNavigationContext } from \"./modules/categories/collection-navigation.jsx\";';
 },
 configureServer(vite){vite.middlewares.use(async(req,res,next)=>{if(!req.url.startsWith('/app/'))return next();res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/mobile-navigation.jsx"></script></body></html>'));});}
}]});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser=await chromium.launch(browserLaunchOptions());
async function settle(popup){await popup.evaluate(async element=>{await Promise.all(element.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})));});}
async function checkFriendsToggle(page, width) {
 const group = page.getByRole('group', { name: 'Разделы друзей' });
 const find = group.getByRole('button', { name: 'Найти друзей', exact: true });
 const followers = group.getByRole('button', { name: 'Подписчики', exact: true });
 const subscriptions = group.getByRole('button', { name: 'Подписки', exact: true });
 const map = group.getByRole('button', { name: 'Карта', exact: true });
 const pressed = group.locator('[aria-pressed="true"]');
 await find.waitFor();
 await map.waitFor();
 assert.deepEqual(await group.getByRole('button').allTextContents(), [
  'Подписки', 'Подписчики', 'Найти друзей', 'Карта',
 ]);
 assert.equal(await pressed.innerText(), 'Найти друзей');
 await page.evaluate(() => document.fonts.ready);
 const rail = await group.boundingBox();
 const search = await page.locator('.friends-search').boundingBox();
 assert(Math.abs(rail.x - search.x) < 1 && Math.abs(rail.width - search.width) < 1);
 const fits = await group.getByRole('button').evaluateAll(items => items.every(item =>
  item.getBoundingClientRect().height === 48 && item.scrollWidth <= item.clientWidth + 1));
 assert(fits, `${width}: Friends toggle labels or 48px controls do not fit`);
 if (width === 390 || width === 1440) {
  await page.mouse.move(0, 0);
  await settle(group);
  await page.screenshot({ path: `/tmp/rollapp-friends-toggle-group-${width}.png` });
 }
 await find.click();
 assert.equal(await pressed.innerText(), 'Найти друзей');
 await find.press('ArrowLeft');
 assert(await followers.evaluate(item => item === document.activeElement));
 await followers.press('Space');
 await page.waitForURL('**/app/friends/followers');
 await page.getByText('Подписчиков пока нет', { exact: true }).waitFor();
 assert.equal(await pressed.innerText(), 'Подписчики');
 await subscriptions.click();
 await page.waitForURL('**/app/friends/subscriptions');
 await page.getByText('Подписок пока нет', { exact: true }).waitFor();
 assert.equal(await pressed.innerText(), 'Подписки');
 await page.goBack();
 await page.getByText('Подписчиков пока нет', { exact: true }).waitFor();
 assert.equal(await pressed.innerText(), 'Подписчики');
 await page.goBack();
 await page.getByRole('searchbox', { name: 'Имя или @профиль' }).waitFor();
 assert.equal(await pressed.innerText(), 'Найти друзей');
 await map.click();
 await page.waitForURL('**/app/friends/map');
 await page.getByText('Нужен ключ Яндекс Карт', { exact: true }).waitFor();
 assert.equal(await pressed.innerText(), 'Карта');
 await page.goBack();
 await page.getByRole('searchbox', { name: 'Имя или @профиль' }).waitFor();
}
try{
 // JS navigation must follow CSS even if the browser reports a different
 // innerWidth. Exercise the initial render and both breakpoint transitions.
 const viewportPage=await browser.newPage({viewport:{width:393,height:844}});
 try{
  await viewportPage.addInitScript(()=>Object.defineProperty(window,'innerWidth',{configurable:true,get:()=>980}));
  await viewportPage.route('**/api/**',()=>{throw new Error('Unexpected API request');});
  await viewportPage.goto(`${origin}/app/spheres/career?tab=about`);
  await viewportPage.locator('.mobile-app-navigation').waitFor();
  for(const width of [393,820,390]){
   await viewportPage.setViewportSize({width,height:844});
   await viewportPage.waitForFunction(mobile=>Boolean(document.querySelector('.mobile-app-navigation'))===mobile,width<768);
   assert.equal(await viewportPage.locator('.global-app-chrome .sphere-switcher__trigger').count(),width<768?0:1);
   assert.equal(await viewportPage.locator('.global-app-chrome .global-service-select').count(),width<768?0:1);
  }
  console.log('PASS CSS media viewport owns initial mobile navigation and breakpoint transitions when innerWidth differs');
 }finally{await viewportPage.close();}
 for(const width of [320,390,640,767,768,820,1024,1440,1920]){
  const page=await browser.newPage({viewport:{width,height:width===820?414:844}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/api/**',route=>{
   if(new URL(route.request().url()).pathname==='/api/friend-map')return route.fulfill({json:{
    configured:false,notificationsConfigured:true,preferences:{shareLocation:false,nearbyNotifications:false},
    selfLocation:null,friends:[],favoritePlaces:[],unmappedFavoriteCount:0,locationTtlMinutes:10,
   }});
   errors.push('Unexpected API request');return route.abort();
  });
  for(const route of ['/app/spheres/career?tab=about','/app/wishes?tab=products','/app/spheres/identity?tab=ideal-state','/app/spheres/health?tab=medications','/app/wishes?guest=1']){
   await page.goto(origin+route);
   const guest = route.includes('guest=1');
   const sphere=page.getByRole('button',{name:'Открыть переключатель сфер',exact:true}),select=page.locator('.global-service-select');
   await select.waitFor();
   assert.equal(await sphere.count(),guest?0:1);assert.equal(await select.count(),1);
   const reality=page.getByRole('link',{name:'Природа реальности',exact:true});
   assert.equal(await reality.count(),guest?0:1);
   if(!guest){
    assert.equal(await reality.getAttribute('href'),'/app/reality');
    assert.equal(await reality.getAttribute('title'),'Природа реальности');
    assert.equal(await reality.locator('svg.lucide-orbit[aria-hidden="true"]').count(),1);
    assert(await reality.evaluate(node=>node===node.parentElement.querySelector('[data-control-icon]')));
   }
   for(const dark of [true,false]){
    await page.evaluate(value=>document.documentElement.classList.toggle('dark',value),dark);
    const surface=await page.locator('.global-app-chrome').evaluate(element=>{
     const css=getComputedStyle(element);
     return {background:css.backgroundColor,image:css.backgroundImage,shadow:css.boxShadow,blur:css.backdropFilter,borders:[css.borderTopWidth,css.borderRightWidth,css.borderBottomWidth,css.borderLeftWidth]};
    });
    assert.deepEqual(surface,{background:'rgba(0, 0, 0, 0)',image:'none',shadow:'none',blur:'none',borders:['0px','0px','0px','0px']},`${route}: header must have no shared surface (${width}px, dark=${dark})`);
   }
   await page.evaluate(()=>document.documentElement.classList.add('dark'));
   const s=guest?null:await sphere.boundingBox(),c=await select.boundingBox();
   if(width<768){
    const inset=width<=640?16:24;
    assert(c.y>600,`${route}: navigation stayed at top`);
    assert.equal(c.height,48);
    if(s){
     assert.equal(s.height,48);assert(Math.abs(s.y-c.y)<1);
     assert(s.x+s.width<=c.x&&c.x+c.width<=width-16,`${route}: controls overlap`);
    }else{
     assert.equal(c.x,inset,`${route}: single-sphere selector must start at the page inset`);
     assert.equal(c.width,width-2*inset);
    }
    assert.equal(await page.locator('.global-app-chrome .sphere-switcher__trigger,.global-app-chrome .global-service-select').count(),0);
    const planner=page.getByRole('button',{name:'Открыть планирование',exact:true});
    if(!route.includes('guest')){const p=await planner.boundingBox();assert(Math.abs(p.y-c.y)<1&&c.x+c.width<=p.x-7,'Planner overlaps navigation');}
    await select.click();const popup=page.locator('[data-slot="select-content"]');await popup.waitFor();
    await settle(popup);
    const p=await popup.boundingBox();assert(p.y>=0&&p.y+p.height<=c.y+1,`${route}: select does not open above dock`);
    assert(Math.abs(p.x-inset)<1&&Math.abs(p.width-(width-2*inset))<1,`${route}: section popup not full width ${JSON.stringify(p)}`);
    await page.keyboard.press('Escape');
    if(s){
     await sphere.click();const menu=page.locator('.sphere-switcher__panel');await menu.waitFor();
     await settle(menu);
     const m=await menu.boundingBox();assert(m.y>=0&&m.y+m.height<=s.y+1,`${route}: sphere popup clipped`);
     assert(Math.abs(m.x-inset)<1&&Math.abs(m.width-(width-2*inset))<1,`${route}: sphere popup not full width ${JSON.stringify(m)}`);
     await page.keyboard.press('Escape');
    }
    if(!route.includes('guest')){
     await planner.click();const planningMenu=page.locator('.planning-fab__panel');await planningMenu.waitFor();await settle(planningMenu);
     const p=await planningMenu.boundingBox();
     assert(Math.abs(p.x-inset)<1&&Math.abs(p.width-(width-2*inset))<1,`${route}: planning menu not full width ${JSON.stringify(p)}`);
     assert(p.y>=0&&p.y+p.height<=c.y+1,`${route}: planning menu clipped`);
     await page.keyboard.press('Escape');
    }
    await page.evaluate(()=>scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"}));
    const last=await page.locator('[data-last-action]').boundingBox();assert(last.y+last.height<=c.y,`${route}: last action hidden behind dock`);
    if(width===390&&route.includes('career'))await page.screenshot({path:'/tmp/rollapp-mobile-navigation.png'});
    if(route.includes('career')){
     await page.getByRole('button',{name:'Открыть форму',exact:true}).click();await page.locator('[data-mobile-form-page]:visible').waitFor();
     assert.equal(await page.locator('.mobile-app-navigation:visible,.planning-fab-controls:visible').count(),0,'Navigation remains above native form');
     await page.getByRole('button',{name:'Назад',exact:true}).click();await page.locator('.mobile-app-navigation').waitFor();
    }
   }else {
    assert(c.y<100&&(!s||s.y<100),`${route}: desktop navigation moved`);
    if (route === '/app/wishes?tab=products') {
     await page.keyboard.press('Tab');
     while (!(await select.evaluate(node => node === document.activeElement))) {
      const focused = await page.evaluate(() => document.activeElement.closest('.global-app-chrome') !== null);
      assert(focused, 'Tab skipped the section selector');
      await page.keyboard.press('Tab');
     }
     assert(await select.evaluate(node => getComputedStyle(node).boxShadow !== 'none'), 'Keyboard focus ring missing');
     await page.screenshot({ path: `/tmp/rollapp-wishlist-select-focus-${width}.png` });
     await page.keyboard.press('Space');
     const popup = page.locator('.global-service-select__content');
     await popup.waitFor(); await settle(popup);
     const sectionMenu = await popup.boundingBox();
     assert(sectionMenu.y >= c.y + c.height - 1, 'Desktop section menu must open down');
     assert(Math.abs(sectionMenu.x + sectionMenu.width / 2 - (c.x + c.width / 2)) < 1, 'Desktop section menu must remain centered');
     assert(sectionMenu.x >= 0 && sectionMenu.x + sectionMenu.width <= width, 'Desktop section menu exceeds viewport width');
     await page.keyboard.press('End');
     const property = popup.getByRole('option', { name: 'Пространство', exact: true });
     await property.and(page.locator('[data-highlighted]')).waitFor();
     await page.keyboard.press('Enter');
     await page.waitForURL('**/app/wishes?tab=property');
     await select.getByText('Пространство', { exact: true }).waitFor();
     await select.locator('[data-slot="select-value"] svg').waitFor();
     await sphere.click();
     const menu = page.locator('.sphere-switcher__panel');
     await menu.waitFor(); await settle(menu);
     const sphereMenu = await menu.boundingBox();
     assert.equal(sphereMenu.width, 320, 'Desktop sphere menu must be 320px wide');
     assert.equal(sectionMenu.width, sphereMenu.width, 'Desktop section and sphere menus must have equal widths');
     await page.keyboard.press('Escape');
    }
   }
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${route}: horizontal overflow`);
   console.log(`PASS ${width} ${route}: ${width<768?'bottom navigation, menus, scroll tail':'desktop header'}`);
  }
  const wishesRoute = '/app/wishes?tab=food';
  await page.goto(origin + wishesRoute);
  await page.locator('.global-service-select').waitFor();
  await page.locator('[data-friends-entry]').click();
  await page.waitForURL('**/app/friends/search?tab=food');
  for (const route of ['/app/friends/search?tab=food', '/app/friends', '/app/friends/subscriptions', '/app/friends/followers']) {
   if (route !== '/app/friends/search?tab=food') await page.goto(origin + route);
   if (route !== '/app/friends') await page.locator('.friends-directory').waitFor();
   const sphere = page.getByRole('button', { name: 'Открыть переключатель сфер', exact: true });
   await sphere.waitFor();
   assert.equal(await page.locator('.global-service-select,.mobile-app-navigation__section').count(), 0, `${width} ${route}: unexpected service selector`);
   assert.equal(await page.getByRole('button', { name: 'Поделиться', exact: true }).count(), 1);
   assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
   if (route === '/app/friends/search?tab=food') {
    await checkFriendsToggle(page, width);
    await page.goBack();
    await page.waitForURL(`**${wishesRoute}`);
    await page.locator('.global-service-select').waitFor();
   }
  }
  console.log(`PASS ${width} friends: full-width toggle, mouse and keyboard selection, shell actions, browser Back`);
  await page.goto(origin+wishesRoute);
  const reality=page.getByRole('link',{name:'Природа реальности',exact:true});
  await reality.focus();
  await page.keyboard.press('Tab');
  assert(await page.locator('.wish-graph-fab').evaluate(node=>node===document.activeElement));
  await page.keyboard.press('Tab');
  assert(await page.locator('.assistant-fab').evaluate(node=>node===document.activeElement));
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  assert(await reality.evaluate(node=>node.matches(':focus-visible')));
  await page.keyboard.press('Enter');
  await page.waitForURL('**/app/reality');
  assert.equal(await page.evaluate(()=>history.state?.usr?.realityFromApp),true);
  await page.goBack();
  await page.waitForURL(`**${wishesRoute}`);
  if(width===390 || width===1440){
   await page.goto(origin+'/app/friends/search?tab=food');
   await page.getByRole('button',{name:'Открыть планирование'}).click();
   await page.getByRole('navigation',{name:'Инструменты планирования'}).locator('a[href*="tab=todo"]').click();
   await page.waitForURL('**/app/planning?tab=todo');
   await reality.click();
   await page.waitForURL('**/app/reality');
   await reality.waitFor({state:'detached'});
   await page.goBack();
   await page.getByRole('link',{name:'Назад в приложение',exact:true}).click();
   await page.waitForURL('**/app/friends/search?tab=food');
  }
  if(width<768){
   await page.goto(`${origin}/app/spheres/career?tab=about`);
   await page.locator('.mobile-app-navigation').waitFor();
   await page.evaluate(()=>document.documentElement.style.setProperty('--tg-content-safe-area-inset-bottom','34px'));
   const safe=await page.locator('.mobile-app-navigation').boundingBox();assert.equal(safe.y+safe.height,794,'Navigation ignored lower safe area');
   await page.evaluate(()=>{
    Object.defineProperty(visualViewport,'height',{configurable:true,get:()=>471});visualViewport.dispatchEvent(new Event('resize'));
   });
   await page.waitForFunction(()=>document.documentElement.hasAttribute('data-overlay-keyboard'));
   const keyboard=await page.locator('.mobile-app-navigation').boundingBox();assert.equal(keyboard.y+keyboard.height,455,'Navigation must sit 16px above keyboard');
   await page.evaluate(()=>{delete visualViewport.height;document.documentElement.style.removeProperty('--tg-content-safe-area-inset-bottom');visualViewport.dispatchEvent(new Event('resize'));});
   await page.setViewportSize({width,height:360});
   await page.getByRole('button',{name:'Открыть переключатель сфер',exact:true}).click();
   await settle(page.locator('.sphere-switcher__panel'));
   const m=await page.locator('.sphere-switcher__panel').boundingBox();assert(m.y>=0&&m.y+m.height<=360,'Short-viewport menu clipped');
   await page.keyboard.press('Escape');
   await page.locator('.global-service-select').click();
   const shortSectionMenu = page.locator('.global-service-select__content');
   await shortSectionMenu.waitFor(); await settle(shortSectionMenu);
   const shortMenu = await shortSectionMenu.boundingBox();
   assert.equal(shortMenu.width, m.width, 'Short-viewport section and sphere menus must have equal widths');
   assert(shortMenu.y >= 0 && shortMenu.y + shortMenu.height <= 360, 'Short-viewport section menu clipped');
  }
  assert.deepEqual(errors,[]);await page.close();
 }
}finally{await browser.close();await server.close();}
