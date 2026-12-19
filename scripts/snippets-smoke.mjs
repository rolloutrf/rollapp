import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { browserLaunchOptions } from './browser-runtime.mjs';
import { listenSmokeServer, smokePort, smokeOrigin } from './smoke-server.mjs';
const diagnostic=process.argv.includes('--diagnostic');
const educationOnly=process.argv.includes('--education-only');
assert(process.argv.slice(2).every(arg=>['--diagnostic','--education-only'].includes(arg)),'Unknown snippets smoke mode');
const educationFamilies=['courses','conferences','coaching'];
const families=educationOnly?educationFamilies:[...educationFamilies,'workouts','medications'];
const exportsByFile = {courses:['CourseCard','COURSE_STATUS'],conferences:['ConferenceCard','CONFERENCE_STATUS'],'coaching-sessions':['CoachingSessionCard','SESSION_STATUS'],workouts:['WorkoutCard','WORKOUT_STATUS'],medications:['MedicationCard','MEDICATION_STATUS']};
const server = await createServer({cacheDir:'node_modules/.vite-snippets-smoke',server:{host:'127.0.0.1',port:smokePort(),strictPort:true,hmr:false,watch:null},plugins:[{
 name:'snippet-audit',enforce:'pre',transform(source,id){
  if(id.replace(/\?.*$/,'').endsWith('/src/modules/access/sphere-sharing.jsx')) return source+'\nexport { SphereSharingContext };';
  if(id.includes('?snippet-audit')){const file=id.split('/').at(-1).split('.jsx')[0];return source+`\nexport { ${exportsByFile[file].join(',')} };`;}
 },configureServer(vite){vite.middlewares.use(async(req,res,next)=>{
  if(req.url.startsWith('/snippet-destination')){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Snippet destination</title><p>Read-only destination</p>');return;}
  if(!req.url.startsWith('/__snippets')) return next();
  res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/snippets.jsx"></script></body></html>'));
 });}
}]});
await listenSmokeServer(server);const origin=smokeOrigin(server);const browser=await chromium.launch(browserLaunchOptions());
const viewports=diagnostic?[[320,844]]:[[320,844],[390,844],[640,844],[767,844],[768,844],[820,844],[1024,844],[1440,844],[1920,844],[390,400],[1440,400]];
let activeCase={};
const records=[],failures=[];await mkdir('/tmp/rollapp-snippets',{recursive:true});
const output=process.env.SNIPPET_CHECK_OUTPUT||`/tmp/rollapp-snippets/check-${Date.now()}.json`;
const report={coverage:{themes:['dark','light'],families},commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:!!execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim(),diagnostic,educationOnly,records,failures};
const svg=name=>{
 const width=name.includes('tall')?80:240, height=name.includes('wide')?80:240;
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${name.includes('b')?'#116644':'#eee'}"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" fill="${name.includes('b')?'white':'black'}" font-size="40">${name.includes('b')?'PS':'GO'}</text></svg>`;
};
async function setTheme(page,dark){
 await page.evaluate(async value=>{
  document.documentElement.classList.toggle('dark',value);
  const animations=[...document.querySelectorAll('.collection-snippet')].flatMap(el=>el.getAnimations({subtree:true}));
  await Promise.all(animations.filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));
 },dark);
 // Inherited color can start a child's transition after its parent has finished.
 await page.waitForFunction(()=>{
  const reference=document.querySelector('[data-wishlist-reference] h3');
  const color=getComputedStyle(reference).color;
  return [...document.querySelectorAll('.collection-snippet, .collection-snippet h3, .collection-snippet footer a')].every(element=>getComputedStyle(element).color===color);
 });
}
async function measure(page){return page.locator('[data-audit-card]').evaluateAll(cards=>cards.map(card=>{
 const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
 const badge=card.querySelector('.collection-snippet__badge'),label=badge.querySelector('span'),range=document.createRange();range.selectNodeContents(label);
 const handle=card.querySelector('[data-card-drag-handle]'),menu=card.querySelector('[data-slot="card-action"] button');
 const square=element=>({width:rect(element).width,height:rect(element).height,radius:getComputedStyle(element).borderRadius});
 const mediaFrame=card.querySelector('.collection-snippet__media');
 const reference=document.querySelector('[data-wishlist-reference] .wish-card__image');
 const columns=getComputedStyle(card.parentElement).gridTemplateColumns;
 const titleMetrics=el=>{const style=getComputedStyle(el);return [style.fontSize,style.lineHeight,style.fontWeight,style.textOverflow];};
  const contact=card.querySelector('[data-contact-card]'),avatar=contact?.querySelector('.wish-card__contact-avatar'),contactLink=contact?.querySelector('footer [data-slot="button"], footer a');
  const logo=avatar?.querySelector('img');
  let logoGeometry;
  if(logo){
   const frame=rect(avatar), image=rect(logo);
   logoGeometry={
    offsetX:(image.left+image.right-frame.left-frame.right)/2,
    offsetY:(image.top+image.bottom-frame.top-frame.bottom)/2,
    fills:image.width===avatar.clientWidth&&image.height===avatar.clientHeight,
    fit:getComputedStyle(logo).objectFit,
    position:getComputedStyle(logo).objectPosition,
   };
  }
  const contactReference=document.querySelector('[data-telegram-channel-reference] .wish-card__contact-title');
  const businessCard=document.querySelector('[data-business-card-reference] .business-catalog-card');
  const surface=element=>{
   const css=getComputedStyle(element);
   return [css.backgroundColor,css.backgroundImage,css.borderTopColor,css.borderRadius];
  };
  const centered=(child,parent)=>Math.abs((rect(child).left+rect(child).right)-(rect(parent).left+rect(parent).right))<=1;
  const neutral=contact && {
   surface:surface(contact.parentElement), referenceSurface:surface(businessCard),
   avatarCentered:centered(avatar,contact),
   avatarTop:rect(avatar).top,
   handleSurface:handle && [...surface(handle), getComputedStyle(handle).color],
   menuSurface:menu && [...surface(menu), getComputedStyle(menu).color],
   menuFrame:menu && rect(menu.closest('[data-slot="card-action"]')),
   titleAlignment:getComputedStyle(contact.querySelector('h3')).textAlign,
   grid:rect(card.parentElement),
  };
  return {id:card.dataset.auditCard,card:rect(card),media:mediaFrame?rect(mediaFrame):null,mediaGeometry:mediaFrame?square(mediaFrame):null,referenceGeometry:square(reference),contact:contact&&rect(contact),avatar:avatar&&square(avatar),contactLink:contactLink&&rect(contactLink),columns,referenceColumns:getComputedStyle(reference.closest('.snippet-grid')).gridTemplateColumns,title:titleMetrics(card.querySelector('h3')),referenceTitle:titleMetrics(reference.parentElement.querySelector('h3')),contactReferenceTitle:contactReference&&titleMetrics(contactReference),badge:rect(badge),glyphs:[...range.getClientRects()].map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom})),handle:handle&&getComputedStyle(handle).display!=='none'?rect(handle):null,menu:menu?rect(menu):null,handleIcon:handle?getComputedStyle(handle.querySelector("svg")).width:null,menuIcon:menu?getComputedStyle(menu.querySelector("svg")).width:null,accessibleBadge:!badge.closest('[aria-hidden="true"]'),imageFit:card.querySelector('.wish-card__contact-avatar img, .collection-snippet__media img')?getComputedStyle(card.querySelector('.wish-card__contact-avatar img, .collection-snippet__media img')).objectFit:null,
 overflow:[...card.querySelectorAll('*')].filter(el=>{const s=getComputedStyle(el),r=el.getBoundingClientRect();return r.width&&s.overflowX==='visible'&&el.scrollWidth>el.clientWidth+1&&s.position!=='absolute'&&s.display!=='inline'&&s.display!=='contents';}).map(el=>({tag:el.tagName,classes:el.className,width:el.clientWidth,scroll:el.scrollWidth})),
    neutral,logoGeometry,links:[...card.querySelectorAll('footer a')].map(rect)};
}));}
try{
 for(const [width,height] of viewports) for(const touch of [false,true]){
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:touch});
  const page=await context.newPage(),errors=[],pending=[];
  let slowObserved,slowFinished;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&m.text().startsWith('Base UI:'))errors.push(m.text());});
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin&&url.pathname.startsWith('/api/media/telegram-avatar/')){
    if(url.pathname.endsWith('/unavailable')||url.pathname.endsWith('/fallbackchannel')) return route.fulfill({status:502});
    assert.equal(url.pathname,'/api/media/telegram-avatar/devspotting');
    return route.fulfill({contentType:'image/svg+xml',body:svg('telegram-avatar')});
   }
   if(url.origin==='https://t.me'&&url.pathname==='/i/userpic/320/fallbackchannel.jpg'){
    return route.fulfill({contentType:'image/svg+xml',body:svg('telegram-fallback')});
   }
   if(url.pathname.startsWith('/api/')){errors.push('Unexpected API request');return route.abort();}
   if(url.pathname.startsWith('/__snippet-assets/')){
    if(url.pathname.includes('broken'))return route.fulfill({status:404,body:'Not found'});
    if(url.pathname.includes('slow')){slowObserved?.();await new Promise(resolve=>pending.push(resolve));}
    try{return await route.fulfill({contentType:'image/svg+xml',body:svg(url.pathname)});}catch{}finally{if(url.pathname.includes('slow'))slowFinished?.();}
    return;
   }
   return url.origin===origin?route.continue():route.abort();
  });
  await page.goto(`${origin}/__snippets`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => typeof window.snippetAudit?.load === 'function');
  for(const kind of families) for(const readOnly of [false,true]){
   const education = educationFamilies.includes(kind);
   activeCase={kind,width,height,touch,readOnly,phase:'cards'};
   await page.evaluate(search => window.snippetAudit.load(search), `kind=${kind}${readOnly?'&readonly':''}`);
   await page.mouse.move(1,1);
   await page.locator('[data-audit-card]').first().waitFor();await page.evaluate(()=>document.fonts.ready);
   if(kind==='courses'){
    assert.equal(await page.locator('[data-audit-card] [data-course-contact-card]').count(),3,'Every course must use the shared contact-card composition');
    assert.equal(await page.getByRole('link',{name:'Перейти к курсу'}).count(),2,'Saved course URLs must render the visible course action');
    assert.equal(await page.getByRole('button',{name:'Ссылка не добавлена'}).count(),1,'A course without a URL must expose an honest disabled action');
   }
   for(const dark of [true,false]){
    await setTheme(page,dark);
    activeCase.dark=dark;
    const cards=await measure(page);
    for(const item of cards){
     const {badge,media,handle,menu,glyphs}=item;
     const tracks=item.columns.split(' ').map(parseFloat);
     const referenceTracks=item.referenceColumns.split(' ').map(parseFloat);
     assert.equal(tracks.length,width<=640?2:width<=1023?3:4,'Wishlist track count at viewport breakpoint');
     assert.equal(tracks.length,referenceTracks.length,'The grid must use the same number of tracks as the Wishlist');
     assert(tracks.every((track,index)=>Math.abs(track-referenceTracks[index])<.1),'Grid track widths must match the Wishlist within subpixel rounding');
     if(education){
      assert(item.contact&&item.avatar,'Education card lost contact-card anatomy');
      assert.deepEqual(item.title,item.contactReferenceTitle,'Education title must share the contact-card role');
      assert.deepEqual(item.neutral.surface,item.neutral.referenceSurface,'Education must share the business card surface');
      assert.equal(item.neutral.surface[1],'none','Education surface must be free of gradients');
      assert(item.neutral.avatarCentered&&item.neutral.titleAlignment==='center','Education avatar and title must be centered');
      if(width<768){
       assert(Math.abs(item.card.left-item.neutral.grid.left)<1&&Math.abs(item.card.width-item.neutral.grid.width)<1,'Mobile education card must fill the grid');
      }else{
       assert(item.card.width<item.neutral.grid.width/2,'Wide education view must retain multiple columns');
      }
      assert(Math.abs(item.avatar.width-item.avatar.height)<.1&&parseFloat(item.avatar.radius)>=item.avatar.width/2-1,'Education logo must be circular');
      assert.equal(Boolean(handle),touch&&!readOnly,'Only editable touch cards show the drag handle');
      if(handle){
       assert.deepEqual(item.neutral.handleSurface,item.neutral.menuSurface,'Handle and menu share the same fill, outline and radius');
       assert.equal(item.neutral.handleSurface[3],'24px','Card controls must be circular');
       assert.deepEqual(item.neutral.menuFrame,menu,'Menu wrapper must not add another border');
       assert.equal(menu.width,48);
       assert.equal(menu.height,48);
       assert.equal(handle.top,menu.top);
       assert(Math.abs(handle.left-item.card.left-(item.card.right-menu.right))<.5,'Card action insets must mirror each other');
       assert(Math.abs(handle.left-item.card.left-(handle.top-item.card.top))<.5,'Card top and side insets must match');
       assert(item.neutral.avatarTop>=handle.bottom+8,'Card actions must clear the logo');
      }
      if(item.logoGeometry){
       const {offsetX,offsetY,fills,fit,position}=item.logoGeometry;
       assert(Math.abs(offsetX)<.5&&Math.abs(offsetY)<.5,`${kind} ${width}: logo is offset by ${offsetX}, ${offsetY}`);
       assert(fills&&fit==='cover'&&position==='50% 50%',`${kind} ${width}: logo must fill the circular frame`);
      }
      if(item.contactLink)assert(item.contactLink.height>=48,'Education link must retain the 48px control role');
     }else{
      assert(Math.abs(item.mediaGeometry.width-item.referenceGeometry.width)<.1&&Math.abs(item.mediaGeometry.height-item.referenceGeometry.height)<.1,'Media geometry differs from a single Wishlist item');
      assert.equal(item.mediaGeometry.radius,item.referenceGeometry.radius,'Cover radius must match the Wishlist');
      assert.deepEqual(item.title,item.referenceTitle,'Card titles must use the Wishlist typography and truncation');
      assert(Math.abs(media.height/media.width-286/236)<.015,'Snippet media must retain its portrait ratio');
     }
     assert(item.accessibleBadge,'Status badge must remain in the accessibility tree');
     if(item.imageFit)assert.equal(item.imageFit,education?'cover':'contain','Unexpected image fit');
     const badgeOwner=education?item.contact:media;
     assert(badge.left>=badgeOwner.left&&badge.right<=badgeOwner.right&&badge.top>=badgeOwner.top&&badge.bottom<=badgeOwner.bottom,`${kind} ${width}: badge bounds ${JSON.stringify(item)}`);
     assert(glyphs.length&&glyphs.every(r=>r.left>=badge.left-.5&&r.right<=badge.right+.5&&r.top>=badge.top-.5&&r.bottom<=badge.bottom+.5),`${kind} ${width}: clipped status ${item.id}`);
     if(handle){assert.deepEqual({width:handle.width,height:handle.height},{width:48,height:48},'Touch handle must retain 48px geometry');assert.equal(item.handleIcon,'20px','Touch handle glyph must retain 20px geometry');}
     if(menu)assert.equal(item.menuIcon,'20px','Menu glyph must retain 20px geometry');
     if(handle)assert(badge.bottom<=handle.top||badge.top>=handle.bottom||badge.right<=handle.left||badge.left>=handle.right,`${kind} ${width}: handle overlaps badge`);
     assert.deepEqual(item.overflow,[],`${kind} ${width}: descendant overflow`);
     for(const link of item.links)assert(link.left>=item.card.left-1&&link.right<=item.card.right+1,`${kind} ${width}: footer link leaves card`);
     if(readOnly)assert.equal(menu,null,'Read-only snippet must not expose an editing menu');
     else assert(menu&&menu.width>=48&&menu.height>=48,`${kind} ${width}: menu hit target is too small: ${JSON.stringify(menu)}`);
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Root overflow');
    const tooltips=await page.locator('[data-audit-card] .truncate').evaluateAll(nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>({text:el.textContent,title:el.title})));
    for(const entry of tooltips)assert.equal(entry.title,entry.text,'Truncated text must remain available in title');
   }
   if(readOnly){
    const open=page.locator('[data-audit-card]').first().locator('.collection-snippet__open');
    if(kind==='workouts')assert.equal(await open.count(),0,'Read-only workouts must render a plain card');
    else assert(!/редактировать|переместить/i.test(await open.getAttribute('aria-label')),'Read-only card must advertise opening instead of editing');
   }
   if(!readOnly){
    const first=page.locator('[data-audit-card]').first(),open=first.locator('.collection-snippet__open');
    await open.focus();await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>window.snippetAudit.calls.filter(c=>c.action==='open').length),1,'Keyboard opening must call only this card');
    const menu=first.locator('[data-slot="card-action"] button');await menu.click();await page.getByRole('menu').waitFor();await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>window.snippetAudit.calls.filter(c=>c.action==='open').length),1,'Menu must not open the card');
    await page.waitForFunction(()=>document.activeElement===document.querySelector('[data-audit-card] [data-slot="card-action"] button'));
    const link=first.locator('footer a').first();
    if(await link.count()){
     const role=await link.evaluate(el=>({size:getComputedStyle(el).fontSize,leading:getComputedStyle(el).lineHeight}));assert.deepEqual(role,{size:'18px',leading:'28px'});
     const popupReady=page.waitForEvent('popup');await link.click();const popup=await popupReady;await popup.close();
     assert.equal(await page.evaluate(()=>window.snippetAudit.calls.filter(c=>c.action==='open').length),1,'External link must not open the card');
    }
    if(education){
     const dragSurface=first.locator(touch?'[data-card-drag-handle]':'.collection-snippet__open');
     await dragSurface.scrollIntoViewIfNeeded();
     const source=await first.boundingBox(),sourceTag=await first.locator('.collection-snippet__badge').boundingBox(),dragBox=await dragSurface.boundingBox();
     const x=dragBox.x+dragBox.width/2,y=dragBox.y+dragBox.height/2;
     const preview=page.locator('.education-card--drag-preview');
     let client;
     if(touch){
      client=await context.newCDPSession(page);
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
      await preview.waitFor();
      await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+14,y:y+6}]});
     }else{
      await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+14,y+6);
      await preview.waitFor();
     }
     const ghost=await preview.boundingBox(),tag=await preview.locator('.collection-snippet__badge').boundingBox();
     assert(Math.abs(ghost.width-source.width)<=1&&Math.abs(ghost.height-source.height)<=1,'Real snippet drag preview changes source geometry');
     assert(Math.abs((tag.x-ghost.x)-(sourceTag.x-source.x))<=1&&Math.abs((tag.y-ghost.y)-(sourceTag.y-source.y))<=1,'Badge jumps when its handle is hidden in the drag preview');
     if(touch){await client.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});await client.detach();}else{await page.keyboard.press('Escape');await page.mouse.up();}
     await page.waitForFunction(()=>!document.querySelector('.education-card--drag-preview'));
     assert.equal(await page.evaluate(()=>window.snippetAudit.calls.filter(c=>c.action==='persist').length),0,'Cancelled snippet drag must not persist');
    }
   }
   if(['courses','conferences','medications'].includes(kind)){
    const first=page.locator('[data-audit-card]').first();await first.scrollIntoViewIfNeeded();
    const mediaSelector=education?'.wish-card__contact-avatar':'.collection-snippet__media';
    await page.waitForFunction(selector=>{const img=document.querySelector(`[data-audit-card] ${selector} img`);return img?.complete&&img.naturalWidth>0;},mediaSelector);
    const second=page.locator('[data-audit-card]').nth(1);await second.scrollIntoViewIfNeeded();await second.locator(`${mediaSelector} .collection-snippet__placeholder`).waitFor();
    const replacement=education?'/__snippet-assets/good-b-tall.svg':'/__snippet-assets/good-b.svg';
    await page.evaluate(({id,replacement})=>window.snippetAudit.changeMedia(id,replacement),{id:`${kind}-1`,replacement});
    await second.locator(`${mediaSelector} img`).waitFor();
    await second.locator(`${mediaSelector} img`).evaluate(img=>img.decode());
    await page.waitForFunction(id=>!document.querySelector(`[data-audit-card="${id}"] .collection-snippet__placeholder`),`${kind}-1`);
   }
   const record={kind,width,height,touch,readOnly};records.push(record);console.log('PASS snippet',JSON.stringify(record));
   if(kind==='courses'&&!readOnly&&[390,1440].includes(width)) {await page.evaluate(()=>scrollTo({top:0,behavior:'instant'}));for(const dark of [true,false]){await setTheme(page,dark);await page.screenshot({path:`/tmp/rollapp-snippets/${kind}-${width}-${height}-${touch?'touch':'mouse'}-${dark?'dark':'light'}.png`});}}
   assert.deepEqual(errors,[]);
  }
  if(educationOnly){
   await context.close();
   continue;
  }
  activeCase={width,height,touch,phase:'telegram-channel'};
  const channelCard=page.locator('[data-telegram-channel-reference] [data-telegram-channel-card]');
  await channelCard.waitFor();
  const channelGeometry=await channelCard.evaluate(card=>{
   const root=card.closest('[data-wishlist-snippet]'),avatar=card.querySelector('.wish-card__contact-avatar'),link=card.querySelector('.wish-card__contact-link');
   const rect=element=>{const value=element.getBoundingClientRect();return {width:value.width,height:value.height,left:value.left,right:value.right,top:value.top,bottom:value.bottom};};
   const rootStyle=getComputedStyle(root),avatarStyle=getComputedStyle(avatar),linkStyle=getComputedStyle(link);
   return {root:rect(root),avatar:rect(avatar),link:rect(link),rootRadius:rootStyle.borderTopLeftRadius,rootBorder:rootStyle.borderTopWidth,rootBackground:rootStyle.backgroundColor,rootGradient:rootStyle.backgroundImage,avatarRadius:avatarStyle.borderTopLeftRadius,linkRadius:linkStyle.borderTopLeftRadius,linkFontSize:linkStyle.fontSize,linkLineHeight:linkStyle.lineHeight,linkOverflow:link.scrollWidth-link.clientWidth};
  });
  assert(channelGeometry.root.height>=238,'Telegram channel lost its contact-card height');
  assert.equal(channelGeometry.rootBorder,'1px','Telegram channel lost its contact-card border');
  assert.notEqual(channelGeometry.rootBackground,'rgba(0, 0, 0, 0)','Telegram channel lost its contact-card surface');
  assert(Math.abs(channelGeometry.avatar.width-channelGeometry.avatar.height)<.1&&parseFloat(channelGeometry.avatarRadius)>=channelGeometry.avatar.width/2-1,'Telegram avatar is not circular');
  assert.equal(channelGeometry.rootGradient,'none','Telegram tiles must have a flat neutral background');
  const channelAvatar=channelCard.locator('.wish-card__contact-avatar-image');
  const expectLoadedAvatar=async src=>{
   const image=channelCard.locator(`.wish-card__contact-avatar-image[src="${src}"]`);
   await image.waitFor();
   await page.waitForFunction(source=>[...document.querySelectorAll('.wish-card__contact-avatar-image')]
    .some(node=>node.getAttribute('src')===source&&node.complete&&node.naturalWidth>0),src);
  };
  await expectLoadedAvatar('/api/media/telegram-avatar/devspotting');
  for(const dark of [true,false]){
   await setTheme(page,dark);
   assert.equal(await channelCard.evaluate(card=>getComputedStyle(card.closest('[data-wishlist-snippet]')).backgroundImage),'none');
   assert.equal(await channelAvatar.getAttribute('src'),'/api/media/telegram-avatar/devspotting');
  }
  await page.evaluate(()=>window.snippetAudit.changeChannel({url:'https://t.me/devspotting',imageUrl:'/__snippet-assets/good-b.svg'}));
  await expectLoadedAvatar('/__snippet-assets/good-b.svg');
  await page.evaluate(()=>window.snippetAudit.changeChannel({url:'https://t.me/devspotting'}));
  await expectLoadedAvatar('/api/media/telegram-avatar/devspotting');
  await page.evaluate(()=>window.snippetAudit.changeChannel({url:'https://t.me/fallbackchannel'}));
  await expectLoadedAvatar('https://t.me/i/userpic/320/fallbackchannel.jpg');
  await page.evaluate(()=>window.snippetAudit.changeChannel({url:'https://t.me/unavailable'}));
  assert.equal(await channelCard.locator('.wish-card__contact-avatar-text').textContent(),'ГП','Telegram fallback avatar must use the channel title');
  const mediaGrid = await page.locator('[data-telegram-channel-reference]').boundingBox();
  const neighbor = await page.locator('[data-media-neighbor]').boundingBox();
  if(width<768) {
   assert(Math.abs(channelGeometry.root.width-mediaGrid.width)<1,'A mobile Telegram snippet must fill its row in a mixed grid');
   assert(neighbor.y>=channelGeometry.root.bottom,'The portrait card belongs to the following row');
  } else {
   assert(Math.abs(channelGeometry.root.width-neighbor.width)<1,'On a wide screen both snippets use the same track width');
  }
  assert(neighbor.width<mediaGrid.width/2+1,'Portrait cards retain their track width');
  assert(await channelCard.evaluate(card=>{
   const root=card.closest('[data-wishlist-snippet]').getBoundingClientRect(),avatar=card.querySelector('.wish-card__contact-avatar').getBoundingClientRect();
   return Math.abs((avatar.left+avatar.width/2)-(root.left+root.width/2))<=1&&getComputedStyle(card.querySelector('.wish-card__contact-body')).textAlign==='center';
  }),'Telegram channel content must be centred');
  assert(channelGeometry.link.height>=48,'Telegram channel link lost its 48px minimum height');
  assert.equal(channelGeometry.linkRadius,'999px','Telegram channel link must retain the shared contact footer pill when its label wraps');
  assert.deepEqual({fontSize:channelGeometry.linkFontSize,lineHeight:channelGeometry.linkLineHeight},{fontSize:'18px',lineHeight:'28px'});
  assert(channelGeometry.linkOverflow<=1,'Telegram channel link label overflows');
  await page.getByText('Владимир Гриненко — ex-CTO Яндекс ID про эти наши нейронки.',{exact:true}).waitFor();
  const channelRoot=page.locator('[data-telegram-channel-reference] .wish-card--contact');
  const channelSurface=()=>channelRoot.evaluate(root=>{
   const style=getComputedStyle(root);
   const avatar=getComputedStyle(root.querySelector('.wish-card__contact-avatar'));
   const initials=getComputedStyle(root.querySelector('.wish-card__contact-avatar-placeholder'));
   return {
    background:style.backgroundColor,gradient:style.backgroundImage,border:style.borderTopColor,
    avatar:avatar.backgroundColor,initials:initials.color,
    cardColor:style.getPropertyValue('--card').trim(),
    avatarColor:style.getPropertyValue('--muted').trim(),
    initialsColor:style.getPropertyValue('--muted-foreground').trim(),
   };
  });
  for(const dark of [true,false]){
   if(!touch)await page.mouse.move(0,0);
   await setTheme(page,dark);
   const surface=await channelSurface();
   assert.equal(surface.gradient,'none','Telegram card surface must be solid');
   assert.equal(surface.background,surface.cardColor,'Telegram card must use the shared card surface');
   assert.equal(surface.avatar,surface.avatarColor,'Telegram avatar must use the shared muted surface');
   assert.equal(surface.initials,surface.initialsColor,'Telegram initials must use the shared muted foreground');
   if(!touch){
    await channelRoot.hover({position:{x:8,y:70}});
    assert.deepEqual(await channelSurface(),surface,'Hover must preserve the Telegram card and avatar colors');
   }
   if(!touch&&[320,1440].includes(width))await channelRoot.screenshot({path:`/tmp/rollapp-snippets/telegram-channel-${width}-${height}-${dark?'dark':'light'}.png`});
  }
  await page.evaluate(()=>window.snippetAudit.changeChannel({url:'https://t.me/devspotting'}));
  await expectLoadedAvatar('/api/media/telegram-avatar/devspotting');
  const channelLink=page.getByRole('link',{name:'Перейти в канал'});
  assert.equal(await channelLink.getAttribute('href'),'/snippet-destination');
  const channelPopupReady=page.waitForEvent('popup');await channelLink.focus();await channelLink.press('Enter');
  const channelPopup=await channelPopupReady;await channelPopup.waitForURL(url=>url.pathname==='/snippet-destination');await channelPopup.close();
  assert.equal(await page.evaluate(()=>window.snippetAudit.calls.filter(call=>call.action==='open-channel').length),0,'Telegram channel link also opened the wish');
  assert.deepEqual(errors,[]);records.push({...activeCase});console.log('PASS snippet',JSON.stringify(activeCase));
  for(const kind of ['courses','conferences','coaching','workouts','medications']){
   activeCase={kind,width,height,touch,phase:'busy'};
   await page.evaluate(search => window.snippetAudit.load(search), `kind=${kind}&busy`);
   await page.locator('[data-audit-card]').first().waitFor();
   for(const dark of [true,false]){
    await setTheme(page,dark);
    if(educationFamilies.includes(kind)){
     for(const handle of await page.locator('[data-card-drag-handle]').all())assert(await handle.isDisabled(),'Saving snippet handle must be disabled');
    }
    const menus=page.locator('[data-slot="card-action"] button');for(const menu of await menus.all())assert(await menu.isDisabled(),'Saving snippet menu must be disabled');
    assert.equal(await page.getByRole('menu').count(),0);assert.deepEqual(await page.evaluate(()=>window.snippetAudit.calls),[]);
   }
   records.push({...activeCase});console.log('PASS snippet',JSON.stringify(activeCase));
  }
  activeCase={width,height,touch,phase:'image-lifecycle'};
  const runtime=page.locator('[data-media-runtime]');
  for(const dark of [true,false]){
  await setTheme(page,dark);await runtime.scrollIntoViewIfNeeded();const before=await runtime.locator('.collection-snippet__media').boundingBox();
  const slowReady=new Promise(resolve=>{slowObserved=resolve;});const slowDone=new Promise(resolve=>{slowFinished=resolve;});
  await page.evaluate(dark=>window.snippetAudit.changeSources([`/__snippet-assets/slow-a.svg?theme=${dark?'dark':'light'}`]),dark);await slowReady;
  await runtime.locator('.collection-snippet__placeholder').waitFor();
  assert.equal(await runtime.locator('img[data-photo-state=loading]').evaluate(el=>getComputedStyle(el).visibility),'hidden','Loading image must retain its placeholder');
  assert.deepEqual(await runtime.locator('.collection-snippet__media').boundingBox(),before,'Loading changes media geometry');
  await page.evaluate(()=>window.snippetAudit.changeSources(['/__snippet-assets/good-b.svg']));
  await page.waitForFunction(()=>{const img=document.querySelector('[data-media-runtime] img');return img?.getAttribute('src')==='/__snippet-assets/good-b.svg'&&img.complete&&img.naturalWidth>0&&getComputedStyle(img).visibility==='visible'&&getComputedStyle(img).opacity==='1';});
  while(pending.length)pending.shift()();await slowDone;
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await runtime.locator('img').getAttribute('src'),'/__snippet-assets/good-b.svg','A late old image replaced its new owner');
  await page.evaluate(()=>window.snippetAudit.changeSources(['/__snippet-assets/broken.svg','/__snippet-assets/good-a.svg']));
  await page.waitForFunction(()=>{const img=document.querySelector('[data-media-runtime] img');return img?.getAttribute('src')==='/__snippet-assets/good-a.svg'&&img.complete&&img.naturalWidth>0&&getComputedStyle(img).visibility==='visible'&&getComputedStyle(img).opacity==='1';});
  await page.evaluate(()=>window.snippetAudit.changeSources(['/__snippet-assets/broken-a.svg','/__snippet-assets/broken-b.svg']));
  await page.waitForFunction(()=>!document.querySelector('[data-media-runtime] img')&&document.querySelector('[data-media-runtime] .collection-snippet__placeholder'));
  await page.evaluate(()=>window.snippetAudit.changeSources(['/__snippet-assets/good-b.svg']));
  await page.waitForFunction(()=>{const img=document.querySelector('[data-media-runtime] img');return img?.getAttribute('src')==='/__snippet-assets/good-b.svg'&&img.complete&&img.naturalWidth>0&&getComputedStyle(img).visibility==='visible'&&getComputedStyle(img).opacity==='1';});
  assert.equal(await runtime.locator('.collection-snippet__placeholder').count(),0,'Healthy replacement remains hidden after an earlier image failure');
  assert.deepEqual(await runtime.locator('.collection-snippet__media').boundingBox(),before,'Fallback changes media geometry');
  }
  assert.deepEqual(errors,[]);records.push({...activeCase});console.log('PASS snippet',JSON.stringify(activeCase));
  await context.close();
 }
}catch(error){failures.push({...activeCase,message:error.message});for(const context of browser.contexts())for(const page of context.pages())await page.screenshot({path:'/tmp/rollapp-snippets/failure.png'}).catch(()=>{});throw error;}
finally{report.status=failures.length?'failed':'passed';await writeFile(output,JSON.stringify(report,null,2));console.log(`Snippet report: ${output}`);await browser.close();await server.close();}
