import { ASSISTANT_MESSAGE_LIMIT } from '../../../shared/modules/assistant/messenger-assistant.js';

// Keep complete turns and the full current question within a small context.
export function localMessages(messages) {
  let start = messages.length - 1;
  let length = messages[start].content.length;
  while (start >= 2) {
    length += messages[start - 2].content.length + messages[start - 1].content.length;
    if (length > 4000) break;
    start -= 2;
  }
  return messages.slice(start).map(({ role, content }) => ({ role, content }));
}

// One GPU owner per tab. Separate chats wait their turn, and cancellation
// only terminates the worker if that chat is currently using it.
export function createLocalQueue(createWorker) {
  let worker;
  let idle;
  let tail = Promise.resolve();
  function stop() {
    clearTimeout(idle);
    worker?.terminate();
    worker = null;
  }
  function run(messages, signal, status) {
    signal.throwIfAborted();
    clearTimeout(idle);
    worker ??= createWorker();
    return new Promise((resolve, reject) => {
      function cancel() { finish(signal.reason); }
      function finish(error, reply) {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        if (error) {
          stop();
          reject(error);
        } else {
          idle = setTimeout(stop, 60_000);
          resolve({ reply: reply.slice(0, ASSISTANT_MESSAGE_LIMIT), actions: [], local: true });
        }
      }
      const timeout = setTimeout(() => finish(new Error('Истекло время ожидания Qwen.')), 300_000);
      signal.addEventListener('abort', cancel, { once: true });
      worker.onerror = worker.onmessageerror = () => finish(new Error('Браузер не смог запустить Qwen.'));
      worker.onmessage = ({ data }) => {
        if (data.error) return finish(new Error(data.error));
        if (data.reply) return finish(null, data.reply);
        status(data.generating ? (Array.isArray(messages) ? 'Qwen готовит ответ на устройстве…' : 'Qwen подбирает предложения…')
          : 'Загрузка Qwen · ' + data.progress + '% · до 320 МБ');
      };
      status('Запускаю Qwen на устройстве. Первая загрузка до 320 МБ.');
      worker.postMessage(Array.isArray(messages) ? localMessages(messages) : messages);
    });
  }
  return (messages, signal, status) => {
    status('Ожидаю локальную модель Qwen…');
    const result = tail.then(() => run(messages, signal, status));
    tail = result.catch(() => {});
    return result;
  };
}

export const localReply = createLocalQueue(() => new Worker(new URL('./qwen-worker.js', import.meta.url), { type: 'module' }));

export async function assistantReply(post, body, signal, status, local = localReply) {
  try {
    return await post('/messenger/assistant/reply', body, { signal });
  } catch (error) {
    if (signal.aborted || error.payload?.localFallback !== true || body.noteId || body.noteTaskRevision) throw error;
    try {
      return await local(body.messages, signal, status);
    } catch (failure) {
      if (signal.aborted) throw signal.reason;
      throw new Error(error.message + ' ' + failure.message);
    }
  }
}
