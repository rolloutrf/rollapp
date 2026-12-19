// The worker receives only title and display fields. No links, credentials,
// descriptions or server-side instructions are part of the model input.
export function marketplaceCompletion({ title, candidates }) {
  const ranking = candidates.length > 0;
  const properties = ranking
    ? { best: { type: 'string', enum: candidates.map((_, index) => String(index)) } }
    : { query: { type: 'string' } };
  return {
    messages: [
      { role: 'system', content: ranking
        ? 'Выбери предложение, которое точнее всего соответствует товару. Учитывай модель и версию. При равенстве предпочитай наличие и меньшую цену. Верни JSON с полем best — индекс с нуля.'
        : 'Составь короткий запрос для поиска товара в магазине. Используй только слова из названия, сохрани тип товара, бренд, модель, числа и версию. Удали рекламные слова. Верни JSON с полем query.' },
      { role: 'user', content: JSON.stringify({ title, ...(ranking && { candidates }) }) },
    ],
    max_tokens: 128,
    temperature: 0,
    response_format: {
      type: 'json_object',
      schema: JSON.stringify({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false }),
    },
  };
}
