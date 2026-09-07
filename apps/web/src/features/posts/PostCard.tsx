import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowBigUp, ExternalLink, Github, GitFork, MessageSquare } from 'lucide-react';
import type { PostCardDto } from '@retry/types';
import { PROJECT_TYPE_LABELS } from '@retry/types';
import { cn } from '../../lib/cn.js';
import { formatWhen } from '../../lib/when.js';
import { useAuth } from '../auth/AuthContext.js';
import { SaveButton, UpvoteButton, usePostSocial } from './social.js';

/**
 * FR-POST-09, laid out the way the design lays it out — and the order matters,
 * because it is an argument about what a reader is scanning for.
 *
 *   author row   who made it, and how long ago
 *   cover        what it looks like
 *   title        what it is
 *   excerpt      why it exists
 *   tech         what it is made of
 *   footer       where it lives, and what it has attracted
 *
 * The person comes first, above the picture. This is a college archive: "Priya
 * from CSE, two days ago" is the strongest signal on the card, and burying it
 * under the title turns classmates into content.
 */

const AVATAR_TONES = [
  'bg-avatar-1',
  'bg-avatar-2',
  'bg-avatar-3',
  'bg-avatar-4',
  'bg-avatar-5',
  'bg-avatar-6',
] as const;

/**
 * A stable colour per person, hashed from their id.
 *
 * Not random and not one shared accent: in a two-column feed the avatar is the
 * fastest way to tell whether two cards are by the same author, and that only
 * works if the colour follows the person rather than the position.
 */
function toneFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length] ?? AVATAR_TONES[0];
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function Avatar({
  name,
  url,
  id,
  size = 28,
  className,
}: {
  name: string;
  url: string | null;
  /** Seeds the fallback colour. Falls back to the name when there is no id. */
  id?: string;
  size?: number;
  className?: string;
}) {
  const style = { width: size, height: size };
  if (url) {
    return (
      <img
        src={url}
        alt=""
        className={cn('shrink-0 rounded-full border border-edge object-cover', className)}
        style={style}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-display font-semibold text-avatar-ink',
        toneFor(id ?? name),
        className,
      )}
      style={{ ...style, fontSize: Math.round(size * 0.36) }}
    >
      {initialsOf(name)}
    </span>
  );
}

export function Tag({ children, tone = 'muted' }: { children: string; tone?: 'muted' | 'accent' }) {
  return (
    <span
      className={cn(
        'inline-flex h-[22px] shrink-0 items-center rounded-pill px-2.5 font-mono text-[11px]',
        tone === 'accent'
          ? 'bg-accent-tint text-accent'
          : 'border border-edge text-ink-muted',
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
        'inline-flex h-[22px] shrink-0 items-center rounded-pill px-2.5 font-mono text-[10.5px] uppercase tracking-wide',
        TONE[status],
      )}
    >
      {status}
    </span>
  );
}

/**
 * The 16:9 cover band — rendered only when there is one.
 *
 * The prototype's cards all carry an image because a mockup can guarantee that;
 * real posts cannot, and a cover is explicitly optional (FR-POST-02). A page of
 * identical empty grey rectangles is worse than a page of text cards: it reads
 * as six broken images rather than as six projects. The column layout tolerates
 * cards of different heights, so absence costs nothing here.
 */
function Cover({ url, title }: { url: string | null; title: string }) {
  if (!url) return null;
  return (
    <div className="px-3.5">
      <img
        src={url}
        alt={`Cover image for ${title}`}
        loading="lazy"
        className="aspect-video w-full rounded-card bg-well object-cover"
      />
    </div>
  );
}

/** A number nobody can change from here — comments and forks live on the page. */
function Counter({ icon, value, label }: { icon: ReactNode; value: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-muted" title={label}>
      {icon}
      <span className="font-mono">{value}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PostCard({ post }: { post: PostCardDto }) {
  const href = `/posts/${post.slug}`;
  const teammates = post.team.length;
  const { user } = useAuth();
  const social = usePostSocial(post);
  // An admin account is an operational identity: it manages accounts and takes
  // no part in the archive, so it sees the numbers and presses nothing.
  const canParticipate = user !== null && user.role !== 'admin';

  return (
    <article className="card-lift flex flex-col rounded-panel border border-edge bg-surface transition-colors hover:border-accent/40">
      <header className="flex items-start gap-2.5 p-3.5 pb-3">
        <Link to={`/u/${post.author.id}`} className="shrink-0">
          <Avatar name={post.author.name} url={post.author.avatarUrl} id={post.author.id} />
        </Link>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-1.5 text-[13.5px]">
            <Link
              to={`/u/${post.author.id}`}
              className="font-display font-semibold tracking-tight text-ink hover:text-accent"
            >
              {post.author.name}
            </Link>
            {teammates > 0 && (
              <span className="font-mono text-[11px] text-ink-muted">
                +{teammates} teammate{teammates === 1 ? '' : 's'}
              </span>
            )}
            {post.publishedAt && (
              <span className="font-mono text-[11px] text-ink-muted">
                · {formatWhen(post.publishedAt)}
              </span>
            )}
          </p>
          {/* Mono for the meta line, as the design has it: department, semester
              and type are data, and setting them in the body face makes them
              compete with the author's name for the same glance. */}
          <p className="truncate font-mono text-[11px] text-ink-muted">
            {post.department} · S{post.semesterBuilt} · {PROJECT_TYPE_LABELS[post.projectType]}
          </p>
        </div>
        {post.status !== 'published' && <StatusPill status={post.status} />}
      </header>

      {post.coverImageUrl && (
        <Link to={href} className="block">
          <Cover url={post.coverImageUrl} title={post.title} />
        </Link>
      )}

      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <Link to={href}>
          <h3 className="font-display text-[16.5px] font-semibold leading-snug tracking-tight text-ink hover:text-accent">
            {post.title}
          </h3>
        </Link>

        {post.excerpt && (
          <p className="line-clamp-2 text-[13.5px] leading-relaxed text-ink-muted">
            {post.excerpt}
          </p>
        )}

        {(post.domain || post.techStack.length > 0) && (
          <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
            {post.domain && <Tag tone="accent">{post.domain}</Tag>}
            {/* Four, then a count. A card carrying ten tags is a card whose
                title has been pushed off the fold. */}
            {post.techStack.slice(0, 4).map((tech) => (
              <Tag key={tech}>{tech}</Tag>
            ))}
            {post.techStack.length > 4 && <Tag>{`+${post.techStack.length - 4}`}</Tag>}
          </div>
        )}
      </div>

      <footer className="flex items-center gap-2.5 border-t border-edge px-3.5 py-2.5">
        {/* Upvoting and saving happen from the feed, because that is where
            reading happens. Everything else on this row is a number that only
            the project's own page can change. */}
        {canParticipate ? (
          <>
            <UpvoteButton
              upvoted={social.upvoted}
              count={social.upvoteCount}
              onChange={social.setUpvote}
            />
            <SaveButton saved={social.saved} onChange={social.setSaved} />
          </>
        ) : (
          <Counter
            icon={<ArrowBigUp size={15} aria-hidden />}
            value={post.upvoteCount}
            label="upvotes"
          />
        )}
        <Link
          to={`${href}#comments`}
          className="press inline-flex items-center gap-1.5 text-[12.5px] text-ink-muted transition-colors hover:text-ink"
        >
          <MessageSquare size={14} aria-hidden />
          <span className="font-mono">{post.commentCount}</span>
          <span className="sr-only">comments</span>
        </Link>
        {post.forkCount > 0 && (
          <Counter icon={<GitFork size={14} aria-hidden />} value={post.forkCount} label="forks" />
        )}

        <span className="ml-auto flex items-center gap-2.5">
          {post.githubUrl && (
            <a
              href={post.githubUrl}
              target="_blank"
              rel="noreferrer noopener"
              title="Source code"
              className="press text-ink-muted transition-colors hover:text-ink"
            >
              <Github size={15} aria-hidden />
              <span className="sr-only">Source code for {post.title}</span>
            </a>
          )}
          {post.demoUrl && (
            <a
              href={post.demoUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="press inline-flex items-center gap-1 font-display text-[12.5px] font-semibold text-accent hover:underline"
            >
              Live demo <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </span>
      </footer>
    </article>
  );
}
