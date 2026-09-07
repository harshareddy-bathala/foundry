import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.js';
import { Button } from './button.js';

// Loading, empty and failed are three different things and used to be drawn as
// one — or as nothing at all. Across the whole app there was exactly one
// `isError` and zero `isLoading`, so a failed request was indistinguishable
// from an empty result: the rooms list showed "No rooms yet" when the API was
// down, and chat flashed "No messages yet. Say hi!" on every single open.
//
// Every data view is required to render all three (CONVENTIONS.md §4), so the
// cost of doing it right has to be one import and one line.

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block h-4 w-4 animate-spin rounded-pill border-2 border-edge border-t-accent',
        className,
      )}
    />
  );
}

/** A grey block standing in for content that is on its way. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn('block animate-pulse rounded-control bg-edge/60', className)} />
  );
}

/** Rows of skeleton, for a list whose shape is known before its contents are. */
export function SkeletonList({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2', className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  );
}

/**
 * Post cards, mid-load.
 *
 * Shaped like the card it replaces — author row, 16:9 cover band, title, tags,
 * footer — because a skeleton whose proportions are wrong produces a visible
 * jump when the real content lands, which is the thing skeletons exist to
 * avoid.
 *
 * Returns bare cards rather than a wrapper, so it drops straight into the
 * feed's column layout instead of becoming one tall un-splittable block.
 */
export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          role="status"
          aria-label="Loading projects"
          className="rounded-panel border border-edge bg-surface"
        >
          <div className="flex items-center gap-2.5 p-3.5 pb-3">
            <Skeleton className="h-7 w-7 rounded-pill" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-2.5 w-44" />
            </div>
          </div>
          <div className="px-3.5">
            <Skeleton className="aspect-video w-full rounded-card" />
          </div>
          <div className="flex flex-col gap-2 p-3.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
            <div className="mt-1 flex gap-1.5">
              <Skeleton className="h-[22px] w-20 rounded-pill" />
              <Skeleton className="h-[22px] w-16 rounded-pill" />
              <Skeleton className="h-[22px] w-14 rounded-pill" />
            </div>
          </div>
          <div className="flex gap-4 border-t border-edge px-3.5 py-2.5">
            <Skeleton className="h-3 w-8" />
            <Skeleton className="h-3 w-8" />
            <Skeleton className="h-3 w-8" />
          </div>
        </div>
      ))}
    </>
  );
}

/** A whole route on its way in. Used instead of `Suspense fallback={null}`. */
export function RouteFallback({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-ink-muted"
    >
      <Spinner className="h-6 w-6" />
      <p className="font-mono text-xs">{label}</p>
    </div>
  );
}

type EmptyStateProps = {
  title: string;
  children?: ReactNode;
  /** The one thing to do about it. An empty state without an exit is a dead end. */
  action?: ReactNode;
  icon?: ReactNode;
};

export function EmptyState({ title, children, action, icon }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-panel border border-dashed border-edge px-6 py-10 text-center">
      {icon && <div className="text-ink-muted">{icon}</div>}
      <p className="font-display text-sm font-medium text-ink">{title}</p>
      {children && <div className="max-w-sm text-xs text-ink-muted">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

type ErrorStateProps = {
  title?: string;
  detail?: string;
  onRetry?: () => void;
  className?: string;
};

export function ErrorState({
  title = 'That didn’t load',
  detail,
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-start gap-2 rounded-panel border border-danger/40 bg-danger-tint px-4 py-3',
        className,
      )}
    >
      <p className="text-sm text-ink">{title}</p>
      {detail && <p className="font-mono text-[11px] text-ink-muted">{detail}</p>}
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
