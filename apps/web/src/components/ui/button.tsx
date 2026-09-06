import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/cn.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

/**
 * `text-accent-ink`, never `text-white`.
 *
 * White on the copper accent (#e2935e) is about 1.9:1 — a WCAG failure at any
 * size — and it was written that way at six call sites while the correct token
 * was used at others, so the same button existed in two incompatible versions.
 * `--accent-ink` (#1a1208) is about 9.4:1 on the same background.
 */
const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:opacity-90',
  secondary: 'border border-edge bg-surface text-ink hover:bg-accent-tint',
  ghost: 'text-ink-muted hover:bg-well hover:text-ink',
  danger: 'bg-danger text-danger-ink hover:opacity-90',
};

/**
 * Fixed heights, not vertical padding.
 *
 * A pill's silhouette is its height, so a row of buttons whose padding differs
 * by a pixel reads as ragged in a way a rectangle hides. The design uses two
 * sizes and only two: 36px for actions and 32px for chips and filters.
 */
const SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[12.5px]',
  md: 'h-9 px-3.5 text-[13px]',
};

// Every button in the design is a full pill (`rounded-full` on all 13 button
// classes in the prototype's own markup), and `press` gives the 0.96 scale on
// tap that makes a pill feel like a physical control.
const BASE =
  'press inline-flex shrink-0 items-center justify-center gap-1.5 rounded-pill font-display font-semibold tracking-tight transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-page ' +
  'disabled:cursor-not-allowed disabled:opacity-60';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={cn(BASE, VARIANT[variant], SIZE[size], className)}
    />
  );
}

/** Style-only, for the places that must be an anchor or a router `<Link>`. */
export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  className?: string,
): string {
  return cn(BASE, VARIANT[variant], SIZE[size], className);
}
