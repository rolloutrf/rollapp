import { definePrimitive } from '@ui-sdk/core';
import { usePart, usePrimitive } from '@ui-sdk/react/primitive';
import presets from '../../../shared/modules/assistant/assistant-presets.json';
import { NOTE_TASKS_PROMPT } from '../../../shared/modules/assistant/assistant-note-tasks.js';
import { ListChecks } from 'lucide-react';
import { useRef } from 'react';
import { ASSISTANT_MESSAGE_LIMIT } from '../../../shared/modules/assistant/messenger-assistant.js';
import { Button } from '../../components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '../../components/ui/dropdown-menu';

const presetPicker = definePrimitive({
  name: 'rollapp-assistant-presets',
  options: { enabled: 'boolean', items: 'list', onInsert: 'callback' },
  state: options => ({ enabled: options.enabled }),
  sync: options => ({ enabled: options.enabled }),
  api: context => ({
    availablePresets() {
      return context.options().items.map(({ id, label }) => ({ value: id, label }));
    },
    insertPreset(id) {
      const { enabled, items, onInsert } = context.options();
      const preset = items.find(item => item.id === id);
      if (enabled && preset) onInsert(preset.prompt);
    },
  }),
  slots: slot => ({ root: slot({}) }),
  agent: {
    actions: ['insertPreset'],
    shown: state => state.enabled,
    items: api => api.availablePresets(),
    closed: true,
  },
});

function appendPrompt(draft, prompt) {
  return draft.trim() ? draft + '\n\n' + prompt : prompt;
}

export function AssistantPresets({ draft, disabled, setDraft, inputRef, enabledSpheres, noteId, children }) {
  const visibleGroups = [
    ...presets.groups,
    ...(noteId ? [presets.noteGroup] : []),
    ...presets.sphereGroups.filter(({ id }) => enabledSpheres?.includes(id)),
  ];
  const items = visibleGroups.flatMap(group => group.items);
  const canInsert = prompt => !disabled && (prompt !== NOTE_TASKS_PROMPT || !draft.trim())
    && appendPrompt(draft, prompt).length <= ASSISTANT_MESSAGE_LIMIT;
  const availableItems = items.filter(({ prompt }) => canInsert(prompt));
  const enabled = availableItems.length > 0;
  const handle = usePrimitive(presetPicker, {
    enabled,
    items: availableItems,
    onInsert(prompt) {
      if (!canInsert(prompt)) return;
      if (prompt === NOTE_TASKS_PROMPT) {
        setDraft(prompt, noteId);
        return;
      }
      setDraft(current => {
        const next = appendPrompt(current, prompt);
        return next.length <= ASSISTANT_MESSAGE_LIMIT ? next : current;
      });
    },
  });
  const focusComposer = useRef(false);
  const renderItem = item => <DropdownMenuItem key={item.id} disabled={!canInsert(item.prompt)} className="whitespace-normal"
    onClick={() => {
      focusComposer.current = true;
      handle.api.insertPreset(item.id);
    }}>{item.label}</DropdownMenuItem>;
  const finalFocus = () => focusComposer.current ? inputRef.current : true;
  const menu = <DropdownMenu onOpenChange={open => { if (open) focusComposer.current = false; }}
    onOpenChangeComplete={open => {
      if (!open && focusComposer.current) inputRef.current?.focus();
    }}>
    <DropdownMenuTrigger render={<Button data-control-icon variant="outline" size="icon" />}
      disabled={!enabled} aria-label="Пресеты запросов" title="Пресеты запросов">
      <ListChecks aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" sideOffset={8} className="w-64"
      aria-label="Пресеты запросов" finalFocus={finalFocus}>
      {visibleGroups.map(({ label, items }) => <DropdownMenuGroup key={label}>
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {items.map(renderItem)}
      </DropdownMenuGroup>)}
    </DropdownMenuContent>
  </DropdownMenu>;
  const suggestions = <div data-not-typeset role="group" aria-label="Примеры запросов" className="flex w-full min-w-0 flex-wrap gap-2">
    {items.map(item => <Button key={item.id} type="button" variant="outline"
      disabled={!canInsert(item.prompt)} className="h-auto min-h-(--layout-control-size) max-w-full rounded-full px-6 py-2 text-start whitespace-normal" onClick={() => {
        handle.api.insertPreset(item.id);
        inputRef.current?.focus();
      }}>{item.label}</Button>)}
  </div>;
  return usePart(handle, 'root', {}, {
    className: 'messenger-conversation assistant-drawer',
    children: children({ menu, suggestions }),
  }, 'section');
}
