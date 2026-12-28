'use client';
import type { StageSummary } from '@pentacrm/contracts';
import { asTone, cn, tones } from '@pentacrm/ui';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useState, type ReactNode } from 'react';
import { money, number } from '@/lib/format';

export interface BoardColumn<T> {
  stage: StageSummary;
  total: number;
  totalValue: number;
  items: T[];
}
export interface BoardMove {
  id: string;
  stageId: string;
  beforeId: string | null;
  afterId: string | null;
}
interface Props<T> {
  columns: BoardColumn<T>[];
  currency: string;
  card: (item: T) => ReactNode;
  itemName: (item: T) => string;
  onMove: (move: BoardMove) => void;
  disabled?: boolean;
}

/** Drag-and-drop pipeline, usable by mouse, touch and keyboard. Shared by leads and deals. */
export function Board<T extends { id: string }>({ columns, currency, card, itemName, onMove, disabled }: Props<T>) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    // A small distance lets a click on the card open it instead of starting a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const columnOf = (id: string) => columns.find((c) => c.stage.id === id || c.items.some((i) => i.id === id));
  const nameOf = (id: string) => {
    const item = columns.flatMap((c) => c.items).find((i) => i.id === id);
    return item ? itemName(item) : (columnOf(id)?.stage.name ?? '');
  };
  const active = columns.flatMap((c) => c.items).find((i) => i.id === activeId);

  function onDragEnd({ active: dragged, over }: DragEndEvent) {
    setActiveId(null);
    if (!over || dragged.id === over.id) return;
    const id = String(dragged.id);
    const target = columnOf(String(over.id));
    const from = columnOf(id);
    if (!target || !from) return;
    const rest = target.items.filter((i) => i.id !== id);
    let index = rest.findIndex((i) => i.id === over.id);
    if (index < 0) index = rest.length;
    // Dragging down within a column lands after the card it was dropped on.
    else if (from === target && target.items.findIndex((i) => i.id === id) <= index) index += 1;
    onMove({ id, stageId: target.stage.id, beforeId: rest[index - 1]?.id ?? null, afterId: rest[index]?.id ?? null });
  }

  return (
    <DndContext
      id="board"
      sensors={disabled ? [] : sensors}
      collisionDetection={closestCorners}
      onDragStart={(e) => setActiveId(String(e.active.id))}
      onDragCancel={() => setActiveId(null)}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements: {
          onDragStart: ({ active: a }) => `Picked up ${nameOf(String(a.id))}.`,
          onDragOver: ({ over }) => (over ? `Over ${columnOf(String(over.id))?.stage.name}.` : undefined),
          onDragEnd: ({ active: a, over }) =>
            over ? `${nameOf(String(a.id))} dropped in ${columnOf(String(over.id))?.stage.name}.` : 'Dropped.',
          onDragCancel: () => 'Move cancelled.',
        },
      }}
    >
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4 md:px-6">
        {columns.map((column) => (
          <Lane key={column.stage.id} column={column} currency={currency}>
            {column.items.map((item) => (
              <Card key={item.id} id={item.id} name={itemName(item)}>
                {card(item)}
              </Card>
            ))}
          </Lane>
        ))}
      </div>
      <DragOverlay>
        {active && <div className="rotate-1 rounded-md border bg-canvas p-3 shadow-pop">{card(active)}</div>}
      </DragOverlay>
    </DndContext>
  );
}

function Lane<T extends { id: string }>({
  column,
  currency,
  children,
}: {
  column: BoardColumn<T>;
  currency: string;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.stage.id });
  const hidden = column.total - column.items.length;
  return (
    <section
      aria-label={column.stage.name}
      className={cn('flex w-72 shrink-0 flex-col rounded-lg bg-shell', isOver && 'bg-accent-soft')}
    >
      <header className="px-3 pt-3 pb-2">
        <div className={cn('mb-2 h-1 rounded-full', tones[asTone(column.stage.color)].solid)} />
        <div className="flex items-baseline gap-2">
          <h2 className="truncate font-semibold">{column.stage.name}</h2>
          <span className="text-muted">{number(column.total)}</span>
          <span className="ml-auto text-[13px] text-muted">
            {column.totalValue > 0 && money(column.totalValue, currency, true)}
          </span>
        </div>
      </header>
      <div ref={setNodeRef} className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        <SortableContext items={column.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          {children}
        </SortableContext>
        {column.items.length === 0 && <p className="px-2 py-6 text-center text-[13px] text-muted">Drop a card here</p>}
        {hidden > 0 && (
          <p className="px-2 py-1 text-[13px] text-muted">{number(hidden)} more. Filter the board to see them.</p>
        )}
      </div>
    </section>
  );
}

function Card({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id });
  return (
    <article
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={name}
      aria-roledescription="Movable card"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'touch-manipulation rounded-md border bg-canvas p-3 hover:border-line-strong',
        isDragging && 'opacity-40',
      )}
    >
      {children}
    </article>
  );
}
