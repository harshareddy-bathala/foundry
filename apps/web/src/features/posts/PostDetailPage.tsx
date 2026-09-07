import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowBigUp,
  ArrowLeft,
  ExternalLink,
  GitFork,
  Github,
  MessageSquare,
  Pencil,
  Video,
} from 'lucide-react';
import type { PostDetailDto } from '@retry/types';
import { PROJECT_TYPE_LABELS } from '@retry/types';
import { buttonClass } from '../../components/ui.js';
import { Button } from '../../components/ui/button.js';
import { Markdown } from '../../components/ui/markdown.js';
import { EmptyState, ErrorState, RouteFallback } from '../../components/ui/states.js';
import { Tabs, type TabItem } from '../../components/ui/tabs.js';
import { ApiError } from '../../lib/api.js';
import { useDocumentTitle } from '../../lib/title.js';
import { formatWhen } from '../../lib/when.js';
import { useAuth } from '../auth/AuthContext.js';
import { postsApi, postKeys, type PostAction } from './api.js';
import { CommentThread } from './CommentThread.js';
import { ForkDialog } from './ForkDialog.js';
import { LineageBlock } from './LineageBlock.js';
import { Avatar, StatusPill, Tag } from './PostCard.js';
import { SaveButton, ShareButton, UpvoteButton, usePostSocial } from './social.js';

/**
 * FR-POST-10, in the design's order: cover, title, author, tags, stats, body,
 * lineage, then the discussion tabs.
 *
 * The action row sits above the body rather than below it. A reader who has
 * just finished reading is not the only person who upvotes or forks — someone
 * arriving from a shared link often knows already — and a control you have to
 * scroll past four screens of Markdown to reach is a control most people never
 * find.
 */

type DetailTab = 'comments' | 'team';

export default function PostDetailPage() {
  const { slug = '' } = useParams();

  const query = useQuery({
    queryKey: postKeys.detail(slug),
    queryFn: () => postsApi.get(slug),
    enabled: slug.length > 0,
  });

  // The project's own name, so a tab full of projects is legible.
  useDocumentTitle(query.data?.post.title ?? (query.isError ? 'Project not found' : null));

  if (query.isPending) return <RouteFallback label="Loading the project…" />;

  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <ErrorState
          title={notFound ? 'That project is not here.' : "Couldn't load the project."}
          detail={
            notFound
              ? 'It may have been deleted, or it is still a draft.'
              : query.error instanceof ApiError
                ? query.error.message
                : 'The server did not answer.'
          }
          onRetry={notFound ? undefined : () => void query.refetch()}
        />
      </div>
    );
  }

  return <PostDetailView post={query.data.post} slug={slug} />;
}

/**
 * Everything below the fetch, split out for one unglamorous reason: the social
 * controls need a hook that needs the post, and a hook cannot live after the
 * loading and error returns above it.
 */
function PostDetailView({ post, slug }: { post: PostDetailDto; slug: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<DetailTab>('comments');
  const [forking, setForking] = useState(false);
  const social = usePostSocial(post);

  const act = useMutation({
    mutationFn: (action: PostAction) => postsApi.act(post.id, action),
    onSuccess: (data) => {
      queryClient.setQueryData(postKeys.detail(slug), data);
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });

  const isAuthor = user?.id === post.author.id;
  // Admin accounts read the archive and take no part in it; forking authors a
  // post, which is a student act (SRS §3.2).
  const canParticipate = user !== null && user.role !== 'admin';
  const canFork = user?.role === 'student' && post.status !== 'draft';

  const tabs: TabItem<DetailTab>[] = [
    { value: 'comments', label: 'Comments', badge: post.commentCount },
    { value: 'team', label: 'Team', badge: post.team.length },
  ];

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <BackLink />

      {post.coverImageUrl && (
        <img
          src={post.coverImageUrl}
          alt={`Cover image for ${post.title}`}
          className="aspect-video w-full rounded-panel border border-edge bg-well object-cover"
        />
      )}

      <header className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight text-ink sm:text-[30px]">
            {post.title}
          </h1>
          <div className="flex shrink-0 items-center gap-2">
            {post.status !== 'published' && <StatusPill status={post.status} />}
            {isAuthor && post.canEdit && (
              <Link to={`/posts/${post.id}/edit`} className={buttonClass('secondary', 'sm')}>
                <Pencil size={14} aria-hidden /> Edit
              </Link>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Link to={`/u/${post.author.id}`} className="shrink-0">
            <Avatar
              name={post.author.name}
              url={post.author.avatarUrl}
              id={post.author.id}
              size={38}
            />
          </Link>
          <div className="min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-1.5">
              <Link
                to={`/u/${post.author.id}`}
                className="font-display text-[14.5px] font-semibold tracking-tight text-ink hover:text-accent"
              >
                {post.author.name}
              </Link>
              {post.publishedAt && (
                <span className="font-mono text-[11px] text-ink-muted">
                  · {formatWhen(post.publishedAt)}
                </span>
              )}
            </p>
            {/* The slug is in the meta line because it is the shareable
                identity FR-POST-06 promises — a reader can see what the link
                they are about to copy will say. */}
            <p className="font-mono text-[11px] text-ink-muted">
              {post.department} · S{post.semesterBuilt} · {PROJECT_TYPE_LABELS[post.projectType]} ·{' '}
              <span className="text-ink-muted/70">{post.slug}</span>
            </p>
          </div>
        </div>

        {(post.domain || post.techStack.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {post.domain && <Tag tone="accent">{post.domain}</Tag>}
            {post.techStack.map((tech) => (
              <Tag key={tech}>{tech}</Tag>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-edge py-2.5">
          {canParticipate ? (
            <>
              <UpvoteButton
                size="md"
                upvoted={social.upvoted}
                count={social.upvoteCount}
                onChange={social.setUpvote}
              />
              <SaveButton size="md" saved={social.saved} onChange={social.setSaved} />
            </>
          ) : (
            <Stat
              icon={<ArrowBigUp size={16} aria-hidden />}
              value={post.upvoteCount}
              label="upvotes"
            />
          )}
          <ShareButton slug={post.slug} />
          {canFork && (
            <button
              type="button"
              onClick={() => setForking(true)}
              className="press inline-flex items-center gap-1.5 rounded-pill border border-edge px-2.5 py-1 font-mono text-[12px] text-ink-muted transition-colors hover:border-accent/40 hover:text-ink"
            >
              <GitFork size={14} aria-hidden /> Fork
            </button>
          )}
          <a
            href="#comments"
            className="press inline-flex items-center gap-1.5 text-[13px] text-ink-muted transition-colors hover:text-ink"
          >
            <MessageSquare size={15} aria-hidden />
            <span className="font-mono">{post.commentCount}</span>
            <span className="sr-only">comments</span>
          </a>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {post.demoUrl && (
              <a
                href={post.demoUrl}
                target="_blank"
                rel="noreferrer noopener"
                className={buttonClass('primary', 'sm')}
              >
                <ExternalLink size={14} aria-hidden /> Live demo
              </a>
            )}
            {post.githubUrl && (
              <a
                href={post.githubUrl}
                target="_blank"
                rel="noreferrer noopener"
                className={buttonClass('secondary', 'sm')}
              >
                <Github size={14} aria-hidden /> Repository
              </a>
            )}
            {post.demoVideoUrl && (
              <a
                href={post.demoVideoUrl}
                target="_blank"
                rel="noreferrer noopener"
                className={buttonClass('secondary', 'sm')}
              >
                <Video size={14} aria-hidden /> Video
              </a>
            )}
          </div>
        </div>
      </header>

      {/* FR-POST-03. The editor writes Markdown and previews it live, so the
          published page has to render the same thing or the preview is a lie. */}
      <Markdown className="text-[15px]">{post.description}</Markdown>

      {post.forkRationale && (
        // The fork's own reason for existing, in the author's words. Above the
        // tree rather than inside it: the tree says what this came from, this
        // says why, and they are two different questions.
        <blockquote className="border-l-2 border-accent/60 pl-4 text-[14px] italic text-ink-muted">
          {post.forkRationale}
        </blockquote>
      )}

      <LineageBlock post={post} />

      {isAuthor && (
        <AuthorActions
          post={post}
          pending={act.isPending}
          error={act.error instanceof ApiError ? act.error.message : null}
          onAct={(action) => act.mutate(action)}
          onDeleted={() => navigate('/')}
        />
      )}

      <div id="comments" className="flex flex-col gap-4 scroll-mt-4">
        <Tabs items={tabs} value={tab} onChange={setTab} label="Project discussion" />
        {tab === 'comments' ? (
          <CommentThread postId={post.id} slug={slug} canPost={canParticipate} />
        ) : post.team.length === 0 && post.pendingTeam.length === 0 ? (
          <EmptyState title="No teammates on this project." />
        ) : (
          <div className="flex flex-wrap gap-2">
            {post.team.map((member) => (
              <Link
                key={member.userId}
                to={`/u/${member.userId}`}
                className="press flex items-center gap-2 rounded-pill border border-edge py-1.5 pl-1.5 pr-3.5 text-[13.5px] text-ink transition-colors hover:border-accent/40"
              >
                <Avatar name={member.name} url={member.avatarUrl} id={member.userId} size={24} />
                {member.name}
              </Link>
            ))}
            {/* Pending invitations are author-only (FR-TEAM-02); the server
                sends an empty list to everyone else, so this cannot leak. */}
            {post.pendingTeam.map((member) => (
              <span
                key={member.userId}
                title="Invitation not yet answered"
                className="flex items-center gap-2 rounded-pill border border-dashed border-edge py-1.5 pl-1.5 pr-3.5 text-[13.5px] text-ink-muted"
              >
                <Avatar name={member.name} url={member.avatarUrl} id={member.userId} size={24} />
                {member.name}
                <span className="font-mono text-[10.5px] uppercase">invited</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {canFork && <ForkDialog post={post} open={forking} onOpenChange={setForking} />}
    </article>
  );
}

function BackLink() {
  return (
    <Link
      to="/"
      className="press inline-flex w-fit items-center gap-1.5 font-display text-[13.5px] font-medium text-ink-muted transition-colors hover:text-ink"
    >
      <ArrowLeft size={15} aria-hidden /> Back
    </Link>
  );
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-muted">
      {icon}
      <span className="font-mono">{value}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

type AuthorActionsProps = {
  post: PostDetailDto;
  pending: boolean;
  error: string | null;
  onAct: (action: PostAction) => void;
  onDeleted: () => void;
};

/** The state machine, as the buttons a student actually has (FR-POST-04). */
function AuthorActions({ post, pending, error, onAct, onDeleted }: AuthorActionsProps) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => postsApi.remove(post.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      onDeleted();
    },
  });

  return (
    <section className="flex flex-col gap-3 rounded-panel border border-edge bg-well p-4">
      <h2 className="font-mono text-[10.5px] uppercase tracking-wide text-ink-muted">
        Your project
      </h2>
      {error && <p className="text-[13px] text-danger">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {post.status === 'draft' && (
          <Button size="sm" disabled={pending} onClick={() => onAct('publish')}>
            Publish
          </Button>
        )}
        {post.status === 'published' && (
          <>
            <Button size="sm" disabled={pending} onClick={() => onAct('submit')}>
              Submit for grading
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={pending}
              onClick={() => onAct('unpublish')}
            >
              Unpublish
            </Button>
          </>
        )}
        {post.status === 'submitted' && (
          <Button
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() => onAct('withdraw')}
          >
            Withdraw submission
          </Button>
        )}
        {(post.status === 'draft' || post.status === 'published') && (
          <Button
            variant="danger"
            size="sm"
            disabled={remove.isPending}
            onClick={() => {
              // Deleting a project is not undoable and the button is one click
              // from the publish button, so it asks.
              if (window.confirm('Delete this project permanently? This cannot be undone.')) {
                remove.mutate();
              }
            }}
          >
            Delete
          </Button>
        )}
      </div>

      {post.status === 'submitted' && (
        <p className="text-[12.5px] text-ink-muted">
          Submitted projects are locked for editing. Withdraw to make changes — your submitted demo
          link is kept either way.
        </p>
      )}
      {post.frozenDemoUrl && (
        <p className="font-mono text-[11px] text-ink-muted">
          Submitted demo link: {post.frozenDemoUrl}
        </p>
      )}
    </section>
  );
}
