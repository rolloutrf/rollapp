import { CreateMLCEngine } from '@mlc-ai/web-llm';
import { marketplaceCompletion } from './qwen-marketplace.js';

const model = 'Qwen2.5-0.5B-Instruct-q4f32_1-MLC';
const base = self.location.origin + '/api/messenger/assistant/qwen/v1/resolve/main/';
let engine;

self.onmessage = async ({ data: messages }) => {
  try {
    if (!engine) {
      if (!await self.navigator.gpu?.requestAdapter()) {
        self.postMessage({ error: 'Для локальной модели Qwen нужен браузер с поддержкой WebGPU.' });
        return;
      }
      engine = await CreateMLCEngine(model, {
        appConfig: {
          cacheBackend: 'indexeddb',
          model_list: [{
            model_id: model, model: base, model_lib: base + 'small.wasm',
            overrides: { context_window_size: 4096 },
          }],
        },
        initProgressCallback: ({ progress }) => self.postMessage({ progress: Math.round(progress * 100) }),
      });
    }
    self.postMessage({ generating: true });
    await engine.resetChat();
    const result = await engine.chat.completions.create(Array.isArray(messages) ? {
      messages: [{ role: 'system', content: 'Ты локальный помощник Rollapp. Отвечай кратко на языке пользователя. У тебя есть только текст чата. Нет доступа к аккаунту, планам и интернету. Не утверждай, что выполнил действия или сохранил данные.' }, ...messages],
      max_tokens: 512, temperature: 0,
    } : marketplaceCompletion(messages));
    const reply = result.choices[0].message.content?.trim();
    if (!reply) throw new Error('Empty reply');
    self.postMessage({ reply });
  } catch {
    self.postMessage({ error: 'Не удалось запустить Qwen или получить ответ на этом устройстве.' });
  }
};
