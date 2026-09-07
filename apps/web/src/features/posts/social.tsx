import { useCallback, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowBigUp, Bookmark, Check, Link2 } from 'lucide-react';
import type { PostCardDto } from '@retry/types';
import { cn } from '../../lib/cn.js';
import { postKeys, socialApi } from './api.js';

/**
 * Upvote, save and share (FR-SOCIAL-01, 05, 06).
 *
 * These three are the only controls in the app that a reader presses casually,
 * often, and on a phone connection — so they are optimistic, and the optimism
 * is corrected by the server's own number rather than by a refetch.
 *
 * **The feed is deliberately NOT invalidated by an upvote.** For You, Discover
 * and Trending order on the count that just changed; refetching would re-sort
 * the page under the reader's thumb and move the card they were looking at.
 * The count is corrected the next time the list is loaded, which is the moment
 * a reorder is expected anyway.
 */

type SocialState = {
  upvoted: boolean;
  upvoteCount: number;
  saved: boolean;
  setUpvote: (next: boolean) => void;
  setSaved: (next: boolean) => void;
  pending: boolean;
};

export function usePostSocial(post: PostCardDto): SocialState {
  const queryClient = useQueryClient();
  // `undefined` means "no local opinion — show what the server last said".
  const [upvote, setUpvoteLocal] = useState<{ on: boolean; count: number } | undefined>();
  const [saved, setSavedLocal] = useState<boolean | undefined>();

  const upvoted = upvote?.on ?? post.viewerHasUpvoted;
  const upvoteCount = upvote?.count ?? post.upvoteCount;

  /** Keeps an open detail page in step with a press made on its own card. */
  const patchDetail = useCallback(
    (patch: Partial<PostCardDto>) => {
      queryClient.setQueryData<{ post: PostCardDto }>(postKeys.detail(post.slug), (old) =>
        old ? { ...old, post: { ...old.post, ...patch } } : old,
      );
      queryClient.setQueryData<{ post: PostCardDto }>(postKeys.detail(post.id), (old) =>
        old ? { ...old, post: { ...old.post, ...patch } } : old,
      );
    },
    [queryClient, post.slug, post.id],
  );

  const upvoteMutation = useMutation({
    mutationFn: (next: boolean) => socialApi.setUpvote(post.id, next),
    onSuccess: (result) => {
      setUpvoteLocal({ on: result.upvoted, count: result.upvoteCount });
      patchDetail({ viewerHasUpvoted: result.upvoted, upvoteCount: result.upvoteCount });
    },
    // Put the reader back where they were. A count that stays wrong after a
    // failed request is worse than one that never moved.
    onError: () => setUpvoteLocal(undefined),
  });

  const saveMutation = useMutation({
    mutationFn: (next: boolean) => socialApi.setSave(post.id, next),
    onSuccess: (result) => {
      setSavedLocal(result.saved);
      patchDetail({ viewerHasSaved: result.saved });
      // The Saved tab is a list this directly adds to or removes from, so it
      // is the one thing that must not stay stale.
      void queryClient.invalidateQueries({ queryKey: postKeys.saved() });
    },
    onError: () => setSavedLocal(undefined),
  });

  return {
    upvoted,
    upvoteCount,
    saved: saved ?? post.viewerHasSaved,
    pending: upvoteMutation.isPending || saveMutation.isPending,
    setUpvote: (next) => {
      setUpvoteLocal({ on: next, count: upvoteCount + (next ? 1 : -1) });
      upvoteMutation.mutate(next);
    },
    setSaved: (next) => {
      setSavedLocal(next);
      saveMutation.mutate(next);
    },
  };
}

const ACTION_BASE =
  'press inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 font-mono text-[12px] transition-colors ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-page';

export function UpvoteButton({
  upvoted,
  count,
  onChange,
  size = 'sm',
}: {
  upvoted: boolean;
  count: number;
  onChange: (next: boolean) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <button
      type="button"
      // `aria-pressed`, not a label that changes: a toggle whose accessible
      // name flips between "Upvote" and "Remove upvote" is announced as a
      // different control each time it is pressed.
      aria-pressed={upvoted}
      aria-label={`Upvote — ${count} so far`}
      onClick={() => onChange(!upvoted)}
      className={cn(
        ACTION_BASE,
        size === 'md' && 'px-3 py-1.5 text-[13px]',
        upvoted
          ? 'border-accent/50 bg-accent-tint text-accent'
          : 'border-edge text-ink-muted hover:border-accent/40 hover:text-ink',
      )}
    >
      <ArrowBigUp
        size={size === 'md' ? 17 : 15}
        aria-hidden
        // Filled once pressed: at this size the outline alone is not a
        // reliable difference, especially in the light theme.
        fill={upvoted ? 'currentColor' : 'none'}
      />
      {count}
    </button>
  );
}

export function SaveButton({
  saved,
  onChange,
  size = 'sm',
}: {
  saved: boolean;
  onChange: (next: boolean) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label="Save this project"
      title={saved ? 'Saved to your profile' : 'Save for later'}
      onClick={() => onChange(!saved)}
      className={cn(
        ACTION_BASE,
        size === 'md' && 'px-3 py-1.5 text-[13px]',
        saved
          ? 'border-accent/50 bg-accent-tint text-accent'
          : 'border-edge text-ink-muted hover:border-accent/40 hover:text-ink',
      )}
    >
      <Bookmark
        size={size === 'md' ? 15 : 14}
        aria-hidden
        fill={saved ? 'currentColor' : 'none'}
      />
      <span className={size === 'md' ? '' : 'sr-only'}>{saved ? 'Saved' : 'Save'}</span>
    </button>
  );
}

/**
 * FR-SOCIAL-06 — copy the canonical URL.
 *
 * `location.origin` rather than a configured base: the link a student shares
 * has to be the host they are actually on, and this app is deployed under more
 * than one (localhost, staging, the college domain).
 *
 * The clipboard API needs a secure context and can be refused outright, so a
 * failure falls back to selecting the text — the reader can still copy it, and
 * a button that silently does nothing is the one outcome to avoid.
 */
export function ShareButton({ slug, className }: { slug: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const url = `${window.location.origin}/posts/${slug}`;

  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setState('copied');
        } catch {
          setState('failed');
          window.prompt('Copy this link:', url);
        }
        window.setTimeout(() => setState('idle'), 2000);
      }}
      title={url}
      className={cn(
        ACTION_BASE,
        'border-edge text-ink-muted hover:border-accent/40 hover:text-ink',
        className,
      )}
    >
      {state === 'copied' ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
      {state === 'copied' ? 'Copied' : 'Share'}
      {/* Announced without moving anything: the icon swap alone is invisible
          to a screen reader. */}
      <span role="status" className="sr-only">
        {state === 'copied' ? 'Link copied to clipboard' : ''}
      </span>
    </button>
  );
}
