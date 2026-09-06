import { Link } from 'react-router-dom';
import { ExternalLink, MessageSquare, ArrowBigUp } from 'lucide-react';
import type { PostCardDto } from '@retry/types';
import { PROJECT_TYPE_LABELS } from '@retry/types';
import { cn } from '../../lib/cn.js';
import { formatWhen } from '../../lib/when.js';

// FR-POST-09. Exactly the fields the requirement names, and no others: cover,
// title, author + avatar, department, semester, project-type badge, domain tag,
// tech stack, counts, and a Live Demo button when there is somewhere to go.

export function Avatar({ name, url, size = 24 }: { name: string; url: string | null; size?: number }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
  return url ? (
    <img
      src={url}
      alt=""
      width={size}
      height={size}
      className="shrink-0 rounded-full border border-edge object-cover"
      style={{ width: size, height: size }}
    />
  ) : (
    // Initials rather than a generic silhouette: in a feed of classmates the
    // letters actually identify someone.
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-accent-tint font-display text-[10px] font-semibold text-accent"
      style={{ width: size, height: size }}
    >
      {initials}
    </span>
  );
}

export function Tag({ children, tone = 'muted' }: { children: string; tone?: 'muted' | 'accent' }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-pill px-2.5 font-mono text-[11px]',
        tone === 'accent' ? 'bg-accent-tint text-accent' : 'border border-edge text-ink-muted',
      )}
    >
      {children}
    </span>
  );
}

export function StatusPill({ status }: { status: PostCardDto['status'] }) {
  const TONE: Record<PostCardDto['status'], string> = {
    draft: 'border border-edge text-ink-muted',
    published: 'bg-success-tint text-success',
    submitted: 'bg-warn-tint text-warn',
    graded: 'bg-accent-tint text-accent',
  };
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center rounded-pill px-2.5 font-mono text-[11px] uppercase',
        TONE[status],
      )}
    >
      {status}
    </span>
  );
}

export function PostCard({ post }: { post: PostCardDto }) {
  return (
    <article className="card-lift overflow-hidden rounded-panel border border-edge bg-surface hover:border-accent/40">
      {post.coverImageUrl && (
        <Link to={`/posts/${post.slug}`}>
          <img
            src={post.coverImageUrl}
            alt=""
            className="h-40 w-full border-b border-edge object-cover"
          />
        </Link>
      )}
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <Link to={`/posts/${post.slug}`} className="min-w-0">
            <h3 className="font-display text-base font-semibold text-ink hover:text-accent">
              {post.title}
            </h3>
          </Link>
          {post.status !== 'published' && <StatusPill status={post.status} />}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
          <Link to={`/u/${post.author.id}`} className="flex items-center gap-1.5 hover:text-ink">
            <Avatar name={post.author.name} url={post.author.avatarUrl} />
            <span>{post.author.name}</span>
          </Link>
          {/* Accepted teammates only — FR-TEAM-02 keeps the rest private. */}
          {post.team.length > 0 && (
            <span className="text-ink-muted">
              + {post.team.length} teammate{post.team.length === 1 ? '' : 's'}
            </span>
          )}
          <span aria-hidden>·</span>
          <span>{post.department}</span>
          <span aria-hidden>·</span>
          <span>Semester {post.semesterBuilt}</span>
          {post.publishedAt && (
            <>
              <span aria-hidden>·</span>
              <span>{formatWhen(post.publishedAt)}</span>
            </>
          )}
        </div>

        {post.excerpt && (
          // Two lines, clamped. A feed of full descriptions is a feed you
          // scroll past; a feed of titles alone tells you nothing.
          <p className="line-clamp-2 text-sm leading-relaxed text-ink-muted">{post.excerpt}</p>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <Tag tone="accent">{PROJECT_TYPE_LABELS[post.projectType]}</Tag>
          {post.domain && <Tag>{post.domain}</Tag>}
          {post.techStack.map((tech) => (
            <Tag key={tech}>{tech}</Tag>
          ))}
        </div>

        <div className="flex items-center gap-4 text-xs text-ink-muted">
          {/* Counters read zero until Phase 2 wires voting and comments; they
              are drawn now because the card's shape should not change later. */}
          <span className="inline-flex items-center gap-1">
            <ArrowBigUp size={14} aria-hidden /> {post.upvoteCount}
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageSquare size={14} aria-hidden /> {post.commentCount}
          </span>
          {post.demoUrl && (
            <a
              href={post.demoUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="ml-auto inline-flex items-center gap-1 text-accent hover:underline"
            >
              Live Demo <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}
