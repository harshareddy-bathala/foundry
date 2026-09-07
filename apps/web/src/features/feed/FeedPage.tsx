import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Plus, SearchX, UserCog } from 'lucide-react';
import type { FeedFilters, FeedMode } from '@retry/types';
import {
  FEED_MODES,
  FEED_MODE_DESCRIPTIONS,
  FEED_MODE_LABELS,
  IMPLEMENTED_FEED_MODES,
} from '@retry/types';
import { buttonClass } from '../../components/ui.js';
import { EmptyState, ErrorState, SkeletonCards } from '../../components/ui/states.js';
import { Tabs, type TabItem } from '../../components/ui/tabs.js';
import { ApiError } from '../../lib/api.js';
import { useDocumentTitle } from '../../lib/title.js';
import { useAuth } from '../auth/AuthContext.js';
import { feedApi, postKeys } from '../posts/api.js';
import { PostCard } from '../posts/PostCard.js';
import { FilterBar } from './FilterBar.js';

/**
 * The feed (FR-FEED-01/02/03/04).
 *
 * Three decisions worth stating.
 *
 * **All five modes are live.** The tab row used to render four of them
 * disabled with "arrives in Phase 2"; they rank now. `isImplemented` stays
 * because it is what turns an unbuilt mode into a disabled tab rather than a
 * 409, and the Idea Hub will want the same thing.
 *
 * **Each mode says what it is.** A row of five nouns is five guesses — "For
 * You" and "Discover" mean nothing until someone tells you, and the line under
 * the tabs is cheaper than learning by clicking.
 *
 * **Filters live in the URL.** A filtered feed is a thing students send each
 * other ("everything CSE did in S6"), and a filter held in component state is a
 * link that arrives showing something else.
 */

// The prototype's order, which is not the enum's: Latest is the honest default
// and sits last, where a reader lands when nothing else is ranked yet.
const MODE_ORDER: readonly FeedMode[] = [
  'for-you',
  'department',
  'discover',
  'trending',
  'latest',
];

function isImplemented(mode: FeedMode): boolean {
  return (IMPLEMENTED_FEED_MODES as readonly FeedMode[]).includes(mode);
}

/** URL → filters. Unknown or malformed values are dropped, never thrown on. */
function readFilters(params: URLSearchParams): FeedFilters {
  const semester = Number(params.get('semester'));
  const tech = params.getAll('tech').filter(Boolean).slice(0, 5);
  return {
    department: params.get('department') ?? undefined,
    projectType: (params.get('projectType') as FeedFilters['projectType']) ?? undefined,
    domain: (params.get('domain') as FeedFilters['domain']) ?? undefined,
    semester: Number.isInteger(semester) && semester >= 1 && semester <= 8 ? semester : undefined,
    tech: tech.length > 0 ? tech : undefined,
    q: params.get('q') ?? undefined,
  };
}

export default function FeedPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const mode: FeedMode = (() => {
    const raw = params.get('mode') as FeedMode | null;
    return raw && FEED_MODES.includes(raw) && isImplemented(raw) ? raw : 'latest';
  })();

  // Re-derived from the URL rather than mirrored in state, so Back moves the
  // feed rather than only the address bar.
  const filters = useMemo(() => readFilters(params), [params]);

  const setFilters = useCallback(
    (next: FeedFilters) => {
      const search = new URLSearchParams();
      if (mode !== 'latest') search.set('mode', mode);
      if (next.department) search.set('department', next.department);
      if (next.projectType) search.set('projectType', next.projectType);
      if (next.domain) search.set('domain', next.domain);
      if (next.semester !== undefined) search.set('semester', String(next.semester));
      if (next.q) search.set('q', next.q);
      for (const tech of next.tech ?? []) search.append('tech', tech);
      // replace, not push: typing in the search box must not bury the previous
      // page under twenty history entries.
      setParams(search, { replace: true });
    },
    [mode, setParams],
  );

  useDocumentTitle(filters.q ? `${filters.q} — search` : FEED_MODE_LABELS[mode]);

  const facets = useQuery({
    queryKey: postKeys.facets(),
    queryFn: () => feedApi.facets().then((r) => r.facets),
    staleTime: 60_000,
  });

  const feed = useInfiniteQuery({
    queryKey: postKeys.feed(mode, filters),
    queryFn: ({ pageParam }) => feedApi.page(mode, filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

  const { fetchNextPage, hasNextPage, isFetchingNextPage } = feed;

  // IntersectionObserver rather than a scroll handler: no listener on the
  // window, and it keeps working inside whatever the shell's scroll container
  // turns out to be.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: '400px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const posts = feed.data?.pages.flatMap((page) => page.items) ?? [];
  const canPost = user?.role === 'student';
  const filtered = Object.values(filters).some((v) => v !== undefined);

  const tabs: TabItem<FeedMode>[] = MODE_ORDER.map((value) => ({
    value,
    label: FEED_MODE_LABELS[value],
    disabled: !isImplemented(value),
    title: isImplemented(value) ? FEED_MODE_DESCRIPTIONS[value] : 'Not available yet',
  }));

  // Only the first page carries it; every page of one scroll agrees anyway.
  const needsProfile = feed.data?.pages[0]?.needsProfile;

  return (
    <div className="flex flex-col gap-5">
      <Tabs
        items={tabs}
        value={mode}
        label="Feed mode"
        onChange={(next) => {
          const search = new URLSearchParams(params);
          if (next === 'latest') search.delete('mode');
          else search.set('mode', next);
          setParams(search, { replace: true });
        }}
      />

      <p className="-mt-2 text-[13px] text-ink-muted">{FEED_MODE_DESCRIPTIONS[mode]}</p>

      {/* The server says when a mode could not be personalised, because only
          the server knows the difference between "no projects" and "we do not
          know which department you are in". */}
      {needsProfile === 'department' && (
        <div className="flex flex-wrap items-center gap-3 rounded-panel border border-edge bg-well px-4 py-3">
          <UserCog size={16} aria-hidden className="shrink-0 text-ink-muted" />
          <p className="min-w-0 flex-1 text-[13px] text-ink-muted">
            {mode === 'department'
              ? 'This tab shows your own department — your profile does not say which one that is yet.'
              : 'Add your department to your profile and this ranking gets a lot better.'}
          </p>
          <Link to="/onboarding" className={buttonClass('secondary', 'sm')}>
            Add it
          </Link>
        </div>
      )}

      <FilterBar facets={facets.data} filters={filters} onChange={setFilters} />

      {feed.isError ? (
        <ErrorState
          title="Couldn't load the feed."
          detail={feed.error instanceof ApiError ? feed.error.message : 'The server did not answer.'}
          onRetry={() => void feed.refetch()}
        />
      ) : feed.isPending ? (
        <FeedGrid>
          <SkeletonCards count={4} />
        </FeedGrid>
      ) : posts.length === 0 ? (
        needsProfile === 'department' && mode === 'department' ? null : filtered ? (
          <EmptyState
            title="No project matches those filters."
            icon={<SearchX size={22} strokeWidth={1.25} aria-hidden />}
            action={
              <button
                type="button"
                onClick={() => setFilters({})}
                className={buttonClass('secondary', 'md')}
              >
                Clear filters
              </button>
            }
          >
            The archive has {facets.data?.total ?? 0} published project
            {facets.data?.total === 1 ? '' : 's'} — try widening one of them.
          </EmptyState>
        ) : (
          <EmptyState
            title="Nothing has been published yet."
            action={
              canPost ? (
                <Link to="/posts/new" className={buttonClass('primary', 'md')}>
                  <Plus size={15} aria-hidden /> Post the first project
                </Link>
              ) : undefined
            }
          >
            {canPost
              ? 'Every archive starts empty. Yours does not have to stay that way.'
              : 'Students have not posted anything yet. Check back soon.'}
          </EmptyState>
        )
      ) : (
        <FeedGrid>
          {posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </FeedGrid>
      )}

      <div ref={sentinelRef} aria-hidden className="h-px" />
      {isFetchingNextPage && (
        <FeedGrid>
          <SkeletonCards count={2} />
        </FeedGrid>
      )}
      {!feed.isPending && !hasNextPage && posts.length > 0 && (
        <p className="py-2 text-center font-mono text-[11px] text-ink-muted">
          That&apos;s everything — you&apos;re all caught up.
        </p>
      )}
    </div>
  );
}

/**
 * Two columns from the `md` breakpoint, as the design has it.
 *
 * Columns rather than a row-aligned grid: cards differ in height (a cover, a
 * two-line title, four tags or none), and a row grid stretches every card in a
 * row to the tallest one, which leaves a band of dead space under the short
 * ones. `columns` lets each card be its own height.
 */
function FeedGrid({ children }: { children: ReactNode }) {
  return (
    <div className="gap-4 md:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid">{children}</div>
  );
}
