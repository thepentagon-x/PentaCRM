'use client';
import { Check, Minus } from 'lucide-react';
import { Checkbox as RadixCheckbox, Switch as RadixSwitch } from 'radix-ui';
import { cloneElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { cn } from './cn';

const control =
  'w-full rounded-md border border-line-strong bg-canvas px-2.5 text-sm placeholder:text-muted/80 disabled:bg-shell disabled:text-muted aria-invalid:border-danger';

export const Input = ({ className, ...props }: ComponentProps<'input'>) => (
  <input className={cn(control, 'h-8', className)} {...props} />
);
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => (
  <textarea className={cn(control, 'min-h-20 py-1.5', className)} {...props} />
);
/** The browser's own select: keyboard, screen reader and mobile pickers come free. */
export const Select = ({ className, ...props }: ComponentProps<'select'>) => (
  <select className={cn(control, 'h-8 pr-7', className)} {...props} />
);

export function Checkbox({ className, ...props }: ComponentProps<typeof RadixCheckbox.Root>) {
  return (
    <RadixCheckbox.Root
      className={cn(
        'grid size-4 shrink-0 place-items-center rounded-sm border border-line-strong bg-canvas text-on-fill data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent',
        className,
      )}
      {...props}
    >
      <RadixCheckbox.Indicator>
        {props.checked === 'indeterminate' ? <Minus className="size-3" /> : <Check className="size-3" />}
      </RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
  );
}

export function Switch({ className, ...props }: ComponentProps<typeof RadixSwitch.Root>) {
  return (
    <RadixSwitch.Root
      className={cn(
        'h-5 w-9 shrink-0 rounded-full bg-line-strong p-0.5 transition-colors data-[state=checked]:bg-accent disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <RadixSwitch.Thumb className="block size-4 rounded-full bg-canvas transition-transform data-[state=checked]:translate-x-4" />
    </RadixSwitch.Root>
  );
}

interface FieldProps {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  className?: string;
  children: ReactElement<{ id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }>;
}

/** Ties a label, hint and error to one control. */
export function Field({ label, error, hint, required, className, children }: FieldProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const note = error ?? hint;
  return (
    <div className={cn('grid content-start gap-1', className)}>
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {cloneElement(children, {
        id,
        'aria-invalid': !!error || undefined,
        'aria-describedby': note ? noteId : undefined,
      })}
      {note && (
        <p
          id={noteId}
          role={error ? 'alert' : undefined}
          className={cn('text-xs', error ? 'text-danger' : 'text-muted')}
        >
          {note}
        </p>
      )}
    </div>
  );
}
