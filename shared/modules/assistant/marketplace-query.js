import { catalogTitle } from '../catalog-marketplace/product-match.js';

// A local search can only send words from this wish's public search title.
// Never accept model-generated links, prices, domains or arbitrary search syntax.
function tokens(text) {
  return text.match(/[\p{L}\p{N}]+(?:[.-][\p{L}\p{N}]+)*/gu) || [];
}

export { catalogTitle };

export function localCatalogQuery(title, proposed) {
  const base = catalogTitle(title);
  const allowed = new Set(tokens(base.toLowerCase()));
  if (typeof proposed !== 'string' || proposed.length > 160) return '';
  const selected = tokens(proposed);
  if (!selected.length || selected.some(token => !allowed.has(token.toLowerCase()))) return '';
  const chosen = new Set(selected.map(token => token.toLowerCase()));
  // Keep model numbers and variants even if the model dropped a word.
  for (const token of allowed) {
    if ((/\d/.test(token) || ['чехол', 'iphone', 'pro', 'max', 'plus', 'mini'].includes(token)) && !chosen.has(token)) return '';
  }
  if (chosen.size < Math.min(2, allowed.size) || chosen.size !== selected.length) return '';
  return selected.join(' ');
}
