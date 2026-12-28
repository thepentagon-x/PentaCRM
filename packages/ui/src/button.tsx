'use client';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn';
import { Tooltip } from './tooltip';

export const buttonStyles = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-on-fill hover:bg-accent-strong',
        secondary: 'border bg-canvas hover:bg-hover',
        ghost: 'text-muted hover:bg-hover hover:text-ink',
        danger: 'bg-danger text-on-fill hover:bg-danger/90',
      },
      size: { sm: 'h-7 px-2 text-[13px]', md: 'h-8 px-3', icon: 'size-8', 'icon-sm': 'size-7' },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonStyles> {
  asChild?: boolean;
  /** Explains the button when pointed at. A button with only an icon shows its name by itself. */
  tip?: string;
}

export function Button({ className, variant, size, asChild, tip, type = 'button', ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button';
  const button = (
    <Comp className={cn(buttonStyles({ variant, size }), className)} {...(asChild ? {} : { type })} {...props} />
  );
  const label = tip ?? (size?.startsWith('icon') ? props['aria-label'] : undefined);
  return label ? <Tooltip label={label}>{button}</Tooltip> : button;
}
