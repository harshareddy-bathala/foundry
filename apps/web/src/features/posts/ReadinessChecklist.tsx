import { Check, Circle } from 'lucide-react';
import type { ReadinessDto } from '@retry/types';
import { READINESS_ITEMS, readinessScore } from './readiness.js';

/**
 * FR-POST-08: non-blocking, draft-only, informational.
 *
 * Drawn as a nudge rather than a gate — every item is optional, so an
 * unchecked row states what it would add, and nothing here disables Publish.
 */
export function ReadinessChecklist({ readiness }: { readiness: ReadinessDto }) {
  const { done, total } = readinessScore(readiness);

  return (
    <section className="flex flex-col gap-3 rounded-panel border border-edge bg-well p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display text-sm font-semibold text-ink">Readiness</h2>
        <span className="font-mono text-[11px] text-ink-muted">
          {done} of {total}
        </span>
      </div>

      <ul className="flex flex-col gap-1.5">
        {READINESS_ITEMS.map((item) => {
          const ok = readiness[item.key];
          return (
            <li key={item.key} className="flex items-start gap-2 text-sm">
              {ok ? (
                <Check size={15} aria-hidden className="mt-0.5 shrink-0 text-success" />
              ) : (
                <Circle size={15} aria-hidden className="mt-0.5 shrink-0 text-ink-muted" />
              )}
              {/* Checked items are muted, not struck through: a line through
                  "Title set" reads as cancelled rather than done. */}
              <span className={ok ? 'text-ink-muted' : 'text-ink'}>
                {item.label}
                {!ok && <span className="block text-xs text-ink-muted">{item.hint}</span>}
              </span>
            </li>
          );
        })}
      </ul>

      <p className="font-mono text-[11px] text-ink-muted">
        None of this is required — publish whenever you&apos;re ready.
      </p>
    </section>
  );
}
