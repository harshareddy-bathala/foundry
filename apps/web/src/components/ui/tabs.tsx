import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.js';

/**
 * The underline tab row the design uses in three places — feed modes, the
 * detail page's Comments/Team split, and the profile's Posts/Team/Drafts.
 *
 * Underline rather than a pill group, deliberately: a pill group reads as a
 * filter you are adding, an underline reads as a place you are standing. The
 * design uses pills for filters and underlines for navigation, and mixing them
 * is how a reader stops being able to tell those apart at a glance.
 *
 * Rendered as a real tablist so arrow keys work: the roving-tabindex is what
 * makes five tabs one stop rather than five.
 */
export type TabItem<T extends string> = {
  value: T;
  label: string;
  /** Rendered small and dim after the label — a count, never a sentence. */
  badge?: ReactNode;
  /** Present but not choosable. Kept visible because absence is not an answer. */
  disabled?: boolean;
  title?: string;
};

type TabsProps<T extends string> = {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
};

export function Tabs<T extends string>({ items, value, onChange, label, className }: TabsProps<T>) {
  const enabled = items.filter((item) => !item.disabled);

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (delta === 0) return;
    event.preventDefault();
    const index = enabled.findIndex((item) => item.value === value);
    const next = enabled[(index + delta + enabled.length) % enabled.length];
    if (next) onChange(next.value);
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      // Scrolls sideways rather than wrapping: five modes wrapping to two rows
      // on a phone pushes the feed down a whole line for no gain.
      className={cn(
        'flex items-center gap-1 overflow-x-auto border-b border-edge [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            role="tab"
            type="button"
            title={item.title}
            aria-selected={active}
            aria-disabled={item.disabled || undefined}
            tabIndex={active ? 0 : -1}
            onClick={() => !item.disabled && onChange(item.value)}
            className={cn(
              'shrink-0 border-b-2 px-3 pb-2.5 pt-1 font-display text-[13.5px] tracking-tight transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
              active
                ? 'border-accent font-semibold text-accent'
                : 'border-transparent font-medium text-ink-muted hover:text-ink',
              item.disabled && 'cursor-not-allowed opacity-45 hover:text-ink-muted',
            )}
          >
            {item.label}
            {item.badge !== undefined && item.badge !== null && (
              <span className="ml-1.5 font-mono text-[11px] font-normal opacity-70">
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
