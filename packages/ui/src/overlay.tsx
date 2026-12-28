'use client';
import { X } from 'lucide-react';
import {
  AlertDialog,
  Dialog as RadixDialog,
  DropdownMenu as Menu,
  Popover as RadixPopover,
  Tooltip as RadixTooltip,
} from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

const popSurface = 'pop z-50 rounded-lg border bg-canvas shadow-pop';

interface PanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}

function Panel({ side, ...p }: PanelProps & { side: 'center' | 'right' }) {
  return (
    <RadixDialog.Root open={p.open} onOpenChange={p.onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-ink/25" />
        <RadixDialog.Content
          {...(p.description ? {} : { 'aria-describedby': undefined })}
          className={cn(
            'fixed z-50 flex flex-col bg-canvas shadow-pop focus:outline-none',
            side === 'center'
              ? 'pop inset-x-3 top-[8vh] mx-auto max-h-[84vh] max-w-lg rounded-lg border'
              : 'slide-in inset-y-0 right-0 w-full max-w-lg border-l',
            p.className,
          )}
        >
          <header className="flex items-start gap-3 border-b px-5 py-3.5">
            <div className="min-w-0 flex-1">
              <RadixDialog.Title className="text-base font-semibold">{p.title}</RadixDialog.Title>
              {p.description && (
                <RadixDialog.Description className="text-[13px] text-muted">{p.description}</RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close">
                <X />
              </Button>
            </RadixDialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{p.children}</div>
          {p.footer && <footer className="flex justify-end gap-2 border-t px-5 py-3">{p.footer}</footer>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
export const Dialog = (props: PanelProps) => <Panel side="center" {...props} />;
export const Drawer = (props: PanelProps) => <Panel side="right" {...props} />;

interface ConfirmProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** Names the action, such as "Delete lead". */
  action: string;
  onConfirm: () => void;
  danger?: boolean;
}
export function Confirm({ open, onOpenChange, title, description, action, onConfirm, danger }: ConfirmProps) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-ink/25" />
        <AlertDialog.Content className={cn(popSurface, 'fixed inset-x-3 top-[20vh] mx-auto max-w-sm p-5')}>
          <AlertDialog.Title className="text-base font-semibold">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-muted">{description}</AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button>Cancel</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
                {action}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

export const DropdownMenu = Menu.Root;
export const DropdownMenuTrigger = Menu.Trigger;
export const DropdownMenuContent = ({ className, ...props }: ComponentProps<typeof Menu.Content>) => (
  <Menu.Portal>
    <Menu.Content
      sideOffset={4}
      align="end"
      collisionPadding={8}
      className={cn(popSurface, 'max-h-80 min-w-44 overflow-y-auto p-1', className)}
      {...props}
    />
  </Menu.Portal>
);
export const DropdownMenuItem = ({
  className,
  danger,
  ...props
}: ComponentProps<typeof Menu.Item> & { danger?: boolean }) => (
  <Menu.Item
    className={cn(
      'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-hover [&_svg]:size-4 [&_svg]:text-muted',
      danger && 'text-danger [&_svg]:text-danger',
      className,
    )}
    {...props}
  />
);
export const DropdownMenuLabel = ({ className, ...props }: ComponentProps<typeof Menu.Label>) => (
  <Menu.Label className={cn('px-2 py-1 text-xs text-muted', className)} {...props} />
);
export const DropdownMenuSeparator = () => <Menu.Separator className="my-1 h-px bg-line" />;

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;
export const PopoverContent = ({ className, ...props }: ComponentProps<typeof RadixPopover.Content>) => (
  <RadixPopover.Portal>
    <RadixPopover.Content
      sideOffset={6}
      align="start"
      collisionPadding={8}
      className={cn(popSurface, 'max-w-[calc(100vw-1rem)] p-3', className)}
      {...props}
    />
  </RadixPopover.Portal>
);

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content sideOffset={6} className="z-50 rounded-md bg-ink px-2 py-1 text-xs text-white">
            {label}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
