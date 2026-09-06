import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Github, Pencil, Video } from 'lucide-react';
import { PROJECT_TYPE_LABELS } from '@retry/types';
import { buttonClass } from '../../components/ui.js';
import { Button } from '../../components/ui/button.js';
import { ErrorState, RouteFallback } from '../../components/ui/states.js';
import { ApiError } from '../../lib/api.js';
import { formatWhen } from '../../lib/when.js';
import { useAuth } from '../auth/AuthContext.js';
import { postsApi, postKeys, type PostAction } from './api.js';
import { Avatar, StatusPill, Tag } from './PostCard.js';

// FR-POST-10: full description, GitHub link, team section, and the "Part of
// Lineage" block. Lineage renders only when there is a parent — never in Phase
// 1, since forking arrives in Phase 2 — but it is written now so that phase
// supplies data rather than layout.

export default function PostDetailPage() {
  const { slug = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: postKeys.detail(slug),
    queryFn: () => postsApi.get(slug),
    enabled: slug.length > 0,
  });

  const act = useMutation({
    mutationFn: (action: PostAction) => postsApi.act(query.data?.post.id ?? '', action),
    onSuccess: (data) => {
      queryClient.setQueryData(postKeys.detail(slug), data);
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
  });

  if (query.isPending) return <RouteFallback label="Loading the project…" />;
  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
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
    );
  }

  const post = query.data.post;
  const isAuthor = user?.id === post.author.id;

  return (
    <article className="flex flex-col gap-6">
      {post.coverImageUrl && (
        <img
          src={post.coverImageUrl}
          alt=""
          className="max-h-80 w-full rounded-panel border border-edge object-cover"
        />
      )}

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="font-display text-xl font-bold text-ink sm:text-2xl">{post.title}</h1>
          <div className="flex items-center gap-2">
            <StatusPill status={post.status} />
            {isAuthor && post.canEdit && (
              <Link to={`/posts/${post.id}/edit`} className={buttonClass('secondary', 'sm')}>
                <Pencil size={14} aria-hidden /> Edit
              </Link>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
          <Link to={`/u/${post.author.id}`} className="flex items-center gap-2 hover:text-ink">
            <Avatar name={post.author.name} url={post.author.avatarUrl} size={28} />
            <span className="text-ink">{post.author.name}</span>
          </Link>
          <span aria-hidden>·</span>
          <span>{post.department}</span>
          <span aria-hidden>·</span>
          <span>Semester {post.semesterBuilt}</span>
          {post.publishedAt && (
            <>
              <span aria-hidden>·</span>
              <span>published {formatWhen(post.publishedAt)}</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Tag tone="accent">{PROJECT_TYPE_LABELS[post.projectType]}</Tag>
          {post.domain && <Tag>{post.domain}</Tag>}
          {post.techStack.map((tech) => (
            <Tag key={tech}>{tech}</Tag>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {post.demoUrl && (
            <a
              href={post.demoUrl}
              target="_blank"
              rel="noreferrer noopener"
              className={buttonClass('primary', 'sm')}
            >
              <ExternalLink size={14} aria-hidden /> Live Demo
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
              <Video size={14} aria-hidden /> Demo video
            </a>
          )}
        </div>
      </header>

      {/* Rendered as pre-wrapped text, not Markdown: FR-POST-03 is P2 and a
          renderer is a dependency this phase does not need. Whitespace is
          preserved so paragraphs and lists a student typed still read right. */}
      <section className="rounded-panel border border-edge bg-surface p-4 sm:p-5">
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{post.description}</p>
      </section>

      {post.team.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="font-mono text-[11px] uppercase text-ink-muted">Team</h2>
          <div className="flex flex-wrap gap-2">
            {post.team.map((member) => (
              <Link
                key={member.userId}
                to={`/u/${member.userId}`}
                className="flex items-center gap-2 rounded-pill border border-edge px-3 py-1.5 text-sm text-ink hover:border-accent/40"
              >
                <Avatar name={member.name} url={member.avatarUrl} />
                {member.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {post.parent && (
        <section className="flex flex-col gap-2">
          <h2 className="font-mono text-[11px] uppercase text-ink-muted">Part of a lineage</h2>
          <div className="rounded-panel border border-edge bg-surface p-4">
            <p className="text-sm text-ink-muted">
              Forked from{' '}
              <Link to={`/posts/${post.parent.slug}`} className="text-accent hover:underline">
                {post.parent.title}
              </Link>{' '}
              by {post.parent.authorName}
            </p>
            {post.forkRationale && (
              <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{post.forkRationale}</p>
            )}
          </div>
        </section>
      )}

      {isAuthor && (
        <AuthorActions
          post={post}
          pending={act.isPending}
          error={act.error instanceof ApiError ? act.error.message : null}
          onAct={(action) => act.mutate(action)}
          onDeleted={() => navigate('/')}
        />
      )}
    </article>
  );
}

type AuthorActionsProps = {
  post: { id: string; status: string; frozenDemoUrl: string | null };
  pending: boolean;
  error: string | null;
  onAct: (action: PostAction) => void;
  onDeleted: () => void;
};

/** The state machine, as the four buttons a student actually has (FR-POST-04). */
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
      <h2 className="font-mono text-[11px] uppercase text-ink-muted">Your project</h2>
      {error && <p className="text-sm text-danger">{error}</p>}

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
            <Button variant="secondary" size="sm" disabled={pending} onClick={() => onAct('unpublish')}>
              Unpublish
            </Button>
          </>
        )}
        {post.status === 'submitted' && (
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => onAct('withdraw')}>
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
        <p className="text-xs text-ink-muted">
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
