import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { buttonClass } from '../../components/ui.js';
import { EmptyState, ErrorState, SkeletonCards } from '../../components/ui/states.js';
import { ApiError } from '../../lib/api.js';
import { useAuth } from '../auth/AuthContext.js';
import { feedApi, postKeys } from '../posts/api.js';
import { PostCard } from '../posts/PostCard.js';

/**
 * The Latest feed (FR-FEED-02 latest mode, FR-FEED-04 infinite scroll).
 *
 * Paging is keyset, so `getNextPageParam` hands back the server's opaque cursor
 * rather than a page number — the server refuses to invent one, because an
 * offset feed repeats a post whenever someone publishes mid-scroll.
 */
export default function FeedPage() {
  const { user } = useAuth();
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const feed = useInfiniteQuery({
    queryKey: postKeys.feed(),
    queryFn: ({ pageParam }) => feedApi.latest(pageParam),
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

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-display text-xl font-semibold text-ink">Latest</h1>
        <p className="text-sm text-ink-muted">Everything the college has published, newest first.</p>
      </div>

      {feed.isError ? (
        <ErrorState
          title="Couldn't load the feed."
          detail={feed.error instanceof ApiError ? feed.error.message : 'The server did not answer.'}
          onRetry={() => void feed.refetch()}
        />
      ) : feed.isPending ? (
        <SkeletonCards count={4} />
      ) : posts.length === 0 ? (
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
      ) : (
        <div className="flex flex-col gap-4">
          {posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      )}

      <div ref={sentinelRef} aria-hidden className="h-px" />
      {isFetchingNextPage && <SkeletonCards count={1} />}
      {!feed.isPending && !hasNextPage && posts.length > 0 && (
        <p className="text-center font-mono text-[11px] text-ink-muted">
          That&apos;s everything — you&apos;re all caught up.
        </p>
      )}
    </div>
  );
}
