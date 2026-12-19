import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Mic, Plus, Square } from 'lucide-react';
import { ASSISTANT_CONTEXT_LIMIT, ASSISTANT_NAME, ASSISTANT_SECTIONS, ASSISTANT_PRODUCT_EXAMPLE, assistantSectionEnabled, parseAssistantAction } from '../../../shared/modules/assistant/messenger-assistant.js';
import { NOTE_TASKS_PROMPT } from '../../../shared/modules/assistant/assistant-note-tasks.js';
import { NoteTasksSource } from './assistant-note-tasks.jsx';
import { localDateKey } from '../../../shared/modules/planning/planning.js';
import { assistantReply } from './local-qwen.js';
import { api } from '../runtime/api.js';
import { AssistantPresets } from './assistant-presets.jsx';
import { AssistantWishAction } from './assistant-wish-action.jsx';
import { AssistantWishlistSort } from './assistant-wishlist-sort.jsx';
import { EditorDeleteAction } from '../../components/editor-delete-action';
import { ControlBar } from '../../components/control-bar';
import { MessageComposer, MessageDrawer, MessageDrawerBack, MessageDrawerClose, MessageDrawerHeading, MessageDrawerTitle, MessageListRow, MessengerAvatar } from '../../components/messenger';
import { Button, buttonVariants } from '../../components/ui/button';
import { DrawerTitle } from '../../components/form-surface';
import { cn } from '@/lib/utils';
import { useAssistantDictation } from '@/modules/assistant/use-assistant-dictation.js';
import '../../components/assistant-drawer.css';

const date = value => new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

function newChat(number, id = crypto.randomUUID()) {
  return {
    id,
    title: `Чат ${number}`,
    messages: [],
    draft: '',
    noteDraftId: null,
    revision: 0,
    sending: false,
    localStatus: '',
    error: '',
    hasNewReply: false,
  };
}

function chatTitle(content) {
  const characters = Array.from(content.replace(/\s+/gu, ' '));
  return characters.length > 64 ? `${characters.slice(0, 63).join('')}…` : characters.join('');
}

function hasChatContent(chat) {
  return Boolean(chat.preview || chat.messages.length || chat.draft.trim() || chat.sending || chat.error);
}

const historyPath = '/messenger/assistant/chats';

export function useAssistantChats(open, accountId) {
  const [historyError, setHistoryError] = useState('');
  const [retry, setRetry] = useState(0);
  const [loadingId, setLoadingId] = useState(null);
  const [workspace, setWorkspace] = useState({ chats: [], selected: null });
  const pending = useRef(new Map());
  const removed = useRef(new Set());
  const nextChatNumber = useRef(1);
  const [sortReviews, setSortReviews] = useState({});
  const [noteReviews, setNoteReviews] = useState({});
  function updateNoteReview(batchId, change) {
    setNoteReviews(previous => ({ ...previous, [batchId]: change(previous[batchId]) }));
  }
  function updateSortReview(key, change) {
    setSortReviews(previous => ({ ...previous, [key]: { ...previous[key], ...change } }));
  }
  const visible = useRef(open);

  useLayoutEffect(() => {
    visible.current = open;
  }, [open]);

  useLayoutEffect(() => {
    const requests = pending.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      requests.clear();
    };
  }, []);

  const savedRevisions = useEffectEvent(() => new Map(workspace.chats.filter(item => item.revision)
    .map(item => [item.id, item.revision])));

  useEffect(() => {
    if (!open) return;
    const before = savedRevisions();
    const controller = new AbortController();
    const { signal } = controller;
    setHistoryError('');
    api.get(historyPath, { accountId, signal }).then(({ chats }) => {
      if (signal.aborted) return;
      const rows = chats.filter(row => !removed.current.has(row.id));
      setWorkspace(previous => {
        const saved = new Map(rows.map(row => [row.id, row]));
        // A different device may have deleted the chat. Keep drafts and newer replies.
        const current = previous.chats.filter(item => saved.has(item.id) || item.sending ||
          item.id === previous.selected || !before.has(item.id) || before.get(item.id) !== item.revision).map(item => {
          const row = saved.get(item.id);
          saved.delete(item.id);
          if (!row || item.sending || item.id === previous.selected || row.revision <= item.revision) return item;
          return { ...item, ...row, archived: true };
        });
        for (const row of saved.values()) current.push({ ...newChat(0, row.id), ...row, archived: true });
        return { ...previous, chats: current };
      });
    }).catch(() => {
      if (!signal.aborted) setHistoryError('Не удалось загрузить историю чатов.');
    });
    return () => controller.abort();
  }, [open, accountId, retry]);

  const { chats, selected } = workspace;
  const chat = chats.find(item => item.id === selected);
  const id = chat?.id;

  function updateChat(change, chatId = id) {
    setWorkspace(previous => ({
      ...previous,
      chats: previous.chats.map(item => item.id === chatId ? change(item, previous.selected) : item),
    }));
  }

  function createChat(draft = '', noteDraftId = null) {
    setLoadingId(null);
    const blank = !draft && !noteDraftId && chats.find(item => !hasChatContent(item));
    const created = blank || { ...newChat(nextChatNumber.current++), draft, noteDraftId };
    setWorkspace(previous => ({ ...previous, chats: [created, ...previous.chats.filter(hasChatContent)], selected: created.id }));
    return created;
  }

  const showList = useCallback(() => {
    setLoadingId(null);
    setWorkspace(previous => previous.selected === null ? previous : { ...previous, selected: null });
  }, []);

  function selectChat(selectedId) {
    setLoadingId(null);
    if (chats.find(item => item.id === selectedId)?.archived) {
      setLoadingId(selectedId);
      return;
    }
    setWorkspace(previous => ({
      ...previous,
      selected: selectedId,
      chats: previous.chats.map(item => item.id === selectedId && item.hasNewReply ? { ...item, hasNewReply: false } : item),
    }));
  }

  useEffect(() => {
    if (!loadingId || !open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setHistoryError('');
    api.get(historyPath + '/' + loadingId, { accountId, signal }).then(({ messages, revision }) => {
      if (signal.aborted) return;
      setWorkspace(previous => ({
        selected: loadingId,
        chats: previous.chats.map(item => item.id === loadingId
          ? { ...item, messages, revision, archived: false, hasNewReply: false } : item),
      }));
    }).catch(() => {
      if (!signal.aborted) setHistoryError('Не удалось открыть чат. Выберите его ещё раз.');
    }).finally(() => { if (!signal.aborted) setLoadingId(null); });
    return () => controller.abort();
  }, [loadingId, accountId, open]);

  async function submit(event, target = chat) {
    const { id, draft, messages } = target;
    event?.preventDefault();
    const content = draft.trim();
    if (!content || target.sending || pending.current.has(id)) return;
    const noteId = content === NOTE_TASKS_PROMPT ? target.noteDraftId : null;
    const controller = new AbortController();
    pending.current.set(id, controller);
    updateChat(item => ({ ...item, title: messages.length ? item.title : chatTitle(content), sending: true, error: '' }), id);
    try {
      const context = messages.slice(-(ASSISTANT_CONTEXT_LIMIT - 1)).map(({ role, content }) => ({ role, content }));
      const { reply, actions, local, revision } = await assistantReply(
        (path, body, options) => api.post(path, body, { ...options, accountId }), {
        chatId: id,
        messages: [...context, { role: 'user', content }],
        includePlanning: !noteId,
        ...(noteId && { noteId }),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }, controller.signal, localStatus => {
        if (!controller.signal.aborted) updateChat(item => ({ ...item, localStatus }), id);
      });
      if (controller.signal.aborted) return;
      if (typeof reply !== 'string' || !reply.trim()) throw new Error('Ассистент не вернул ответ.');
      const wasVisible = visible.current;
      updateChat((item, selectedId) => ({
        ...item,
        revision: revision ?? item.revision,
        messages: [...item.messages, { role: 'user', content }, { role: 'assistant', content: reply, actions, local }],
        draft: '',
        noteDraftId: null,
        sending: false,
        localStatus: '',
        hasNewReply: !wasVisible || selectedId !== id,
      }), id);
    } catch (err) {
      if (!controller.signal.aborted) updateChat(item => ({ ...item, sending: false, localStatus: '', error: err.message }), id);
    } finally {
      if (pending.current.get(id) === controller) pending.current.delete(id);
    }
  }

  async function deleteChat(item) {
    if (item.sending || pending.current.has(item.id)) throw new Error('Дождитесь ответа ассистента.');
    if (item.revision) {
      await api.delete(historyPath + '/' + item.id, { revision: item.revision }, { accountId });
    }
    removed.current.add(item.id);
    setWorkspace(previous => ({
      chats: previous.chats.filter(entry => entry.id !== item.id),
      selected: previous.selected === item.id ? null : previous.selected,
    }));
  }

  async function startNote(noteId) {
    return submit(null, createChat(NOTE_TASKS_PROMPT, noteId));
  }

  return {
    historyError, loadingId, retryHistory: () => setRetry(value => value + 1),
    chats, chat, createChat, deleteChat, selectChat, showList, submit, sortReviews, updateSortReview, startNote, noteReviews, updateNoteReview,
    cancelLocal() {
      if (!chat?.localStatus) return;
      pending.current.get(id)?.abort();
      pending.current.delete(id);
      updateChat(item => ({ ...item, sending: false, localStatus: '' }));
    },
    setDraft: (draft, noteDraftId = null) => updateChat(item => ({ ...item, draft: typeof draft === 'function' ? draft(item.draft) : draft, noteDraftId })),
  };
}

function AssistantActions({ actions, onReviewWish, sortReviews, updateSortReview, messageKey, onWishlistChanged, noteReviews, onReviewNoteTasks, enabledSpheres }) {
  if (!Array.isArray(actions)) return null;
  const targets = {
    draft_task: ['todo', 'Проверить задачу'],
    draft_event: ['calendar', 'Проверить событие'],
    draft_note: ['notes', 'Проверить заметку'],
  };
  return actions.map((candidate, index) => {
    const action = parseAssistantAction(candidate?.type, candidate?.value);
    if (!action) return null;
    const { type, value } = action;
    if (type === 'open_section' && !assistantSectionEnabled(value.section, enabledSpheres)) return null;
    if (type === 'review_note_tasks') {
      return <NoteTasksSource key={value.batchId} value={value} saved={noteReviews[value.batchId]?.saved}
        onReview={onReviewNoteTasks ? () => onReviewNoteTasks(value) : undefined} />;
    }
    if (type === 'review_wish_sort') {
      const key = `${messageKey}:${index}`;
      return <AssistantWishlistSort key={key} value={value} review={sortReviews[key]}
        onUpdate={change => updateSortReview(key, change)} onApplied={onWishlistChanged} />;
    }
    if (type === 'draft_wish') return <AssistantWishAction key={index} value={value} onReview={onReviewWish} />;
    const [section, label] = type === 'open_section'
      ? [value.section, `Открыть: ${ASSISTANT_SECTIONS[value.section].title}`]
      : targets[type];
    const draftDate = type === 'draft_task' ? value.dueOn || localDateKey(new Date()) : value.dueOn;
    const path = ASSISTANT_SECTIONS[section].path + (draftDate ? `&date=${draftDate}` : '');
    return <div key={index} className="messenger-assistant-action">
      {value.title && <p><strong>{value.title}</strong></p>}
      {draftDate && <p>{date(`${draftDate}T12:00:00`)}{value.startTime && ` · ${value.startTime} · ${value.durationMinutes} мин`}</p>}
      <Link to={path} state={type === 'open_section' ? undefined : { assistantDraft: draftDate ? { type, value: { ...value, dueOn: draftDate } } : action }}
        className={cn(buttonVariants({ variant: 'outline' }), 'h-auto min-h-12 rounded-full whitespace-normal text-start')}>
        {label}
      </Link>
    </div>;
  });
}

function chatStatus(chat) {
  if (chat.sending) return 'Готовится ответ';
  if (chat.hasNewReply) return 'Новый ответ';
  if (chat.error) return 'Ошибка отправки';
  return '';
}

function AssistantChatList({ chats, createChat, deleteChat, selectChat, historyError, retryHistory, loadingId }) {
  const [deleting, setDeleting] = useState(false);
  const list = useRef(null);
  return <div ref={list} className="messenger-directory-scroll" aria-label="Чаты ассистента" role="group">
    <MessageListRow title="Новый чат" avatar={<MessengerAvatar icon={Plus} />} onClick={() => createChat()} />
    {historyError && <div role="alert" className="messenger-error">{historyError}
      <Button variant="outline" onClick={retryHistory}>Обновить список</Button>
    </div>}
    {chats.filter(hasChatContent).map(item => {
      const status = loadingId === item.id ? 'Открываем чат…' : chatStatus(item);
      const preview = status || (item.draft.trim() ? `Черновик: ${item.draft}` : item.archived ? item.preview : item.messages.at(-1)?.content);
      return <div key={item.id} className="assistant-chat-row">
        <MessageListRow title={item.title} avatar={<MessengerAvatar icon={Bot} />} onClick={() => selectChat(item.id)}
          badge={item.hasNewReply && <span className="messenger-unread" aria-hidden="true">1</span>}>
          {preview && <span>{preview}</span>}
        </MessageListRow>
        <EditorDeleteAction key={item.revision} label="Удалить" triggerLabel={`Удалить чат «${item.title}»`} title="Удалить чат?"
          description={<span className="wrap-anywhere">«{item.title}» и вся переписка в этом чате будут удалены. Это действие нельзя отменить.</span>}
          disabled={item.sending || !!loadingId || deleting} onBusyChange={setDeleting}
          onDelete={() => deleteChat(item)} onDeleted={() => list.current?.querySelector('button')?.focus({ preventScroll: true })} />
      </div>;
    })}
  </div>;
}

export function AssistantDrawer({ open, onOpenChange, onAfterClose, onReviewWish, onWishlistChanged, onReviewNoteTasks, noteId, noteRequest, enabledSpheres, workspace }) {
  const { chat } = workspace;
  const heading = useRef(null);
  const wasOpen = useRef(false);
  const handledRequest = useRef(null);
  useLayoutEffect(() => {
    if (open && wasOpen.current) heading.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [chat?.id, open]);
  useLayoutEffect(() => {
    if (!open || !noteRequest || noteRequest.noteId !== noteId || handledRequest.current === noteRequest) return;
    handledRequest.current = noteRequest;
    void workspace.startNote(noteRequest.noteId);
  }, [open, noteId, noteRequest, workspace]);

  return <MessageDrawer open={open} onOpenChange={onOpenChange} title={ASSISTANT_NAME} icon={Bot}
    triggerClassName="assistant-fab" initialFocus={heading} onAfterClose={onAfterClose}>
    {chat ? <AssistantConversation key={chat.id} open={open} heading={heading} onReviewWish={onReviewWish}
      onWishlistChanged={onWishlistChanged} noteId={noteId} onReviewNoteTasks={onReviewNoteTasks}
      enabledSpheres={enabledSpheres} workspace={workspace} /> : <section className="messenger-directory">
      <MessageDrawerHeading title={ASSISTANT_NAME} heading={heading} closeLabel="Закрыть ассистента" />
      <AssistantChatList {...workspace} />
    </section>}
  </MessageDrawer>;
}

function AssistantConversation({ workspace, open, heading, onReviewWish, onWishlistChanged, onReviewNoteTasks, noteId, enabledSpheres }) {
  const { chat, setDraft, submit, sortReviews, updateSortReview, noteReviews } = workspace;
  const voice = useAssistantDictation({ disabled: !open || chat.sending, setDraft, chatId: chat.id });
  const voiceStatus = voice.status || (voice.supported ? '' : 'Диктовка недоступна в этом браузере');
  const history = useRef(null);
  const input = useRef(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    if (atBottom.current && (chat.messages.length || chat.sending || chat.error)) {
      history.current.scrollTop = history.current.scrollHeight;
    }
  }, [chat.messages, chat.sending, chat.error, chat.localStatus]);
  return <AssistantPresets draft={chat.draft} disabled={!open || chat.sending || voice.active} setDraft={setDraft} inputRef={input}
    enabledSpheres={enabledSpheres} noteId={noteId}>
    {({ menu, suggestions }) => <>
      <ControlBar as="header" className="messenger-heading assistant-drawer__header">
        <MessageDrawerTitle className="sr-only">{ASSISTANT_NAME}</MessageDrawerTitle>
        <MessageDrawerBack onClick={workspace.showList} />
        <DrawerTitle as="h2" ref={heading} tabIndex={-1} title={chat.title} className="flex-1 truncate">{chat.title}</DrawerTitle>
        {menu}
        <MessageDrawerClose label="Закрыть ассистента" />
      </ControlBar>
      <div className="messenger-history" ref={history} role="log" aria-live="polite" tabIndex={0} aria-label="История сообщений" onScroll={event => {
        const node = event.currentTarget;
        atBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
      }}>
        {!chat.messages.length && <div className="assistant-drawer__welcome typeset typeset-rollapp">
          <p>Помогу найти раздел, составить план или подготовить желание, задачу, событие или заметку.</p>
          {!chat.draft && suggestions}
          <small className="text-muted-foreground">Сообщения обрабатывает Yandex Cloud или OpenRouter. При сбое чат загрузит Qwen на устройство (до 320 МБ).</small>
        </div>}
        {chat.messages.map(({ role, content, actions, local }, index) => <article key={index} className="messenger-message messenger-assistant-message" data-own={role === 'user' || undefined}
          data-wish-sort={actions?.some?.(action => action?.type === 'review_wish_sort') || undefined}
          aria-label={role === 'user' ? 'Ваше сообщение' : 'Ответ ассистента'}>
          {local && <div className="text-xs text-muted-foreground">Qwen на устройстве · только текст</div>}
          <p>{content}</p><AssistantActions actions={actions} onReviewWish={onReviewWish}
            sortReviews={sortReviews} updateSortReview={updateSortReview} messageKey={`${chat.id}:${index}`} onWishlistChanged={onWishlistChanged} noteReviews={noteReviews} onReviewNoteTasks={onReviewNoteTasks} enabledSpheres={enabledSpheres} /></article>)}
        {chat.sending && <p className="messenger-note" role="status">{chat.localStatus || 'Ассистент готовит ответ…'}</p>}
        {chat.error && <div className="messenger-send-error" role="alert">{chat.error} Черновик остался в поле ввода.</div>}
      </div>
      <MessageComposer stacked inputRef={input} placeholder="Сообщение…" draft={chat.draft} onDraftChange={setDraft}
        suggestedDraft={open && !chat.messages.length ? ASSISTANT_PRODUCT_EXAMPLE : undefined}
        sending={chat.sending} disabled={voice.active} onSubmit={submit}
        extraAction={chat.localStatus ? <Button type="button" data-control-icon size="icon" variant="outline"
          aria-label="Остановить Qwen" title="Остановить Qwen" onClick={workspace.cancelLocal}>
          <Square aria-hidden="true" />
        </Button> : <Button type="button" data-control-icon size="icon" variant={voice.active ? 'default' : 'outline'}
          aria-label="Диктовка" aria-pressed={voice.active} aria-keyshortcuts={voice.supported ? 'Space' : undefined}
          aria-describedby={voiceStatus ? 'assistant-voice-status' : undefined} title={voice.active ? 'Остановить диктовку' : 'Начать диктовку'}
          disabled={!voice.supported || chat.sending || voice.stopping} onClick={voice.toggle}>
          {voice.active ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
        </Button>}
        status={<p id="assistant-voice-status" className={voiceStatus ? 'assistant-drawer__voice-status' : 'sr-only'} role="status">{voiceStatus}</p>} />
    </>}
  </AssistantPresets>;
}
