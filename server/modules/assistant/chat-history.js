import { z } from 'zod';

const path = '/api/messenger/assistant/chats';
export const chatId = z.string().uuid();

// One private document per chat. Append only the current exchange, never the
// client-supplied context. Concurrent replies cannot replace previous turns.
export async function appendExchange(query, userId, id, content, { reply, actions }) {
  const title = Array.from(content.replace(/\s+/gu, ' '));
  const messages = [{ role: 'user', content }, { role: 'assistant', content: reply, actions }];
  const { rows } = await query(`INSERT INTO planning_canvas_documents AS chat
    (id,user_id,title,revision,document) VALUES ($1,$2,$3,1,$4::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      document=chat.document || EXCLUDED.document,
      revision=chat.revision+1, updated_at=statement_timestamp()
    WHERE chat.user_id=EXCLUDED.user_id AND chat.document <> '[]'::jsonb
    RETURNING revision`, [`assistant:${id}`, userId,
    title.length > 64 ? title.slice(0, 63).join('') + '…' : title.join(''), JSON.stringify(messages)]);
  if (!rows.length) throw new Error('Chat unavailable');
  return rows[0].revision;
}

export function registerChatHistory(app, { requireAuth, asyncRoute, query }) {
  const guards = [requireAuth, (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  }];
  app.get(path, ...guards, asyncRoute(async (req, res) => {
    const { rows } = await query(`SELECT substr(id,11) AS id,title,revision,
      left(document->-1->>'content',160) AS preview
      FROM planning_canvas_documents WHERE user_id=$1 AND id LIKE 'assistant:%' AND document <> '[]'::jsonb
      ORDER BY updated_at DESC,id`, [req.user.id]);
    res.json({ chats: rows });
  }));
  app.get(path + '/:id', ...guards, asyncRoute(async (req, res) => {
    if (!chatId.safeParse(req.params.id).success) return res.sendStatus(404);
    const { rows: [chat] } = await query(`SELECT document AS messages,revision
      FROM planning_canvas_documents WHERE user_id=$1 AND id=$2 AND document <> '[]'::jsonb`,
    [req.user.id, `assistant:${req.params.id}`]);
    if (!chat) return res.status(404).json({ error: 'Чат не найден.' });
    res.json(chat);
  }));
  app.delete(path + '/:id', ...guards, asyncRoute(async (req, res) => {
    if (!chatId.safeParse(req.params.id).success) return res.sendStatus(404);
    const revision = z.number().int().positive().max(2147483647).safeParse(req.body?.revision);
    if (!revision.success) return res.status(400).json({ error: 'Проверьте версию чата.' });
    // Erase the text and title, reserving the ID so a late reply cannot recreate the chat.
    const { rowCount } = await query(`UPDATE planning_canvas_documents
      SET document='[]'::jsonb, title='-', updated_at=statement_timestamp()
      WHERE user_id=$1 AND id=$2 AND revision=$3`,
    [req.user.id, `assistant:${req.params.id}`, revision.data]);
    if (!rowCount) return res.status(409).json({ error: 'Чат изменился. Откройте список заново.' });
    res.status(204).end();
  }));
}
