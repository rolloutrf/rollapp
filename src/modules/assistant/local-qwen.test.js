import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantReply, createLocalQueue, localMessages } from './local-qwen.js';

const question = content => [{ role: 'user', content }];
const body = { messages: question('Привет'), includePlanning: true };
const tick = () => new Promise(resolve => setImmediate(resolve));

test('local inference requires explicit provider fallback, never overrides a valid cloud reply or cancellation', async () => {
  const signal = new AbortController().signal;
  const seen = [];
  const local = async messages => { seen.push(messages); return { reply: 'local' }; };
  const fallback = Object.assign(Error('failure'), { payload: { localFallback: true } });
  const fail = async () => { throw fallback; };
  const run = (post, data = body, owner = signal) => assistantReply(post, data, owner, () => {}, local);
  assert.deepEqual(await run(async () => ({ reply: 'cloud' })), { reply: 'cloud' });
  await assert.rejects(run(async () => { throw Error('No session'); }), /No session/);
  await assert.rejects(run(fail, body, AbortSignal.abort()));
  await assert.rejects(run(fail, { ...body, noteId: 'note' }));
  assert.equal(seen.length, 0);
  assert.deepEqual(await run(fail), { reply: 'local' });
  assert.deepEqual(seen, [body.messages]);
});

test('local context drops whole older turns and omits action metadata', () => {
  const messages = [
    ...question('a'.repeat(4000)), { role: 'assistant', content: 'b' },
    ...question('c'), { role: 'assistant', content: 'd', actions: ['private'] }, ...question('e'),
  ];
  assert.deepEqual(localMessages(messages), [...question('c'), { role: 'assistant', content: 'd' }, ...question('e')]);
});

test('parallel chats share a single worker without crossing replies or cancelling each other', async () => {
  const workers = [];
  const calls = [];
  const queue = createLocalQueue(() => {
    const worker = { postMessage: messages => calls.push(messages), terminate() { this.stopped = true; } };
    workers.push(worker);
    return worker;
  });
  const controllers = [0, 1, 2, 3].map(() => new AbortController());
  const send = i => queue(question(String(i)), controllers[i].signal, () => {});
  const first = send(0);
  const skipped = send(1);
  const third = send(2);
  controllers[1].abort();
  await tick();
  assert.deepEqual(calls, [question('0')]);
  workers[0].onmessage({ data: { reply: 'ok', actions: ['unsafe'] } });
  assert.deepEqual(await first, { reply: 'ok', actions: [], local: true });
  await assert.rejects(skipped, { name: 'AbortError' });
  await tick();
  assert.deepEqual(calls, [question('0'), question('2')]);
  assert.equal(workers.length, 1);
  controllers[2].abort();
  await assert.rejects(third, { name: 'AbortError' });
  assert.equal(workers[0].stopped, true);
  const last = send(3);
  await tick();
  workers[1].onmessage({ data: { error: 'WebGPU' } });
  await assert.rejects(last, /WebGPU/);
  assert.equal(workers[1].stopped, true);
});
