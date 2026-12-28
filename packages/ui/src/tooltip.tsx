'use client';
import { CircleHelp } from 'lucide-react';
import { Tooltip as RadixTooltip } from 'radix-ui';
import { useState, type ReactNode } from 'react';

interface TooltipProps {
  label: ReactNode;
  children: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
export function Tooltip({ label, children, side, ...state }: TooltipProps) {
  return (
    <RadixTooltip.Provider delayDuration={300} disableHoverableContent>
      <RadixTooltip.Root {...state}>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className="z-60 max-w-72 rounded-md bg-ink px-2 py-1 text-xs text-pretty text-canvas"
          >
            {label}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}

/** A question mark that explains the thing beside it. Unlike other tooltips it also opens with a tap. */
export function Hint({ about, children }: { about: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip label={children} open={open} onOpenChange={setOpen}>
      <button
        type="button"
        aria-label={`About ${about}`}
        className="inline-grid size-5 shrink-0 place-items-center rounded-sm align-middle text-muted hover:bg-hover hover:text-ink [&_svg]:size-3.5"
        // Radix closes on press. Here a press is how it opens without a mouse.
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          setOpen(true);
        }}
      >
        <CircleHelp />
      </button>
    </Tooltip>
  );
}
