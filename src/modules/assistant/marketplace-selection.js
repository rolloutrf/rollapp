import { catalogTitle, localCatalogQuery } from '../../../shared/modules/assistant/marketplace-query.js';
import { localReply } from './local-qwen.js';
import { refreshMarketplaceOffers } from './marketplace-offer-stream.js';
import { marketplaceOfferMatchesWish } from './marketplace-offers.js';

// Let the server finish persisting direct results before taking the GPU.
// Each stream keeps its own deadline, separate from a first model download.
export async function selectMarketplaceOffers(wish, {
  signal, onMessage, refresh = refreshMarketplaceOffers, infer = localReply,
}) {
  let fallback = false;
  let candidates = [];
  function handle({ event, data }) {
    signal.throwIfAborted();
    if (event === 'error') throw Object.assign(new Error(data.error || 'Не удалось обновить предложения'), { code: data.code });
    if (event === 'done') {
      candidates = (data.snapshot?.offers || []).filter(offer =>
        !offer.source && offer.url !== wish.url && marketplaceOfferMatchesWish(wish, offer)
      ).slice(0, 8);
    }
    onMessage({ event, data });
  }

  await refresh(wish.id, {
    signal,
    onMessage(message) {
      const { event, data } = message;
      if (data.localFallback === true && (event === 'error' || event === 'done')) {
        fallback = true;
        if (event === 'error') return;
      }
      handle(message);
    },
  });
  if (!fallback) return;
  signal.throwIfAborted();

  const title = catalogTitle(wish.title).slice(0, 240);
  const progress = message => handle({ event: 'local', data: { message } });
  const finish = (message, url) => handle({ event: 'selection', data: { message, url } });
  async function choose() {
    const input = {
      title,
      candidates: candidates.map(({ title, price, currency, available }, index) => ({
        index, title: String(title).slice(0, 160), price, currency, available,
      })),
    };
    try {
      const { reply } = await infer(input, signal, progress);
      signal.throwIfAborted();
      return JSON.parse(reply);
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }

  if (!candidates.length) {
    const choice = await choose();
    const refined = localCatalogQuery(wish.title, choice?.query);
    // Even without WebGPU, retry a shorter imported title if it changed.
    const query = refined || localCatalogQuery(wish.title, title);
    if (!query || (!refined && query === wish.title.trim())) {
      return finish('Новых предложений нет. Qwen не удалось уточнить запрос на этом устройстве.');
    }
    progress(refined ? 'Qwen уточнила запрос. Проверяем магазины…' : 'Проверяем магазины по сокращённому названию…');
    try {
      await refresh(wish.id, { signal, localQuery: query, onMessage: handle });
    } catch (error) {
      if (error.code !== 'marketplace_offers_not_found') throw error;
      return finish('Новых предложений по запросу «' + query + '» не найдено.');
    }
    if (candidates.length < 2 || !refined) {
      return finish(refined ? 'Предложения найдены по запросу Qwen.' : 'Предложения найдены по сокращённому названию.');
    }
  }

  const choice = await choose();
  const best = candidates.find((_, index) => String(index) === choice?.best);
  if (!best) return finish('Показаны предложения из каталогов. Qwen не смогла их сравнить.');
  return finish(candidates.length > 1 ? 'Qwen сравнила предложения на устройстве.' : 'Qwen выбрала предложение магазина.', best.url);
}
