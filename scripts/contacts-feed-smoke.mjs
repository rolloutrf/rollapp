import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from "vite";
import { contactsFixture } from './contacts-smoke-server.mjs';
import { chromium } from 'playwright-core';
import { browserLaunchOptions } from './browser-runtime.mjs';
import { listenSmokeServer, smokeOrigin, smokePort } from './smoke-server.mjs';
import { focusEdgeRoutes, traceFocusEdge } from '../src/modules/contacts/fb-graph-focus-edges.js';
import { MOOD_LEVELS, NEUTRAL_MOOD_LEVEL } from '../shared/modules/profile/profile-mood.js';

import { PLATFORM_HOST } from '../shared/modules/shell/applications.js';

const profileUrl = `https://${PLATFORM_HOST}/synthetic-user`;
const profileAddress = 'https://роллапп.рф/synthetic-user';

async function openCardMenu(page, card) {
  await card.getByRole('button', { name: 'Ещё действия с визиткой', exact: true }).press('Enter');
  const menu = page.getByRole('menu');
  await menu.waitFor();
  return menu;
}

async function saveContactFromMenu(page, menu) {
  const pending = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: 'Сохранить контакт', exact: true }).click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), 'synthetic-user.vcf');
  assert.equal(await readFile(await file.path(), 'utf8'), [
    'BEGIN:VCARD', 'VERSION:4.0', 'FN:Тестовый Пользователь',
    'NICKNAME:synthetic-user', `URL:${profileUrl}`, 'END:VCARD', '',
  ].join('\r\n'));
}

async function dismissGraphSaveToast(page, message) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: message });
  await toast.waitFor();
  // On short mobile screens the success toast can cover the drawer's Back action.
  await toast.getByRole('button', { name: 'Close toast' }).click();
  await toast.waitFor({ state: 'hidden' });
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

function graphNodeCentres(canvas, allowOtherColors = false) {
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
        || Math.abs(pixels[i + 2] - b) > 5) {
        if (allowOtherColors) continue;
        throw new Error('Graph nodes must share the foreground color');
      }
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

async function checkGraphMood(page, canvas) {
  await canvas.evaluate(element => {
    const original = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (...args) {
      if (!this.canvas.isConnected) (element.edgePaint ||= new Set()).add(this.strokeStyle);
      return original.apply(this, args);
    };
    element.restoreEdgeProbe = () => { CanvasRenderingContext2D.prototype.stroke = original; };
  });

  try {
    for (const dark of [false, true]) {
      await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
      for (const { level, color } of MOOD_LEVELS) {
        await canvas.evaluate(element => element.edgePaint?.clear());
        await page.evaluate(value => window.feedTest.setMoodLevel(value), level);
        const expected = { color, neutral: level === NEUTRAL_MOOD_LEVEL };
        await canvas.evaluate(async (element, { color, neutral }) => {
          for (let frame = 0; frame < 4; frame += 1) await new Promise(requestAnimationFrame);
          const style = getComputedStyle(element);
          if (style.getPropertyValue('--list-tile-accent').trim() !== color) throw new Error('Graph palette must follow the mood used by lists');

          const probe = document.createElement('span');
          document.body.append(probe);
          try {
            const resolve = value => {
              probe.style.color = value;
              return getComputedStyle(probe).color.match(/oklch\([^ ]+ ([^ ]+) ([^ /)]+)/)?.slice(1).map(Number);
            };
            const [, hue] = resolve(`oklch(from ${color} l c h)`);
            for (const role of ['edge-color', 'focus-color', 'focus-edge-end', 'focus-glow', 'focus-pulse']) {
              const [chroma, actualHue] = resolve(style.getPropertyValue(`--fb-graph-${role}`).trim()) || [];
              if (neutral ? chroma !== 0 : !(chroma > 0 && Math.abs(actualHue - hue) < 0.01)) {
                throw new Error(`${role} must inherit the mood hue, or stay gray for neutral`);
              }
            }
          } finally {
            probe.remove();
          }

          const pen = document.createElement('canvas').getContext('2d');
          pen.strokeStyle = style.getPropertyValue('--fb-graph-edge-color').trim();
          if (!element.edgePaint?.has(pen.strokeStyle)) throw new Error('Mood changes must repaint the cached graph edges');
        }, expected);
      }
    }
  } finally {
    await canvas.evaluate(element => element.restoreEdgeProbe());
    await page.evaluate(() => {
      window.feedTest.setMoodLevel(null);
      document.documentElement.classList.remove('dark');
    });
    await canvas.evaluate(graphFrame);
  }
}

async function checkGraphDrag(page, canvas, exitWorkspace, { touch, reducedMotion, checkEscape }) {
  if (reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
  await canvas.evaluate(graphFrame);
  const before = await canvas.evaluate(graphNodeCentres);
  const root = before[2];
  const box = await canvas.boundingBox();
  const x = box.x + root.x;
  const y = box.y + root.y;
  const dy = root.y > box.height * 0.6 ? -38 : 38;
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const cdp = touch ? await page.context().newCDPSession(page) : null;
  const sendTouch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });

  const start = async () => {
    await canvas.evaluate(element => {
      element.addEventListener('pointerdown', event => { element.dataset.testPointerId = event.pointerId; }, { once: true });
    });
    if (touch) await sendTouch('touchStart', [{ x, y, id: 0 }]);
    else {
      await page.mouse.move(x, y);
      await page.mouse.down();
    }
    assert(await canvas.evaluate(element => element.hasPointerCapture(+element.dataset.testPointerId)));
  };
  const move = async () => {
    if (touch) await sendTouch('touchMove', [{ x, y: y + dy, id: 0 }]);
    else await page.mouse.move(x, y + dy, { steps: 4 });
  };
  const end = async () => {
    if (touch) await sendTouch('touchEnd', []);
    else await page.mouse.up();
    await exitWorkspace.hover();
  };

  if (checkEscape || touch) {
    const grid = await canvas.evaluate(element => element.parentElement.style.backgroundPosition);
    await start();
    await move();
    if (touch) {
      await sendTouch('touchStart', [{ x, y: y + dy, id: 0 }, { x: x - 40, y, id: 1 }]);
    } else {
      await page.keyboard.press('Escape');
      assert.equal(await canvas.evaluate(element => element.hasPointerCapture(+element.dataset.testPointerId)), false);
    }
    await end();
    await canvas.evaluate(graphFrame);
    assert.deepEqual(await canvas.evaluate(graphNodeCentres), before, 'Escape or a second finger must restore every node');
    assert.equal(await canvas.evaluate(element => element.parentElement.style.backgroundPosition), grid, 'Cancellation must leave the viewport in place');
  }

  await start();
  await move();
  await canvas.evaluate(async () => {
    // Give connected nodes several frames to respond while the pointer stays down.
    for (let i = 0; i < 9; i += 1) await new Promise(requestAnimationFrame);
  });
  const held = await canvas.evaluate(graphNodeCentres, true);
  assert.equal(held.length, 3);
  assert(Math.abs(held[2].y - (root.y + dy)) < 2, 'Grabbed node must follow the pointer');
  if (reducedMotion) {
    assert([0, 1].every(index => distance(held[index], before[index]) < 1.5), 'Reduced motion must keep neighbors still');
  } else {
    assert([0, 1].some(index => distance(held[index], before[index]) > 2.5), 'Direct links must pull their neighbors');
  }

  // Catch the first painted frames after letting go, before the graph settles.
  await canvas.evaluate(element => {
    element.testReleaseFrames = new Promise(resolve => {
      element.addEventListener('pointerup', async () => {
        const frames = new Set();
        for (let i = 0; i < 6; i += 1) {
          await new Promise(requestAnimationFrame);
          frames.add(element.toDataURL());
        }
        resolve(frames.size);
      }, { once: true });
    });
  });
  await end();
  const releaseFrames = await canvas.evaluate(element => Promise.race([
    element.testReleaseFrames,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Pointer release was not delivered to the graph')), 5000)),
  ]));
  if (!reducedMotion) assert(releaseFrames > 1, 'The graph must settle across several painted frames');
  const still = await canvas.evaluate(graphFrame, 40);
  assert.equal(await canvas.evaluate(graphFrame, 9), still, 'The springs must go to sleep');
  const after = await canvas.evaluate(graphNodeCentres, true);
  assert.equal(after.length, 3);
  assert(Math.abs(after[2].y - (root.y + dy)) < 2, 'Dragged node must come to rest at the drop point');
  assert([0, 1].every(index => distance(after[index], before[index]) < 1.5), 'Neighbors must return to their layout');
  await cdp?.detach();
}

function checkFocusEdgeGeometry() {
  const source = { x: 0, y: 0 };
  const neighbors = [
    { id: 'north', x: 0, y: -100 },
    { id: 'west-up', x: -100, y: -1 },
    { id: 'west-down', x: -100, y: 1 },
    { id: 'east', x: 100, y: 0 },
    { id: 'coincident', x: 0, y: 0 },
  ];
  const routes = focusEdgeRoutes(source, neighbors, 1);
  assert.equal(routes.length, 4);
  assert.deepEqual(routes.filter(route => route.bend).map(route => route.neighbor.id).sort(), ['west-down', 'west-up']);
  const a = routes.find(route => route.neighbor.id === 'west-up');
  assert(a.bend * routes.find(route => route.neighbor.id === 'west-down').bend < 0);

  const quadratic = (from, to) => {
    const points = [];
    traceFocusEdge({
      moveTo: (x, y) => points.push([x, y]),
      quadraticCurveTo: (x, y, endX, endY) => points.push([x, y], [endX, endY]),
    }, source, a, from, to);
    return points;
  };
  const midpoint = ([start, control, end]) => start.map((value, axis) => (value + 2 * control[axis] + end[axis]) / 4);
  const full = quadratic(0, 1);
  const pulse = quadratic(0.25, 0.75);
  assert(midpoint(full).every((value, axis) => Math.abs(value - midpoint(pulse)[axis]) < 1e-9),
    'The light must follow the same quadratic as the underlying edge');
}

async function checkGraphFocus(page, canvas, network, exitWorkspace, reducedMotion) {
  await canvas.evaluate(element => {
    const ctx = element.getContext('2d');
    const probe = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(element);
    const focusColor = style.getPropertyValue('--fb-graph-focus-color').trim();
    const edgeEnd = style.getPropertyValue('--fb-graph-focus-edge-end').trim();
    probe.strokeStyle = style.getPropertyValue('--fb-graph-focus-pulse').trim();
    const pulseColor = probe.strokeStyle;
    const original = Object.fromEntries(['beginPath', 'lineTo', 'quadraticCurveTo', 'stroke', 'createLinearGradient', 'createRadialGradient', 'drawImage'].map(method => [method, ctx[method]]));
    const gradients = new WeakMap();
    let segments = 0;
    let endpoint;
    element.focusPaint = { edges: 0, centers: [], frames: [] };
    ctx.drawImage = function (image, ...args) {
      if (image instanceof HTMLCanvasElement) {
        const { a, e, f } = this.getTransform();
        element.focusPaint.frames.push({ camera: [a, e, f], background: this.globalAlpha, edges: [] });
      }
      return original.drawImage.call(this, image, ...args);
    };
    ctx.beginPath = function (...args) {
      segments = 0;
      return original.beginPath.call(this, ...args);
    };
    ctx.lineTo = function (x, y) {
      segments += 1;
      endpoint = { x, y };
      return original.lineTo.call(this, x, y);
    };
    ctx.quadraticCurveTo = function (cx, cy, x, y) {
      segments += 1;
      endpoint = { x, y };
      return original.quadraticCurveTo.call(this, cx, cy, x, y);
    };
    ctx.createLinearGradient = function (...args) {
      const gradient = original.createLinearGradient.call(this, ...args);
      const add = gradient.addColorStop.bind(gradient);
      const stops = [];
      gradient.addColorStop = (offset, color) => {
        stops.push([offset, color]);
        add(offset, color);
      };
      gradients.set(gradient, stops);
      return gradient;
    };
    ctx.stroke = function (...args) {
      const stops = gradients.get(this.strokeStyle);
      if (segments && stops) {
        const frame = element.focusPaint.frames.at(-1);
        const ratio = element.clientWidth / element.width;
        frame.edges.push({
          width: this.lineWidth * this.getTransform().a * ratio,
          gradient: stops[0]?.[1] === focusColor && stops.at(-1)?.[1] === edgeEnd && focusColor !== edgeEnd,
        });
        element.focusPaint.edges = frame.edges.length;
      }
      if (segments && this.strokeStyle === pulseColor) {
        const frame = element.focusPaint.frames.at(-1);
        const center = element.focusPaint.centers.at(-1);
        const point = this.getTransform().transformPoint(endpoint);
        const ratio = element.clientWidth / element.width;
        frame.pulse = { edges: segments, distance: Math.hypot(point.x * ratio - center.x, point.y * ratio - center.y) };
      }
      return original.stroke.call(this, ...args);
    };
    ctx.createRadialGradient = function (x, y, ...args) {
      const matrix = this.getTransform();
      const ratio = element.clientWidth / element.width;
      const point = matrix.transformPoint(new DOMPoint(x, y));
      element.focusPaint.centers.push({ x: point.x * ratio, y: point.y * ratio });
      return original.createRadialGradient.call(this, x, y, ...args);
    };
    element.removeFocusProbe = () => Object.assign(ctx, original);
  });

  const search = network.getByRole('searchbox');
  const dock = network.locator('[data-fb-focus-card]');
  const launch = network.getByRole('button', { name: 'Приблизить найденного участника', exact: true });
  const bounds = await canvas.boundingBox();
  const atCenter = element => {
    const last = element.focusPaint.centers.at(-1);
    return last && Math.abs(last.x - element.clientWidth / 2) < 1;
  };

  if (bounds.width === 1440 && bounds.height === 844) {
    const centers = await canvas.evaluate(graphNodeCentres, true);
    await page.mouse.move(bounds.x + centers[2].x, bounds.y + centers[2].y);
    await page.waitForFunction(() => document.querySelector('.fb-graph__canvas').focusPaint.edges === 2);
    assert.equal(await dock.isVisible(), false, 'Hover previews edges without locking the camera');
    await exitWorkspace.hover();
  }

  await search.fill('третий');
  await canvas.evaluate(element => { element.focusPaint = { edges: 0, centers: [], frames: [] }; });
  await launch.press('Enter');
  const openFocusedContact = dock.getByRole('button', { name: 'Открыть карточку «Третий участник»' });
  await openFocusedContact.waitFor();
  const geometry = await dock.boundingBox();
  assert(geometry.x >= 0 && geometry.x + geometry.width <= bounds.width);
  assert(geometry.y >= 0 && geometry.y + geometry.height <= bounds.height);
  assert.deepEqual(await openFocusedContact.boundingBox(), geometry, 'The whole preview must open the contact');
  assert.equal(await dock.getByRole('button').count(), 1);
  assert.equal(await openFocusedContact.getByText('Карточка', { exact: true }).count(), 0);
  const initials = openFocusedContact.locator('[data-slot="avatar-fallback"]');
  await initials.waitFor();
  assert.equal(await initials.innerText(), 'ТУ');
  await page.waitForFunction(atCenter, await canvas.elementHandle());
  const result = await canvas.evaluate(element => element.focusPaint);
  assert.equal(result.edges, 1, 'Focus paints only the selected leaf’s direct edge');
  const paintedEdge = result.frames.at(-1).edges[0];
  assert(paintedEdge?.gradient && paintedEdge.width > 0.9 && paintedEdge.width < 1.2,
    'The resting edge must stay thin and fade out toward the neighbor');
  const head = result.centers[0];
  const tail = result.centers.at(-1);
  const header = await network.locator('header').boundingBox();
  assert(tail.y > header.y + header.height + 12 && tail.y < geometry.y - 12, 'The focused node must clear the header and card');
  if (reducedMotion) assert(Math.abs(head.x - tail.x) < 1, 'Reduced motion must center immediately');
  else assert(Math.hypot(head.x - tail.x, head.y - tail.y) > 8 && result.centers.length > 3, `The camera must travel across several frames: ${JSON.stringify({ head, tail, frames: result.centers.length })}`);
  assert.equal(await network.locator('[data-fb-graph-drawer]:visible').count(), 0);

  if (reducedMotion) {
    await canvas.evaluate(graphFrame, 8);
    const frames = await canvas.evaluate(element => element.focusPaint.frames);
    assert(frames.every(frame => !frame.pulse), 'Reduced motion must skip the travelling light');
  } else {
    await page.waitForFunction(element => {
      const frames = element.focusPaint.frames;
      return frames.some(frame => frame.pulse) && !frames.at(-1)?.pulse;
    }, await canvas.elementHandle());
    const frames = await canvas.evaluate(element => element.focusPaint.frames);
    const pulses = frames.filter(frame => frame.pulse);
    const settled = frames.at(-1);
    const backgrounds = frames.filter(frame => frame.background > 0.12 && frame.background < 0.98);
    assert(backgrounds.length > 2 && backgrounds[0].background > backgrounds.at(-1).background + 0.1,
      'The background must fade progressively during flight');
    assert(pulses.length > 2 && pulses.every(frame => frame.pulse.edges === 1),
      'The pulse must follow only the leaf’s direct edge');
    assert(pulses.every(frame => frame.camera.every((value, index) => Math.abs(value - settled.camera[index]) < 0.01)),
      'The pulse must wait until the camera settles');
    assert(pulses.at(-1).pulse.distance > pulses[0].pulse.distance + 5,
      'Light must travel out from the selected node');
    assert.equal(frames.lastIndexOf(pulses.at(-1)) - frames.indexOf(pulses[0]) + 1, pulses.length,
      'The light must form a single continuous burst');
    const still = await canvas.evaluate(graphFrame);
    assert(await canvas.evaluate(graphFrame, 8) === still, 'The focus must return to a still frame');
  }

  await canvas.press('Escape');
  await dock.waitFor({ state: 'hidden' });
  assert.equal(await network.isVisible(), true, 'Escape first returns to overview');
  if (bounds.width === 1440 && bounds.height === 844) {
    await canvas.evaluate(element => { element.focusPaint = { edges: 0, centers: [], frames: [] }; });
    await launch.press('Enter');
    await dock.waitFor();
    await canvas.press('ArrowRight');
    await canvas.evaluate(graphFrame, 42);
    assert(await canvas.evaluate(element => element.focusPaint.frames.every(frame => !frame.pulse)),
      'Manual pan must cancel a pending pulse');
    await canvas.press('Escape');
    await dock.waitFor({ state: 'hidden' });
  }
  await search.fill('');
  await exitWorkspace.hover();
  await canvas.evaluate(element => element.removeFocusProbe());
}

checkFocusEdgeGeometry();

const server = await createServer({
  cacheDir: "node_modules/.vite-contacts-smoke",
  server: { host: "127.0.0.1", port: smokePort(process.env.CONTACTS_PORT), strictPort: true, hmr: false, watch: null },
  plugins: [contactsFixture],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
const viewports = [[320,844],[390,844],[768,844],[820,844],[1024,844],[1440,844],[1920,844],[1440,400],[390,400]];
try {
  if (!process.argv.includes("--review-only")) for (const [width, height] of [[390, 400], [1440, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.route('**/api/**', route => { failures.push(route.request().url()); return route.abort(); });
    await page.addInitScript(() => {
      window.ownerLinkEndpoints = null;
      const { beginPath, lineTo, stroke } = CanvasRenderingContext2D.prototype;
      const lines = new WeakMap();
      CanvasRenderingContext2D.prototype.beginPath = function () {
        lines.set(this, []);
        return beginPath.call(this);
      };
      CanvasRenderingContext2D.prototype.lineTo = function (...args) {
        lines.get(this)?.push(args);
        return lineTo.apply(this, args);
      };
      CanvasRenderingContext2D.prototype.stroke = function (...args) {
        const endpoints = lines.get(this);
        if (this.canvas.classList.contains('fb-graph__canvas') && endpoints?.length === 88) window.ownerLinkEndpoints = endpoints;
        return stroke.apply(this, args);
      };
    });
    await page.goto(`${origin}/__contacts-feed`);
    await page.evaluate(() => {
      window.feedTest.ownerGraph = true;
      window.feedTest.setGraphAccess(true);
    });
    await page.getByRole('button', { name: 'Открыть граф контактов', exact: true }).click();
    const network = page.getByRole('region', { name: 'Граф контактов', exact: true });
    await network.locator('canvas.fb-graph__canvas').waitFor();
    assert.equal(await network.getByRole('button', { name: /^Без связей/ }).count(), 0);
    const search = network.getByRole('searchbox');
    await search.fill('Контакт 000');
    await network.getByRole('button', { name: 'Приблизить найденного участника' }).click();
    await page.waitForFunction(() => window.ownerLinkEndpoints);
    const innerContacts = await page.evaluate(() => {
      const points = window.ownerLinkEndpoints;
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      return points.filter(([x, y]) => Math.hypot(
        (2 * x - minX - maxX) / (maxX - minX), (2 * y - minY - maxY) / (maxY - minY),
      ) < 0.28).length;
    });
    assert(innerContacts >= 5, "Contacts without Facebook edges must fill the interior of the graph");
    await network.getByRole('button', { name: 'Открыть карточку «Контакт 000»' }).click();
    const participantCard = name => page.locator('[data-fb-graph-drawer]').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const owner = participantCard('Контакт 000');
    await owner.getByRole('button', { name: 'Контакты · 89', exact: true }).click();
    await owner.getByRole('heading', { name: 'Мои контакты', exact: true }).waitFor();
    await owner.getByRole('button', { name: 'Показать ещё контакты' }).scrollIntoViewIfNeeded();
    await owner.getByRole('button', { name: 'Контакт 089', exact: true }).click();
    const other = participantCard('Контакт 089');
    await other.getByRole('button', { name: 'Друзья · 0', exact: true }).click();
    await other.getByRole('button', { name: 'Добавить связь', exact: true }).click();
    const target = other.getByRole('searchbox', { name: 'Найти участника для связи' });
    await target.fill('Контакт 089');
    await other.getByText('Нет подходящих участников', { exact: true }).waitFor();
    await target.fill('Контакт 088');
    await other.getByRole('button', { name: 'Контакт 088', exact: true }).click();
    await page.evaluate(() => { window.feedTest.failManualLink = true; });
    await other.getByRole('button', { name: 'Сохранить связь', exact: true }).click();
    await other.getByRole('alert').filter({ hasText: 'Не удалось сохранить связь' }).waitFor();
    await page.evaluate(() => { window.feedTest.failManualLink = false; });
    await other.getByRole('button', { name: 'Сохранить связь', exact: true }).click();
    await other.getByRole('button', { name: 'Связи · 1', exact: true }).waitFor();
    await other.getByRole('button', { name: 'Контакт 088 Ручная связь' }).click();
    const linked = participantCard('Контакт 088');
    await linked.getByRole('button', { name: 'Связи · 1', exact: true }).click();
    await linked.getByRole('button', { name: 'Контакт 089 Ручная связь' }).waitFor();
    await page.reload();
    await page.evaluate(() => {
      window.feedTest.ownerGraph = true;
      window.feedTest.setGraphAccess(true);
    });
    await page.getByRole('button', { name: 'Открыть граф контактов', exact: true }).click();
    await search.fill('Контакт 089');
    await search.press('Enter');
    await other.getByRole('button', { name: 'Связи · 1', exact: true }).click();
    await other.getByRole('button', { name: 'Контакт 088 Ручная связь' }).waitFor();
    assert.deepEqual(failures, []);
    await page.close();
    console.log(`PASS ${width}×${height}: owner contacts, manual link creation, retry, reverse lookup and reload`);
  }
  if (!process.argv.includes("--review-only")) for (const [width, height] of viewports) {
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
    const rail = page.getByRole('navigation', { name: 'Разделы сферы «Карьера»' });
    const friendNetwork = rail.getByRole('button', { name: 'Открыть граф контактов', exact: true });
    await friendNetwork.waitFor();
    assert.equal(await friendNetwork.count(), 1);
    assert.equal(await page.getByRole('group', { name: 'Вид контактов' }).count(), 0);
    const exportContacts = rail.getByRole('button', { name: 'Скачать контакты и граф', exact: true });
    assert.equal(await exportContacts.count(), 1);
    assert.deepEqual(await exportContacts.evaluate(button => [button.offsetWidth, button.offsetHeight]), [48, 48]);
    if (width === 320 || (width === 1440 && height === 844)) {
      const search = page.getByRole('searchbox', { name: 'Поиск по контактам', exact: true });
      await search.fill('Контакт 000');
      await page.waitForFunction(() => document.querySelectorAll('.contact-card').length === 1);
      if (width === 320) {
        await page.evaluate(() => { window.feedTest.failExport = true; });
        await exportContacts.click();
        const error = page.locator('[data-sonner-toast]').filter({ hasText: 'Не удалось выгрузить контакты' });
        await error.waitFor();
        await error.getByRole('button', { name: 'Close toast' }).click();
        await page.evaluate(() => { window.feedTest.failExport = false; });
      }
      const downloadPromise = page.waitForEvent('download');
      await exportContacts.click();
      const download = await downloadPromise;
      assert.equal(download.suggestedFilename(), 'rollapp-contacts.json');
      const snapshot = JSON.parse(await readFile(await download.path(), 'utf8'));
      assert.equal(snapshot.format, 'rollapp-contacts-export');
      assert.equal(snapshot.contacts.length, 145, 'Export must include unloaded and filtered-out cards');
      assert.equal(snapshot.contacts[0].notes, 'Приватная заметка');
      assert.equal(snapshot.graph.nodes.length, 145);
      assert.deepEqual(snapshot.graph.links, [{ source: '0', target: '1' }]);
      await search.fill('');
      await page.waitForFunction(() => document.querySelectorAll('.contact-card').length >= 48);
    }
    assert.deepEqual(await friendNetwork.evaluate(button => {
      const icon = button.querySelector('svg');
      const style = getComputedStyle(button);
      return [button.offsetWidth, button.offsetHeight, icon.getBoundingClientRect().width, style.borderRadius, button.textContent.trim()];
    }), [48, 48, 20, '24px', '']);
    assert.equal(await page.evaluate(() => window.feedTest.graphRequests), 0);
    await page.evaluate(() => window.feedTest.setGraphAccess(true));
    await friendNetwork.waitFor();
    assert.equal(await friendNetwork.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(await page.evaluate(() => window.feedTest.graphRequests), 0);
    if (width === 320) await page.evaluate(() => { window.feedTest.failGraph = true; });
    await friendNetwork.click();
    if (width === 320) {
      await page.getByRole('alert').getByText('Не удалось прочитать сеть').waitFor();
      await page.evaluate(() => { window.feedTest.failGraph = false; });
      await page.getByRole('button', { name: 'Попробовать снова', exact: true }).click();
    }
    const network = page.getByRole('region', { name: 'Граф контактов', exact: true });
    const canvas = page.locator('canvas[aria-label^="Интерактивный граф контактов"]');
    await canvas.waitFor();
    assert.equal(await network.getByRole('heading', { name: 'Граф контактов', exact: true }).count(), 0);
    assert.equal(await network.getByText('3 участника · 2 связи', { exact: true }).count(), 0);
    const filterButton = network.getByRole('button', { name: /^Фильтры(?: · \d)?$/ });
    assert.equal((await filterButton.boundingBox()).height, 48);
    await filterButton.click();
    const filters = page.getByRole('group', { name: 'Фильтры контактов', exact: true });
    await filters.waitFor();
    const filterBounds = await filters.boundingBox();
    assert(filterBounds.x >= 0 && filterBounds.x + filterBounds.width <= width);
    assert(filterBounds.y >= 0 && filterBounds.y + filterBounds.height <= height);
    await filters.getByRole('combobox', { name: 'Компания' }).click();
    await page.getByRole('option', { name: 'Граф Студия · 2', exact: true }).click();
    await canvas.evaluate(graphFrame);
    assert.equal((await canvas.evaluate(graphNodeCentres, true)).length, 2, 'Company filtering must leave only the two connected participants');
    await filters.getByRole('combobox', { name: 'Категория' }).click();
    await page.getByRole('option', { name: 'Дизайн · 2', exact: true }).click();
    await canvas.evaluate(graphFrame);
    assert.equal((await canvas.evaluate(graphNodeCentres, true)).length, 1, 'A single filtered participant must remain on the canvas');
    const isolatedRegion = network.getByRole('region', { name: 'Участники без связей', exact: true });
    assert.equal(await isolatedRegion.count(), 0);
    const favoriteFilter = filters.getByRole('button', { name: 'Избранные · 2', exact: true });
    await favoriteFilter.click();
    await network.getByText('Участники не найдены', { exact: true }).waitFor();
    assert.equal(await filterButton.innerText(), 'Фильтры · 3');
    const resetFilters = filters.getByRole('button', { name: 'Сбросить', exact: true });
    await resetFilters.click();
    await canvas.waitFor();
    await favoriteFilter.click();
    await canvas.evaluate(graphFrame);
    assert.equal((await canvas.evaluate(graphNodeCentres, true)).length, 2, 'Favorites with no mutual edges must both remain on the canvas');
    assert.equal(await isolatedRegion.count(), 0);
    await resetFilters.click();
    await canvas.waitFor();
    assert.equal(await filterButton.innerText(), 'Фильтры');
    await page.keyboard.press('Escape');
    await filters.waitFor({ state: 'hidden' });
    await canvas.waitFor();
    const bounds = await canvas.boundingBox();
    assert.deepEqual([bounds.x, bounds.y, bounds.width, bounds.height], [0, 0, width, height], 'Graph must reach every viewport edge');
    const exitWorkspace = network.getByRole('button', { name: 'Вернуться к контактам', exact: true });
    assert.equal(await exitWorkspace.count(), 1);
    assert.equal(await network.locator('.fb-graph__header').getByRole('button', { name: 'Вернуться к контактам' }).count(), 0);
    const backBounds = await exitWorkspace.boundingBox();
    assert.deepEqual([backBounds.width, backBounds.height], [48, 48]);
    assert.deepEqual(await exitWorkspace.evaluate(element => {
      const style = getComputedStyle(element);
      return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
    }), ['24px', '24px', '24px', '24px']);
    assert.equal(await exitWorkspace.innerText(), '');
    assert.equal(await network.locator('[aria-label="Вернуться к контактам"]').count(), 1);
    const arrow = await exitWorkspace.locator('svg').boundingBox();
    assert.deepEqual([arrow.width, arrow.height], [20, 20]);
    const searchBounds = await network.locator('.fb-graph__search').boundingBox();
    const filterTriggerBounds = await filterButton.boundingBox();
    assert.equal(searchBounds.x, backBounds.x, 'Search and return must align to the left inset');
    assert(searchBounds.x + searchBounds.width < filterTriggerBounds.x, 'Filters must fit to the right of search');
    assert(filterTriggerBounds.x + filterTriggerBounds.width <= width);
    assert(searchBounds.y + searchBounds.height < backBounds.y);
    const controls = network.getByRole('group', { name: 'Масштаб графа' });
    for (const button of await controls.getByRole('button').all()) {
      const size = await button.boundingBox();
      assert.deepEqual([size.width, size.height], [48, 48]);
      assert(size.x >= bounds.x && size.x + size.width <= bounds.x + bounds.width);
    }
    assert.equal(await network.getByRole('button', { name: 'Оживить граф', exact: true }).count(), 0);
    assert.equal(await controls.getByRole('button').count(), 3);
    const zoomBounds = await controls.boundingBox();
    const railBounds = await network.locator('.fb-graph__actions').boundingBox();
    assert.equal(zoomBounds.height, 48);
    assert.equal(railBounds.height, 48);
    assert.equal(zoomBounds.x + zoomBounds.width, railBounds.x + railBounds.width);
    assert.equal(backBounds.x, railBounds.x);
    assert.equal(backBounds.y, zoomBounds.y);
    assert(backBounds.x + backBounds.width + 8 <= zoomBounds.x);
    await exitWorkspace.hover();
    const still = await canvas.evaluate(graphFrame);
    const stableCenters = await canvas.evaluate(graphNodeCentres);
    const stableGrid = await canvas.evaluate(element => element.parentElement.style.backgroundPosition);
    assert.equal(stableCenters.length, 3, 'All nodes must paint with a shared color');
    const hoveredCenter = stableCenters[2];
    await page.mouse.move(hoveredCenter.x, hoveredCenter.y);
    const tip = network.locator('.fb-graph__tooltip');
    await tip.getByText('Друг из примера', { exact: true }).waitFor();
    const label = await tip.boundingBox();
    assert(label.x >= 0 && label.x + label.width <= width && label.y >= 0 && label.y + label.height <= height);
    assert(label.x <= hoveredCenter.x && label.x + label.width >= hoveredCenter.x);
    const distance = Math.max(hoveredCenter.y - label.y - label.height, label.y - hoveredCenter.y);
    assert(distance > 0 && distance < 80, 'The name must sit next to the hovered dot');
    await exitWorkspace.hover();
    await tip.waitFor({ state: 'hidden' });
    await canvas.evaluate(graphFrame, 12);
    assert.deepEqual(await canvas.evaluate(graphNodeCentres), stableCenters, 'Graph positions changed at rest');
    assert.equal(await canvas.evaluate(element => element.parentElement.style.backgroundPosition), stableGrid, 'The viewport changed at rest');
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
    if (width === 1440 && height === 844) await checkGraphMood(page, canvas);
    await checkGraphDrag(page, canvas, exitWorkspace, {
      touch: width === 390 && height === 844,
      reducedMotion: width === 820,
      checkEscape: width === 1440 && height === 844,
    });
    await controls.getByRole('button', { name: 'Показать весь граф' }).click();
    if (width === 1440 && height === 844) {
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
    await checkGraphFocus(page, canvas, network, exitWorkspace, width === 820);
    const native = width < 768;
    const participantCard = name => page.locator('[data-fb-graph-drawer]').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const switchToFriends = card => card.getByRole('button', { name: /^Друзья · /u }).click();
    const closeParticipant = card => (native ? page.locator('[data-mobile-form-page]:visible') : card).getByRole('button', { name: native ? 'Назад' : 'Закрыть карточку', exact: true }).click();
    const isNodeClickCheck = (width === 1440 && height === 844) || (width === 390 && height === 400);
    if (isNodeClickCheck) {
      await canvas.evaluate(graphFrame);
      const centers = await canvas.evaluate(graphNodeCentres, true);
      assert.equal(centers.length, 3);
      await canvas.click({ position: centers[2] });
      const focusCard = network.locator('[data-fb-focus-card]');
      const openContact = focusCard.getByRole('button', { name: 'Открыть карточку «Друг из примера»' });
      await openContact.waitFor();
      const selected = participantCard('Друг из примера');
      assert.equal(await selected.isVisible(), false, 'The first click must leave the focused graph visible');
      if (native) await openContact.getByText('Друг из примера', { exact: true }).click();
      else await openContact.press('Enter');
      const companyField = selected.getByRole('combobox', { name: 'Компания' });
      await companyField.waitFor();
      assert.equal(await companyField.inputValue(), 'Компания');
      assert.equal(await selected.getByLabel('Имя', { exact: true }).inputValue(), 'Контакт 000');
      const originalBadge = selected.getByText('Из контактов', { exact: true });
      await originalBadge.waitFor();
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
      const saved = page.locator('[data-sonner-toast]').filter({ hasText: 'Контакт обновлён' });
      await saved.waitFor();
      assert(await originalBadge.isVisible(), 'Editing a contact keeps its original roster marker');
      // The mobile toast overlaps the next drawer's Back action on short screens.
      await saved.getByRole('button', { name: 'Close toast' }).click();
      await saved.waitFor({ state: 'hidden' });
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
    assert.equal(await friendDrawer.getByText('Из контактов', { exact: true }).count(), 0);
    if (isNodeClickCheck) {
      await friendDrawer.getByLabel('Заметки', { exact: true }).fill('Новый контакт из графа');
      await friendDrawer.getByRole('button', { name: 'Добавить контакт', exact: true }).click();
      await friendDrawer.getByRole('button', { name: 'Сохранить', exact: true }).waitFor();
      await dismissGraphSaveToast(page, 'Контакт добавлен');
      assert.equal(await friendDrawer.getByText('Из контактов', { exact: true }).count(), 0);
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
    else if (width === 390) await exitWorkspace.press('Enter');
    else await exitWorkspace.click();
    await canvas.waitFor({ state: 'detached' });
    await page.locator('.contact-card').first().waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Открыть граф контактов');
    await friendNetwork.click();
    assert.equal(await search.inputValue(), 'из примера');
    assert.equal(await page.evaluate(() => window.feedTest.graphRequests), width === 320 ? 2 : 1);
    await search.press('Enter');
    await switchToFriends(drawer);
    await friendRow.click();
    await friendDrawer.waitFor();
    if (isNodeClickCheck) assert.equal(await friendDrawer.getByLabel('Заметки', { exact: true }).inputValue(), 'Новый контакт из графа');
    const removeFromGraph = friendDrawer.getByRole('button', { name: 'Удалить из графа', exact: true });
    assert.deepEqual(await removeFromGraph.evaluate(element => {
      const css = getComputedStyle(element);
      return [css.width, css.height, css.borderRadius];
    }), ['48px', '48px', '24px']);
    const removal = page.getByRole('alertdialog', { name: 'Удалить «Другой участник» из графа?' });
    await removeFromGraph.click();
    await removal.getByRole('button', { name: 'Отмена' }).click();
    await removal.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.feedTest.graphRemovals || 0), 0);
    await page.evaluate(() => { window.feedTest.failGraphRemoval = true; });
    await removeFromGraph.click();
    const confirmRemoval = removal.getByRole('button', { name: 'Удалить из графа', exact: true });
    await confirmRemoval.click();
    await removal.getByRole('alert').getByText('Не удалось удалить участника').waitFor();
    assert.equal(await page.evaluate(() => window.feedTest.graphRemovals), 1);
    await page.evaluate(() => { window.feedTest.failGraphRemoval = false; });
    await confirmRemoval.click();
    await friendDrawer.waitFor({ state: 'hidden' });
    await search.fill('Другой участник');
    await network.getByRole('status').getByText('Ничего не найдено').waitFor();
    await search.fill('из примера');
    await search.press('Enter');
    await switchToFriends(drawer);
    await drawer.getByText('1 друг', { exact: true }).waitFor();
    await drawer.getByRole('button', { name: 'Третий участник', exact: true }).waitFor();
    assert.equal(await friendRow.count(), 0);
    await page.evaluate(() => window.feedTest.setGraphAccess(false));
    await friendDrawer.waitFor({ state: 'detached' });
    await drawer.waitFor({ state: 'detached' });
    await canvas.waitFor({ state: 'detached' });
    await page.locator('.contact-card').first().waitFor();
    if (isNodeClickCheck) {
      await page.evaluate(() => {
        const prototype = CanvasRenderingContext2D.prototype;
        const original = prototype.drawImage;
        const paints = { overview: {}, focus: {}, focusedDiameter: 0 };
        prototype.drawImage = function (image, ...args) {
          if (image instanceof HTMLImageElement && args.length === 8) {
            const [x, y, width, height] = args.slice(4);
            const isFocus = this.canvas.classList.contains('fb-graph__canvas');
            const layer = isFocus ? paints.focus : paints.overview;
            if (isFocus) paints.focusedDiameter = width * this.getTransform().a * this.canvas.clientWidth / this.canvas.width;
            if (image.src.endsWith('#focus-avatar')) paints.avatarLookupLayer = isFocus ? 'focus' : 'overview';
            layer[`${x + width / 2},${y + height / 2}`] = [width, height];
          }
          return original.call(this, image, ...args);
        };
        window.feedTest.avatarPaints = paints;
        window.feedTest.restoreAvatarProbe = () => { prototype.drawImage = original; };
        window.feedTest.largeGraph = true;
        window.feedTest.setGraphAccess(true);
      });
      await friendNetwork.click();
      await page.waitForFunction(() => Object.keys(window.feedTest.avatarPaints.overview).length === 2);
      const overviewSizes = await page.evaluate(() => Object.values(window.feedTest.avatarPaints.overview));
      assert.deepEqual(overviewSizes[0], overviewSizes[1], 'Participants with 72 and 1 friend must have equal avatars in the overview');
      await search.fill('с длинным списком');
      await network.getByRole('status').getByText('Найдено 1 · Enter открывает карточку').waitFor();
      await network.getByRole('button', { name: 'Приблизить найденного участника' }).click();
      const previewAvatar = network.locator('[data-fb-focus-card] [data-slot="avatar-image"]');
      await previewAvatar.waitFor();
      assert(await previewAvatar.evaluate(image => image.naturalWidth > 0), 'The focused preview must show the participant photo');
      await page.waitForFunction(() => Object.keys(window.feedTest.avatarPaints.focus).length === 2);
      const focusSizes = await page.evaluate(() => Object.values(window.feedTest.avatarPaints.focus));
      assert.deepEqual(focusSizes, overviewSizes, 'Focusing on the connected participant must preserve both avatar sizes');
      await page.waitForFunction(() => window.feedTest.avatarPaints.focusedDiameter >= 31.5);
      assert.equal(await page.evaluate(() => window.feedTest.avatarPaints.avatarLookupLayer), undefined);
      await search.fill('Связь 70');
      await network.getByRole('button', { name: 'Приблизить найденного участника' }).click();
      await page.waitForFunction(() => window.feedTest.avatarPaints.avatarLookupLayer === 'focus');
      await previewAvatar.waitFor();
      assert.match(await previewAvatar.getAttribute('src'), /#focus-avatar$/u);
      await page.evaluate(() => window.feedTest.restoreAvatarProbe());
      await search.fill('с длинным списком');
      await network.getByRole('button', { name: 'Приблизить найденного участника' }).click();
      await previewAvatar.click();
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
      await search.fill('Контакт 134');
      await network.getByRole('status').getByText('Найдено 1 · Enter открывает карточку').waitFor();
      assert.equal(await network.getByRole('button', { name: 'Приблизить найденного участника' }).count(), 0);
      const openIsolated = network.getByRole('button', { name: 'Без связей · 1', exact: true });
      await openIsolated.click();
      const isolatedList = network.getByRole('region', { name: 'Участники без связей', exact: true });
      await isolatedList.waitFor();
      await canvas.waitFor({ state: 'detached' });
      const filteredSearch = network.getByRole('searchbox', { name: 'Найти участника без связей' });
      assert.equal(await filteredSearch.inputValue(), 'Контакт 134');
      await filteredSearch.fill('нет такого имени');
      await isolatedList.getByText('Ничего не найдено', { exact: true }).waitFor();
      await filteredSearch.fill('Контакт 134');
      await isolatedList.getByRole('button', { name: 'Контакт 134', exact: true }).click();
      const isolatedCard = participantCard('Контакт 134');
      await isolatedCard.getByLabel('Компания', { exact: true }).waitFor();
      assert.equal(await isolatedCard.getByLabel('Компания', { exact: true }).inputValue(), 'Северная звезда');
      assert.equal(await isolatedCard.getByRole('button', { name: 'Удалить из графа', exact: true }).count(), 0);
      await closeParticipant(isolatedCard);
      await isolatedCard.waitFor({ state: 'hidden' });
      await network.getByRole('button', { name: 'К графу', exact: true }).click();
      await canvas.waitFor();
      await search.press('Enter');
      const emptyDrawer = participantCard('Контакт 134');
      await switchToFriends(emptyDrawer);
      await emptyDrawer.getByText('У этого участника нет друзей в графе.').waitFor();
      assert.equal(await emptyDrawer.getByRole('list').count(), 0);
      await closeParticipant(emptyDrawer);
      await emptyDrawer.waitFor({ state: 'hidden' });
      await openIsolated.click();
      await isolatedList.waitFor();
      await filterButton.click();
      await filters.getByRole('combobox', { name: 'Компания' }).click();
      await page.getByRole('option', { name: 'Северная звезда · 1', exact: true }).click();
      await canvas.waitFor();
      assert.equal(await isolatedList.count(), 0, 'Applying a filter from the list must return to the canvas');
      await page.keyboard.press('Escape');
      await filters.waitFor({ state: 'hidden' });
      await network.getByRole('button', { name: 'Приблизить найденного участника' }).waitFor();
      await search.press('Enter');
      await emptyDrawer.waitFor();
    }
    assert.deepEqual(apiRequests, []);
    await page.close();
    console.log(`PASS ${width}×${height}: private fullscreen Facebook network, free pan, zoom, friend navigation, drawer focus and access revocation`);
  }
  for (const [width, height] of viewports) {
    const errors = [];
    const newContactsPage = async () => {
      const page = await browser.newPage({ viewport: { width, height } });
      page.setDefaultNavigationTimeout(90000);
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
    const contactGrid = await page.locator('.contacts-grid').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    assert.equal(contactGrid, width < 768 ? 1 : width <= 1080 ? 3 : 4);
    assert.equal(await page.getByRole('region', { name: 'Близость контактов' }).count(), 0);
    assert.equal(await page.getByRole('switch', { name: /^Определять мою геопозицию/ }).count(), 0);
    assert.equal(await page.locator('[aria-label^="Расстояние до "]').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.feedTest.friendMapRequests), []);
    await page.evaluate(() => document.fonts.ready);
    if (process.argv.includes('--review-only')) {
      page.setDefaultTimeout(5000);
      await page.getByText('Ревизия', {exact:true}).click();
      const dialog = page.getByRole('dialog');
      const name = n => dialog.getByText('Контакт ' + String(n).padStart(3,'0'), {exact:true});
      await name(0).waitFor();
      const box = await name(0).boundingBox();
      const x = box.x + box.width / 2;
      await page.mouse.move(x, box.y + 5);
      await page.mouse.down();
      await page.mouse.move(x - 90, box.y + 5, {steps:5});
      await page.mouse.up();
      await name(1).waitFor();
      await dialog.getByText('Отменить удаление').click();
      await name(0).waitFor();
      await page.keyboard.press('ArrowRight');
      await name(1).waitFor();
      if (width === 390 && height === 844) {
        await page.keyboard.press('ArrowLeft');
        await name(2).waitFor();
        for (let n = 2; n < 48; n++) await page.keyboard.press('ArrowRight');
        await name(48).waitFor({timeout:9000});
        await dialog.getByLabel('Закрыть ревизию').click();
        await page.locator('.contact-card').nth(1).getByText('Контакт 002', {exact:true}).waitFor();
      }
      assert.deepEqual(errors, []);
      console.log('PASS',width,height);
      await page.close();
      continue;
    }
    if ((width === 390 || width === 1440) && height === 844) {
      const originalCard = page.locator('.contact-card').first();
      const otherCard = page.locator('.contact-card').nth(1);
      assert.equal(await originalCard.locator('[data-contact-marking]').innerText(), 'Золотой');
      assert.equal(await otherCard.locator('[data-contact-marking]').count(), 0);
      const drawer = page.locator('.contact-detail-drawer:visible');
      const select = drawer.locator('.contact-detail__identity').getByRole('combobox', { name: 'Маркировка', exact: true });
      const close = () => page.getByRole('button', { name: width < 768 ? 'Назад' : 'Закрыть карточку контакта', exact: true }).click();
      const mark = async (label) => {
        await select.click();
        await page.getByRole('option', { name: label, exact: true }).click();
        await drawer.getByRole('button', { name: 'Сохранить', exact: true }).click();
        await dismissGraphSaveToast(page, 'Контакт обновлён');
      };
      await originalCard.getByRole('button', { name: 'Открыть контакт Контакт 000', exact: true }).click();
      await select.getByText('Золотой', { exact: true }).waitFor();
      await mark('Серебряный');
      assert.equal(await drawer.getByLabel('Статус', { exact: true }).inputValue(), 'В работе');
      await close();
      await originalCard.locator('[data-contact-marking="silver"]').waitFor();
      await originalCard.getByRole('button', { name: 'Открыть контакт Контакт 000', exact: true }).click();
      await select.getByText('Серебряный', { exact: true }).waitFor();
      await mark('Без отметки');
      await close();
      await originalCard.locator('[data-contact-marking]').waitFor({ state: 'detached' });
      await otherCard.getByRole('button', { name: 'Открыть контакт Контакт 001', exact: true }).click();
      await select.getByText('Без отметки', { exact: true }).waitFor();
      await mark('Бронзовый');
      await close();
      await otherCard.locator('[data-contact-marking="bronze"]').waitFor();
    }
    {
      const openGraph = page.getByRole('navigation', { name: 'Разделы сферы «Карьера»' })
        .getByRole('button', { name: 'Открыть граф контактов', exact: true });
      const graph = page.getByRole('region', { name: 'Граф контактов' });
      await openGraph.click();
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
      await graph.getByRole('button', { name: 'Вернуться к контактам', exact: true }).click();
      await page.locator('.contact-card').first().waitFor();
      assert(await openGraph.evaluate(element => element === document.activeElement));
      await openGraph.click();
      assert.equal(await search.inputValue(), '134');
      await graph.getByRole('button', { name: 'Вернуться к контактам', exact: true }).click();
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
    const cardMenu = await openCardMenu(page, ownerCard);
    assert.deepEqual(await cardMenu.getByRole('menuitem').allTextContents(), [
      'Скопировать ссылку', 'Сохранить контакт', 'Скачать данные профиля (JSON)',
    ]);
    await page.keyboard.press('Escape');
    await cardMenu.waitFor({ state: 'hidden' });
    assert((await qrImage.getAttribute('src')).startsWith('data:image/png;base64,'));
    await qrImage.evaluate(image => image.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const body = ownerCard.locator('[data-contact-card-body]');
    assert(await body.evaluate((element) => element.scrollWidth <= element.clientWidth), 'Card body horizontal overflow');
    const closeButton = ownerCard.getByRole('button', { name: 'Назад', exact: true });
    const footer = ownerCard.locator('[aria-label="Действия с визиткой"]');
    const shareButton = footer.getByRole('button', { name: 'Поделиться ссылкой', exact: true });
    assert.equal(await ownerCard.getByRole('button', { name: 'Сохранить контакт', exact: true }).count(), 0);
    assert.equal(await body.getByRole('button', { name: 'Поделиться ссылкой', exact: true }).count(), 0);
    assert.equal(await body.getByRole('link', { name: profileAddress, exact: true }).getAttribute('href'), profileUrl);
    assert(await shareButton.evaluate(button => {
      const label = [...button.children].find(element => element.getClientRects().length > 0);
      const text = label.getBoundingClientRect();
      const control = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return text.left >= control.left + parseFloat(style.paddingLeft) - 1 &&
        text.right <= control.right - parseFloat(style.paddingRight) + 1;
    }), 'Share label must fit in the primary footer action');
    const closeBounds = await closeButton.boundingBox();
    assert.equal(Math.round(closeBounds.width), 48);
    const shareBounds = await shareButton.boundingBox();
    const moreBounds = await footer.getByRole('button', { name: 'Ещё действия с визиткой', exact: true }).boundingBox();
    assert.equal(moreBounds.width, 48);
    assert.equal(moreBounds.y, shareBounds.y);
    assert(Math.abs(moreBounds.x - shareBounds.x - shareBounds.width - 8) < 1);
    const bodyBounds = await body.boundingBox();
    const qrBounds = await qrImage.boundingBox();
    let scrollTop;
    if (mobile) {
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await body.evaluate(el => getComputedStyle(el).overflowY), 'visible');
      assert(qrBounds.y >= 0 && qrBounds.y + qrBounds.height <= shareBounds.y + 1);
      assert.equal(closeBounds.y, shareBounds.y);
      scrollTop = await page.evaluate(() => {
        scrollTo({ top: document.scrollingElement.scrollHeight, behavior: 'instant' });
        return scrollY;
      });
      const bottom = await body.boundingBox();
      assert(bottom.y + bottom.height <= shareBounds.y + 1);
    } else {
      const bounds = await ownerCard.boundingBox();
      assert.equal(await ownerCard.getAttribute('data-swipe-direction'), 'right');
      assert(Math.abs(bounds.x + bounds.width - width) <= 1 && bounds.y <= 1 && Math.abs(bounds.height - height) <= 1);
      assert(qrBounds.y >= bodyBounds.y - 1 && qrBounds.y + qrBounds.height <= bodyBounds.y + bodyBounds.height + 1);
      assert(closeBounds.y + closeBounds.height <= bodyBounds.y && shareBounds.y >= bodyBounds.y + bodyBounds.height);
      scrollTop = await body.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return element.scrollTop;
      });
    }
    if (height === 400) assert(scrollTop > 0, 'Card body must scroll in a short viewport');
    assert.deepEqual(await closeButton.boundingBox(), closeBounds, 'Close moved with the body');
    assert.deepEqual(await shareButton.boundingBox(), shareBounds, 'Share action moved with the body');
    for (const button of await ownerCard.locator('[data-control-bar] button').all()) {
      assert.equal(Math.round((await button.boundingBox()).height), 48);
      assert.deepEqual(await button.evaluate((element) => { const css = getComputedStyle(element); return [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius]; }), ['24px','24px','24px','24px']);
    }
    await saveContactFromMenu(page, await openCardMenu(page, ownerCard));
    const jsonWait = page.waitForEvent('download');
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скачать данные профиля (JSON)', exact: true }).click();
    const json = await jsonWait;
    const jsonText = await readFile(await json.path(), 'utf8');
    const card = JSON.parse(jsonText);
    assert.deepEqual(Object.keys(card), ['format','version','name','username','url']);
    assert.equal(card.url, profileUrl);
    assert.doesNotMatch(jsonText, /PRIVATE|private@example/);
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скопировать ссылку', exact: true }).click();
    assert.equal(await page.evaluate(() => window.cardTest.copied), profileUrl);
    await page.evaluate(() => { window.cardTest.failCopy = true; });
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скопировать ссылку', exact: true }).click();
    await ownerCard.getByRole('alert').waitFor();
    await page.evaluate(() => { window.cardTest.failCopy = false; });
    await (await openCardMenu(page, ownerCard)).getByRole('menuitem', { name: 'Скопировать ссылку', exact: true }).click();
    assert.equal(await ownerCard.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate(() => window.cardTest.copied), profileUrl);
    await shareButton.press('Enter');
    assert.equal(await ownerCard.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate(() => window.cardTest.shares[0].url), profileUrl);
    await page.evaluate(() => { window.cardTest.shareMode = 'cancel'; });
    await shareButton.click();
    assert.equal(await ownerCard.getByRole('alert').count(), 0);
    assert.equal(await page.evaluate(() => window.cardTest.shares.length), 2, 'Native Share cancellation was not exercised');
    await page.evaluate(() => { Object.defineProperty(navigator, 'share', { configurable: true, value: undefined }); window.cardTest.copied = ''; });
    await shareButton.click();
    assert.equal(await page.evaluate(() => window.cardTest.copied), profileUrl, 'Share fallback did not copy the profile');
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
    const dialog = width < 768 ? page.locator('[data-mobile-form-page]:visible') : page.getByRole('dialog', { name: 'Цифровая визитка' });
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
    assert.equal(await dialog.getByRole('link', { name: profileAddress, exact: true }).getAttribute('href'), profileUrl);
    assert.equal(await dialog.locator('[aria-label="Действия с визиткой"]').getByRole('button', { name: 'Поделиться ссылкой', exact: true }).count(), 1);
    const guestMenu = await openCardMenu(page, dialog);
    assert.deepEqual(await guestMenu.getByRole('menuitem').allTextContents(), [
      'Скопировать ссылку', 'Сохранить контакт', 'Скачать данные профиля (JSON)',
    ]);
    await saveContactFromMenu(page, guestMenu);
    await guestMenu.waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: width < 768 ? 'Назад' : 'Закрыть визитку', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert(await visitorCard.evaluate((element) => document.activeElement === element));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Public profile horizontal overflow');
    // Also inspect the card in the light theme and a short viewport.
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await visitorCard.click();
    await dialog.getByRole('img').waitFor();
    await dialog.evaluate(async (element) => { await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => {}))); });
    await page.screenshot({ path: `/tmp/rollapp-contact-card-light-${width}-${height}.png` });
    if (width < 768) await page.goBack();
    else await page.mouse.click(8, height / 2);
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}×${height}: append, retry, end, favorite scroll/DOM, failure, filters, stale request, overflow; guest public card, light/dark`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
