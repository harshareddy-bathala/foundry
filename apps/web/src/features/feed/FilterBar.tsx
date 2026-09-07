import { useEffect, useRef, useState } from 'react';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import type { FeedFacetsDto, FeedFilters } from '@retry/types';
import { PROJECT_TYPE_LABELS } from '@retry/types';
import { cn } from '../../lib/cn.js';

/**
 * FR-FEED-03's filter row: Dept · Type · Stack · Domain · Sem, plus search.
 *
 * Every option comes from `GET /feed/facets`, which counts what the archive
 * actually holds. Offering "Mechatronics (0)" from an enum is a filter that
 * can only ever disappoint, and in a college of six departments the empty
 * options would outnumber the real ones for the first year.
 */

type DropdownProps<T extends string | number> = {
  label: string;
  value: T | undefined;
  options: { value: T; count: number; label?: string }[];
  onChange: (value: T | undefined) => void;
};

function Dropdown<T extends string | number>({ label, value, options, onChange }: DropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const active = value !== undefined;
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  // A filter with one possible answer is not a filter — it is a label that
  // narrows nothing, and five of them is a bar that looks busier than it is.
  if (options.length < 2 && !active) return null;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-pill border px-3 font-mono text-[11.5px] transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
          active
            ? 'border-accent/50 bg-accent-tint text-accent'
            : 'border-edge text-ink-muted hover:border-ink-muted/50 hover:text-ink',
        )}
      >
        {active ? (selected?.label ?? String(value)) : label}
        {active && (
          <X
            size={12}
            aria-hidden
            onClick={(event) => {
              // Clearing must not also open the menu you were closing.
              event.stopPropagation();
              onChange(undefined);
              setOpen(false);
            }}
          />
        )}
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute left-0 z-popover mt-1.5 max-h-72 w-max min-w-[11rem] overflow-y-auto rounded-panel border border-edge bg-surface py-1 shadow-lift"
        >
          {options.map((option) => (
            <li key={String(option.value)}>
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                onClick={() => {
                  onChange(option.value === value ? undefined : option.value);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left text-[13px] transition-colors hover:bg-well',
                  option.value === value ? 'text-accent' : 'text-ink',
                )}
              >
                <span className="truncate">{option.label ?? String(option.value)}</span>
                <span className="font-mono text-[11px] text-ink-muted">{option.count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type FilterBarProps = {
  facets: FeedFacetsDto | undefined;
  filters: FeedFilters;
  onChange: (next: FeedFilters) => void;
};

export function FilterBar({ facets, filters, onChange }: FilterBarProps) {
  // The search box is uncontrolled between keystrokes and debounced, because a
  // query per character is a query per character.
  const [draft, setDraft] = useState(filters.q ?? '');
  useEffect(() => setDraft(filters.q ?? ''), [filters.q]);
  useEffect(() => {
    const trimmed = draft.trim();
    const next = trimmed.length >= 2 ? trimmed : undefined;
    if (next === filters.q) return;
    const timer = setTimeout(() => onChange({ ...filters, q: next }), 300);
    return () => clearTimeout(timer);
  }, [draft, filters, onChange]);

  const set = <K extends keyof FeedFilters>(key: K, value: FeedFilters[K]): void =>
    onChange({ ...filters, [key]: value });

  const activeCount = [
    filters.department,
    filters.projectType,
    filters.domain,
    filters.semester,
    filters.q,
    ...(filters.tech ?? []),
  ].filter((v) => v !== undefined && v !== '').length;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-8 shrink-0 items-center gap-1.5 font-mono text-[11px] uppercase tracking-wide text-ink-muted">
          <SlidersHorizontal size={13} aria-hidden />
          filter
        </span>

        <Dropdown
          label="Dept"
          value={filters.department}
          options={facets?.departments ?? []}
          onChange={(value) => set('department', value)}
        />
        <Dropdown
          label="Type"
          value={filters.projectType}
          options={(facets?.projectTypes ?? []).map((o) => ({
            ...o,
            label: PROJECT_TYPE_LABELS[o.value],
          }))}
          onChange={(value) => set('projectType', value)}
        />
        <Dropdown
          label="Domain"
          value={filters.domain}
          options={facets?.domains ?? []}
          onChange={(value) => set('domain', value)}
        />
        <Dropdown
          label="Sem"
          value={filters.semester}
          options={(facets?.semesters ?? []).map((o) => ({ ...o, label: `Semester ${o.value}` }))}
          onChange={(value) => set('semester', value)}
        />
        <Dropdown
          label="Stack"
          value={filters.tech?.[0]}
          options={facets?.tech ?? []}
          onChange={(value) => set('tech', value === undefined ? undefined : [value])}
        />

        <label className="relative ml-auto min-w-0 flex-1 sm:max-w-[16rem] sm:flex-none">
          <Search
            size={13}
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
          />
          <input
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search projects"
            aria-label="Search projects"
            className="h-8 w-full rounded-pill border border-edge bg-well pl-8 pr-3 font-mono text-[11.5px] text-ink placeholder:text-ink-muted focus:border-accent/50 focus:outline-none"
          />
        </label>
      </div>

      {activeCount > 0 && (
        <button
          type="button"
          onClick={() => onChange({})}
          className="press self-start font-mono text-[11px] text-accent hover:underline"
        >
          clear {activeCount} filter{activeCount === 1 ? '' : 's'}
        </button>
      )}
    </div>
  );
}
