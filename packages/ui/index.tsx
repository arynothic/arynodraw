import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...values: ClassValue[]) => twMerge(clsx(values));

const buttonVariants = cva('ui-button', {
  variants: { variant: { default: 'ui-primary', outline: 'ui-outline', ghost: 'ui-ghost', danger: 'ui-danger' },
    size: { default: '', sm: 'ui-small', icon: 'ui-icon' } },
  defaultVariants: { variant: 'default', size: 'default' },
});
export function Button({ className, variant, size, asChild, ...props }:
  React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot data-slot="button" className={classes} {...(props as React.ComponentProps<typeof Slot>)} />;
  return <button data-slot="button" className={classes} {...props} />;
}
export function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return <input data-slot="input" className={cn('ui-input', className)} {...props} />;
}
