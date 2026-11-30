import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const checkIntervalMs = 60_000;

export function createPreviewSubscriptionWorker({ file, flush, onError = () => {} }) {
  let registered = new Set();
  try {
    const ids = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id)) {
      throw new Error('Invalid local subscription reminder settings');
    }
    registered = new Set(ids);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let timer;
  let pending;
  let lastCheck = 0;
  function check() {
    if (pending) return;
    if (!registered.size) {
      lastCheck = Date.now();
      return;
    }
    pending = flush([...registered])
      .then(() => { lastCheck = Date.now(); })
      .catch(onError)
      .finally(() => { pending = undefined; });
  }

  return {
    enabled: ownerId => registered.has(ownerId),
    setEnabled(ownerId, enabled) {
      if (registered.has(ownerId) === enabled) return;
      const next = new Set(registered);
      if (enabled) next.add(ownerId);
      else next.delete(ownerId);
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, JSON.stringify([...next]), { encoding: 'utf8', mode: 0o600 });
      renameSync(temporary, file);
      registered = next;
      if (timer && enabled) check();
    },
    start() {
      if (timer) return;
      timer = setInterval(check, checkIntervalMs);
      timer.unref();
      check();
    },
    healthy: () => Boolean(timer && lastCheck && Date.now() - lastCheck <= 3 * checkIntervalMs),
    stop() {
      clearInterval(timer);
      timer = undefined;
      return pending;
    },
  };
}
