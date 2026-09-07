import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CornerDownRight, GitFork } from 'lucide-react';
import type { LineageNodeDto, PostDetailDto } from '@retry/types';
import { PROJECT_TYPE_LABELS } from '@retry/types';
import { Skeleton } from '../../components/ui/states.js';
import { cn } from '../../lib/cn.js';
import { postKeys, postsApi } from './api.js';

/**
 * FR-POST-12 / FR-LINEAGE-07 — the family tree, on the project's own page.
 *
 * Drawn as an indented list rather than a graph. The full visualiser
 * (FR-LINEAGE-05, P2) can afford SVG and pan-and-zoom; this block has to answer
 * one question in a glance — *what did this come from, and what came out of
 * it* — and an indented list answers that at 375px, in a screen reader, and
 * without a layout engine.
 *
 * It only mounts when there is something to draw: a post with no parent and no
 * forks is the overwhelming majority of the archive, and an empty "Lineage"
 * panel on every one of them is a section that teaches readers to ignore it.
 */

export function LineageBlock({ post }: { post: PostDetailDto }) {
  const hasLineage = post.parent !== null || post.forkCount > 0;

  const query = useQuery({
    queryKey: postKeys.lineage(post.slug),
    queryFn: () => postsApi.lineage(post.slug).then((r) => r.lineage),
    enabled: hasLineage,
  });

  if (!hasLineage) return null;

  return (
    <section className="flex flex-col gap-3 rounded-panel border border-edge bg-surface p-4">
      <header className="flex items-center gap-2">
        <GitFork size={15} aria-hidden className="text-ink-muted" />
        <h2 className="font-mono text-[10.5px] uppercase tracking-wide text-ink-muted">
          Lineage
        </h2>
        {query.data && query.data.relativeCount > 0 && (
          <span className="font-mono text-[11px] text-ink-muted">
            {query.data.relativeCount} related project
            {query.data.relativeCount === 1 ? '' : 's'}
          </span>
        )}
      </header>

      {/* The attribution line is drawn from the post itself, not from the
          lineage query — FR-LINEAGE-07 promises it on the page, and it should
          not blink into existence a moment after everything else. */}
      {post.parent && (
        <p className="flex flex-wrap items-baseline gap-x-1.5 text-[13.5px] text-ink-muted">
          Forked from{' '}
          <Link
            to={`/posts/${post.parent.slug}`}
            className="font-display font-semibold tracking-tight text-ink hover:text-accent"
          >
            {post.parent.title}
          </Link>
          <span className="font-mono text-[11px]">by {post.parent.authorName}</span>
          {/* FR-LINEAGE-06: a fork that crossed departments is worth saying out
              loud — it is the interdepartmental reuse the archive exists for. */}
          {post.parent.department !== post.department && (
            <span className="rounded-pill bg-accent-tint px-2 py-px font-mono text-[10px] uppercase tracking-wide text-accent">
              {post.parent.department} → {post.department}
            </span>
          )}
        </p>
      )}

      {query.isPending && <Skeleton className="h-16 w-full" />}

      {query.data && (
        <ol className="flex flex-col gap-1">
          {/* Ancestors are returned nearest-first; the tree reads oldest-first,
              so the deepest ancestor is the root of what is drawn. */}
          {[...query.data.ancestors].reverse().map((node, index) => (
            <LineageRow
              key={node.id}
              node={node}
              indent={index}
              currentDepartment={post.department}
            />
          ))}
          <LineageRow
            node={{ ...query.data.self }}
            indent={query.data.ancestors.length}
            currentDepartment={post.department}
            isSelf
          />
          {query.data.descendants.map((node) => (
            <LineageRow
              key={node.id}
              node={node}
              indent={query.data.ancestors.length + node.depth}
              currentDepartment={post.department}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function LineageRow({
  node,
  indent,
  currentDepartment,
  isSelf = false,
}: {
  node: LineageNodeDto;
  indent: number;
  currentDepartment: string;
  isSelf?: boolean;
}) {
  const content = (
    <>
      <span className="truncate font-display text-[13.5px] font-medium tracking-tight">
        {node.title}
      </span>
      <span className="shrink-0 font-mono text-[11px] text-ink-muted">
        {node.authorName}
        {node.department !== currentDepartment && ` · ${node.department}`}
      </span>
      <span className="ml-auto hidden shrink-0 font-mono text-[10.5px] uppercase tracking-wide text-ink-muted sm:inline">
        {PROJECT_TYPE_LABELS[node.projectType]}
      </span>
    </>
  );

  return (
    <li
      // Capped so a deep chain does not walk the titles off a phone screen.
      style={{ paddingLeft: `${Math.min(indent, 4) * 14}px` }}
      className="flex items-center gap-2"
    >
      {indent > 0 && (
        <CornerDownRight size={13} aria-hidden className="shrink-0 text-ink-muted/60" />
      )}
      {isSelf ? (
        <span
          aria-current="true"
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2 rounded-control bg-accent-tint px-2 py-1 text-accent',
          )}
        >
          {content}
        </span>
      ) : (
        <Link
          to={`/posts/${node.slug}`}
          className="press flex min-w-0 flex-1 items-center gap-2 rounded-control px-2 py-1 text-ink transition-colors hover:bg-well"
        >
          {content}
        </Link>
      )}
    </li>
  );
}
