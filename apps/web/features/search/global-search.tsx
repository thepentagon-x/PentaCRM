'use client';
import type { SearchResult } from '@pentacrm/contracts';
import { Avatar, Command as Palette } from '@pentacrm/ui';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { OPEN_ASSISTANT } from '@/features/ai/use-ai';
import { useApi, useCan } from '@/hooks/use-api';
import { useAppearance } from '@/hooks/use-appearance';
import { logOut } from '@/lib/api';
import { search } from '@/lib/match';
import { ACTIONS, ANSWERS, PLACES, type Command } from './commands';

const RESULT_PATH = {
  lead: '/leads/',
  deal: '/deals/',
  contact: '/contacts/',
  organization: '/organizations/',
  task: '/tasks?task=',
};
const SUGGESTED = ['New lead', 'New task', 'User guide', 'Appearance', 'Integrations', 'Use the dark theme'];

/** Records come from the server. Pages, settings, actions and the guide are known here. */
export function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const can = useCan();
  const { look, change } = useAppearance();
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const { data, isFetching } = useApi<{ data: SearchResult[] }>(open && q.length > 1 ? '/search' : null, { q });
  const records = q.length > 1 ? (data?.data ?? []) : [];
  const allowed = [...PLACES, ...ACTIONS].filter((c) => !c.permission || can(c.permission));
  const commands = q
    ? search(allowed, q).slice(0, 7)
    : SUGGESTED.flatMap((title) => allowed.find((c) => c.title === title) ?? []);
  const answers = q ? search(ANSWERS, q).slice(0, 5) : [];

  const close = () => {
    onOpenChange(false);
    setText('');
  };
  const run = (c: Command) => {
    close();
    if (c.look) change(c.look(look));
    else if (c.isLogout) logOut();
    else if (c.isAssistant) window.dispatchEvent(new Event(OPEN_ASSISTANT));
    else if (c.isExternal) window.open(c.href, '_blank', 'noreferrer');
    else if (c.href) router.push(c.href);
  };
  const rows = (list: Command[]) =>
    list.map((c) => (
      <Row
        key={`${c.note}-${c.title}`}
        id={`${c.note}-${c.title}`}
        onSelect={() => run(c)}
        mark={
          <span className="grid size-7 shrink-0 place-items-center rounded-md border text-muted">
            <c.icon className="size-4" />
          </span>
        }
        title={c.title}
        note={c.note}
      />
    ));

  return (
    <Palette.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Search everything"
      shouldFilter={false}
      overlayClassName="fixed inset-0 z-50 bg-scrim"
      contentClassName="pop fixed inset-x-3 top-[10vh] z-50 mx-auto max-w-xl overflow-hidden rounded-lg bg-raised shadow-pop"
    >
      <Palette.Input
        value={text}
        onValueChange={setText}
        placeholder="Search records, settings, actions and help"
        className="h-12 w-full border-b bg-transparent px-4 text-base outline-none placeholder:text-muted"
      />
      <Palette.List className="max-h-[60vh] overflow-y-auto p-1.5">
        {records.length > 0 && (
          <Group heading="Records">
            {records.map((r) => (
              <Row
                key={r.id}
                id={`${r.type}-${r.id}`}
                onSelect={() => {
                  close();
                  router.push(RESULT_PATH[r.type] + r.id);
                }}
                mark={<Avatar name={r.title} />}
                title={r.title}
                note={r.subtitle}
                end={<span className="capitalize">{r.type}</span>}
              />
            ))}
          </Group>
        )}
        {commands.length > 0 && (
          <Group heading={q ? 'Pages, settings and actions' : 'Suggestions'}>{rows(commands)}</Group>
        )}
        {answers.length > 0 && <Group heading="User guide">{rows(answers)}</Group>}
        {q && records.length + commands.length + answers.length === 0 && (
          <p className="px-3 py-6 text-center text-muted">
            {isFetching ? 'Searching…' : `Nothing matches "${q}". Try one other word.`}
          </p>
        )}
      </Palette.List>
      <p className="hidden border-t px-4 py-2 text-xs text-muted sm:block">
        Arrow keys to choose, Enter to open, Esc to close
      </p>
    </Palette.Dialog>
  );
}

const Group = ({ heading, children }: { heading: string; children: ReactNode }) => (
  <Palette.Group
    heading={heading}
    className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted"
  >
    {children}
  </Palette.Group>
);

function Row(p: {
  id: string;
  onSelect: () => void;
  mark: ReactNode;
  title: string;
  note?: string | null;
  end?: ReactNode;
}) {
  return (
    <Palette.Item
      value={p.id}
      onSelect={p.onSelect}
      className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 data-[selected=true]:bg-hover"
    >
      {p.mark}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{p.title}</span>
        {p.note && <span className="block truncate text-xs text-muted">{p.note}</span>}
      </span>
      {p.end && <span className="text-xs text-muted">{p.end}</span>}
    </Palette.Item>
  );
}
