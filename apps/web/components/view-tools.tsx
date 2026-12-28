'use client';
import type { RecordType, SavedView } from '@pentacrm/contracts';
import {
  Button,
  Checkbox,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@pentacrm/ui';
import { ArrowDown, ArrowUp, Bookmark, Columns3, Pin, Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAction, useApi, useCan } from '@/hooks/use-api';
import type { ListState } from '@/hooks/use-list-state';
import { api } from '@/lib/api';

export function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  // Follows outside changes, such as a cleared filter, without fighting the person typing.
  if (value !== seen) {
    setSeen(value);
    setText(value);
  }
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onChange(text), 300);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  return (
    <div className="relative w-full sm:w-60">
      <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted" />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        className="pl-8"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </div>
  );
}

export function ColumnsButton({
  all,
  visible,
  onChange,
}: {
  all: { key: string; label: string }[];
  visible: string[];
  onChange: (keys: string[]) => void;
}) {
  const ordered = [
    ...visible.flatMap((k) => all.filter((c) => c.key === k)),
    ...all.filter((c) => !visible.includes(c.key)),
  ];
  const move = (key: string, by: number) => {
    const next = [...visible];
    const from = next.indexOf(key);
    const to = from + by;
    if (to < 1 || to >= next.length) return;
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button tip="Choose which columns to show, and their order">
          <Columns3 /> Columns
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-96 w-64 overflow-y-auto p-2">
        {ordered.map((c) => {
          const index = visible.indexOf(c.key);
          return (
            <div key={c.key} className="flex h-8 items-center gap-1 rounded-md px-1.5 hover:bg-hover">
              <label className="flex flex-1 items-center gap-2">
                <Checkbox
                  checked={index >= 0}
                  disabled={index === 0}
                  onCheckedChange={(on) => onChange(on ? [...visible, c.key] : visible.filter((k) => k !== c.key))}
                />
                {c.label}
              </label>
              {index > 0 && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${c.label} earlier`}
                    disabled={index === 1}
                    onClick={() => move(c.key, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${c.label} later`}
                    disabled={index === visible.length - 1}
                    onClick={() => move(c.key, 1)}
                  >
                    <ArrowDown />
                  </Button>
                </>
              )}
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

export function ViewsButton({ recordType, state }: { recordType: RecordType; state: ListState }) {
  const can = useCan();
  const { data } = useApi<{ data: SavedView[] }>('/views', { recordType });
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [isShared, setShared] = useState(false);
  const [isPinned, setPinned] = useState(false);
  const views = data?.data ?? [];
  const current = views.find((v) => v.id === state.viewId);
  const save = useAction(
    () =>
      api<SavedView>('/views', {
        method: 'POST',
        body: { recordType, name, layout: state.layout, config: state.config, isShared, isPinned },
      }),
    {
      success: 'View saved',
      onSuccess: (view) => {
        setSaving(false);
        setName('');
        state.applyView(view);
      },
    },
  );
  const update = useAction(
    (view: SavedView) =>
      api(`/views/${view.id}`, { method: 'PATCH', body: { layout: state.layout, config: state.config } }),
    { success: 'View updated' },
  );
  const remove = useAction((view: SavedView) => api(`/views/${view.id}`, { method: 'DELETE' }), {
    success: 'View deleted',
    onSuccess: () => state.applyView(null),
  });

  return (
    <>
      {views
        .filter((v) => v.isPinned)
        .slice(0, 4)
        .map((v) => (
          <Button
            key={v.id}
            variant="ghost"
            size="sm"
            aria-pressed={v.id === current?.id}
            className={v.id === current?.id ? 'bg-select-soft text-select' : undefined}
            onClick={() => state.applyView(v)}
          >
            {v.name}
          </Button>
        ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button tip="Keep this filter, sorting and layout to use again">
            <Bookmark /> {current?.name ?? 'Views'}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-60">
          <DropdownMenuItem onSelect={() => state.applyView(null)}>All records</DropdownMenuItem>
          {views.length > 0 && <DropdownMenuSeparator />}
          {views.map((v) => (
            <DropdownMenuItem key={v.id} onSelect={() => state.applyView(v)}>
              <span className="flex-1 truncate">{v.name}</span>
              {v.isPinned && <Pin aria-label="Pinned" />}
              {v.isShared && <span className="text-xs text-muted">Shared</span>}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setSaving(true)}>Save as new view</DropdownMenuItem>
          {current?.canEdit && (
            <>
              <DropdownMenuLabel>{current.name}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => update.mutate(current)}>Update with current settings</DropdownMenuItem>
              <DropdownMenuItem danger onSelect={() => remove.mutate(current)}>
                <Trash2 /> Delete view
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={saving}
        onOpenChange={setSaving}
        title="Save view"
        description="Keeps the filter, sorting, columns and layout you see now."
        footer={
          <Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            Save view
          </Button>
        }
      >
        <div className="grid gap-3">
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2">
            <Checkbox checked={isPinned} onCheckedChange={(v) => setPinned(v === true)} /> Pin above the list
          </label>
          {can('views.share') && (
            <label className="flex items-center gap-2">
              <Checkbox checked={isShared} onCheckedChange={(v) => setShared(v === true)} /> Share with everyone
            </label>
          )}
        </div>
      </Dialog>
    </>
  );
}
