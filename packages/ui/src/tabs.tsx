'use client';
import { Tabs as RadixTabs, ToggleGroup } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from './cn';

export const Tabs = RadixTabs.Root;
export const TabsList = ({ className, ...props }: ComponentProps<typeof RadixTabs.List>) => (
  <RadixTabs.List
    className={cn('flex gap-1 overflow-x-auto overflow-y-hidden border-b px-2 [scrollbar-width:thin]', className)}
    {...props}
  />
);
export const TabsTrigger = ({ className, ...props }: ComponentProps<typeof RadixTabs.Trigger>) => (
  <RadixTabs.Trigger
    className={cn(
      '-mb-px shrink-0 border-b-2 border-transparent px-2.5 py-2.5 text-muted hover:text-ink data-[state=active]:border-select data-[state=active]:font-medium data-[state=active]:text-ink',
      className,
    )}
    {...props}
  />
);
export const TabsContent = RadixTabs.Content;

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: ReactNode }[];
}
export function Segmented<T extends string>({ label, value, onChange, options }: SegmentedProps<T>) {
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={label}
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      className="inline-flex rounded-md bg-hover p-0.5"
    >
      {options.map((o) => (
        <ToggleGroup.Item
          key={o.value}
          value={o.value}
          className="inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-[13px] text-muted data-[state=on]:bg-canvas data-[state=on]:font-medium data-[state=on]:text-ink data-[state=on]:shadow-sm [&_svg]:size-3.5"
        >
          {o.icon}
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
