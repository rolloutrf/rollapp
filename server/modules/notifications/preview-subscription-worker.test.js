import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createPreviewSubscriptionWorker } from './preview-subscription-worker.js';

test('background subscription checks start from local enrollment and repeat without browser requests', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const directory = mkdtempSync(join(tmpdir(), 'rollapp-preview-subscriptions-'));
  const file = join(directory, 'owners.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const checked = [];
  const flush = async ids => { checked.push(ids); };
  const first = createPreviewSubscriptionWorker({ file, flush });
  first.start();
  assert(first.healthy());
  t.mock.timers.tick(60_000);
  assert.deepEqual(checked, []);
  first.setEnabled('owner', true);
  await first.stop();
  assert.deepEqual(checked, [['owner']]);

  const restarted = createPreviewSubscriptionWorker({ file, flush });
  assert.equal(restarted.enabled('owner'), true);
  assert.equal(restarted.enabled('another-account'), false);
  restarted.start();
  await setImmediate();
  t.mock.timers.tick(60_000);
  await setImmediate();
  assert.deepEqual(checked, [['owner'], ['owner'], ['owner']]);
  restarted.setEnabled('owner', false);
  t.mock.timers.tick(60_000);
  await restarted.stop();
  assert.equal(checked.length, 3);
  assert.equal(createPreviewSubscriptionWorker({ file, flush }).enabled('owner'), false);
});
