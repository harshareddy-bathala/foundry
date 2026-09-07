import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Trash2 } from 'lucide-react';
import type { CommentDto, CommentsResponse } from '@retry/types';
import { MAX_COMMENT_LENGTH } from '@retry/types';
import { Button } from '../../components/ui/button.js';
import { Markdown } from '../../components/ui/markdown.js';
import { EmptyState, ErrorState, SkeletonList } from '../../components/ui/states.js';
import { ApiError } from '../../lib/api.js';
import { formatWhen } from '../../lib/when.js';
import { useAuth } from '../auth/AuthContext.js';
import { postKeys, socialApi } from './api.js';
import { Avatar } from './PostCard.js';

/**
 * The discussion (FR-SOCIAL-02/03/04).
 *
 * Exactly one level of nesting, which is a UI decision as much as a data one:
 * a reply to a reply on a phone is four indents deep and eleven characters
 * wide. The reply box therefore only ever appears on a root comment, and the
 * server refuses the third level in case anything else tries.
 *
 * Bodies are Markdown, rendered by the same component as the project
 * description — one renderer, so a code block looks the same in both places
 * and there is still no `dangerouslySetInnerHTML` anywhere in the app.
 */

export function CommentThread({
  postId,
  slug,
  canPost,
}: {
  postId: string;
  slug: string;
  /** Admins read the archive but do not take part in it. */
  canPost: boolean;
}) {
  const query = useQuery({
    queryKey: postKeys.comments(slug),
    queryFn: () => socialApi.comments(slug),
  });

  if (query.isPending) return <SkeletonList rows={3} />;
  if (query.isError) {
    return (
      <ErrorState
        title="Couldn't load the discussion."
        detail={query.error instanceof ApiError ? query.error.message : 'The server did not answer.'}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const { comments } = query.data;

  return (
    <div className="flex flex-col gap-4">
      {canPost && <CommentComposer postId={postId} slug={slug} autoFocus={false} />}

      {comments.length === 0 ? (
        <EmptyState
          title="No comments yet."
          icon={<MessageSquare size={20} strokeWidth={1.25} aria-hidden />}
        >
          {canPost
            ? 'Ask how something works, or say what you would build on top of it.'
            : 'Nobody has commented on this project yet.'}
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-4">
          {comments.map((comment) => (
            <li key={comment.id}>
              <Comment comment={comment} postId={postId} slug={slug} canPost={canPost} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Comment({
  comment,
  postId,
  slug,
  canPost,
  isReply = false,
}: {
  comment: CommentDto;
  postId: string;
  slug: string;
  canPost: boolean;
  isReply?: boolean;
}) {
  const queryClient = useQueryClient();
  const [replying, setReplying] = useState(false);

  const remove = useMutation({
    mutationFn: () => socialApi.deleteComment(comment.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: postKeys.comments(slug) });
      void queryClient.invalidateQueries({ queryKey: postKeys.detail(slug) });
    },
  });

  const replyCount = comment.replies.length;

  return (
    <article className="flex flex-col gap-2">
      <div className="flex items-start gap-2.5">
        <Link to={`/u/${comment.author.id}`} className="shrink-0 pt-0.5">
          <Avatar
            name={comment.author.name}
            url={comment.author.avatarUrl}
            id={comment.author.id}
            size={isReply ? 24 : 28}
          />
        </Link>

        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <Link
              to={`/u/${comment.author.id}`}
              className="font-display text-[13.5px] font-semibold tracking-tight text-ink hover:text-accent"
            >
              {comment.author.name}
            </Link>
            {/* FR-TEAM-05's badge. It changes how a reply reads — "we used a
                local queue" from the person who built it is an answer, from
                anyone else it is a guess. */}
            {comment.authorIsProjectTeam && (
              <span className="rounded-pill bg-accent-tint px-2 py-px font-mono text-[10px] uppercase tracking-wide text-accent">
                author
              </span>
            )}
            <span className="font-mono text-[11px] text-ink-muted">
              · {formatWhen(comment.createdAt)}
            </span>
          </p>

          <Markdown className="mt-1 text-[13.5px]">{comment.body}</Markdown>

          <div className="mt-1.5 flex items-center gap-3">
            {canPost && !isReply && (
              <button
                type="button"
                onClick={() => setReplying((open) => !open)}
                className="press font-mono text-[11px] text-ink-muted transition-colors hover:text-ink"
              >
                {replying ? 'Cancel' : 'Reply'}
              </button>
            )}
            {comment.canDelete && (
              <button
                type="button"
                disabled={remove.isPending}
                onClick={() => {
                  // Says what will actually happen. Deleting the head of a
                  // thread takes its replies with it, and finding that out
                  // afterwards is finding it out too late.
                  const message =
                    replyCount > 0
                      ? `Delete this comment and its ${replyCount} repl${replyCount === 1 ? 'y' : 'ies'}?`
                      : 'Delete this comment?';
                  if (window.confirm(message)) remove.mutate();
                }}
                className="press inline-flex items-center gap-1 font-mono text-[11px] text-ink-muted transition-colors hover:text-danger"
              >
                <Trash2 size={12} aria-hidden /> Delete
              </button>
            )}
            {remove.isError && (
              <span className="font-mono text-[11px] text-danger">
                {remove.error instanceof ApiError ? remove.error.message : 'That did not work.'}
              </span>
            )}
          </div>

          {replying && (
            <div className="mt-2">
              <CommentComposer
                postId={postId}
                slug={slug}
                parentCommentId={comment.id}
                autoFocus
                onDone={() => setReplying(false)}
              />
            </div>
          )}
        </div>
      </div>

      {replyCount > 0 && (
        // Indented by the avatar's width so replies line up under the person
        // being answered rather than under the page.
        <ul className="ml-[38px] flex flex-col gap-3 border-l border-edge pl-3.5">
          {comment.replies.map((reply) => (
            <li key={reply.id}>
              <Comment comment={reply} postId={postId} slug={slug} canPost={canPost} isReply />
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

function CommentComposer({
  postId,
  slug,
  parentCommentId,
  autoFocus,
  onDone,
}: {
  postId: string;
  slug: string;
  parentCommentId?: string;
  autoFocus: boolean;
  onDone?: () => void;
}) {
  const { user } = useAuth();
  const [body, setBody] = useState('');
  const queryClient = useQueryClient();

  const create = useMutation({
    mutationFn: () =>
      socialApi.comment(postId, {
        body: body.trim(),
        ...(parentCommentId ? { parentCommentId } : {}),
      }),
    onSuccess: () => {
      setBody('');
      void queryClient.invalidateQueries({ queryKey: postKeys.comments(slug) });
      // The count on the header comes from the post, not the thread.
      void queryClient.invalidateQueries({ queryKey: postKeys.detail(slug) });
      onDone?.();
    },
  });

  const trimmed = body.trim();
  const tooLong = trimmed.length > MAX_COMMENT_LENGTH;

  return (
    <form
      className="flex gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (trimmed && !tooLong) create.mutate();
      }}
    >
      {user && (
        <Avatar name={user.name} url={user.avatarUrl ?? null} id={user.id} size={28} className="mt-0.5" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <textarea
          value={body}
          autoFocus={autoFocus}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            // Enter alone inserts a newline — the body is Markdown, and a
            // paragraph break is a thing people want. Ctrl/Cmd+Enter sends.
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && trimmed && !tooLong) {
              event.preventDefault();
              create.mutate();
            }
          }}
          rows={parentCommentId ? 2 : 3}
          placeholder={parentCommentId ? 'Write a reply…' : 'Ask a question, or say what you liked.'}
          aria-label={parentCommentId ? 'Your reply' : 'Your comment'}
          className="w-full resize-y rounded-panel border border-edge bg-page px-3 py-2 text-[13.5px] leading-relaxed text-ink placeholder:text-ink-muted/60 focus:border-accent/60 focus:outline-none"
        />
        <div className="flex items-center gap-3">
          <Button size="sm" type="submit" disabled={!trimmed || tooLong || create.isPending}>
            {create.isPending ? 'Posting…' : parentCommentId ? 'Reply' : 'Comment'}
          </Button>
          {onDone && (
            <button
              type="button"
              onClick={onDone}
              className="press font-mono text-[11px] text-ink-muted hover:text-ink"
            >
              Cancel
            </button>
          )}
          <span className="ml-auto font-mono text-[11px] text-ink-muted">
            {tooLong ? (
              <span className="text-danger">
                {trimmed.length - MAX_COMMENT_LENGTH} over the limit
              </span>
            ) : (
              // Spelled out rather than ⌘↵: the glyphs are Mac-only, and IBM
              // Plex Mono renders one of them as a box on Linux.
              'Markdown · Ctrl+Enter to send'
            )}
          </span>
        </div>
        {create.isError && (
          <p className="text-[12.5px] text-danger">
            {create.error instanceof ApiError ? create.error.message : 'That comment did not post.'}
          </p>
        )}
      </div>
    </form>
  );
}

/** Exported for the detail page's tab badge, which counts roots and replies. */
export function totalComments(data: CommentsResponse | undefined): number {
  return data?.total ?? 0;
}
