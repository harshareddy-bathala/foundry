import type { Db } from '../index.js';

/**
 * FR-LINEAGE-04 — ancestor and descendant traversal of the fork DAG.
 *
 * One of the two files allowed raw SQL (Hard Rule 7): a recursive CTE has no
 * Drizzle builder, and the alternative is walking the tree one round trip per
 * generation from Node.
 *
 * These run through `db.$client.query(text, values)` rather than Drizzle's
 * `sql` template on purpose. That template's placeholders are properly
 * parameterised, but CI greps this directory for template interpolation at all
 * (SECURITY.md §3) — a tripwire that cannot tell a safe placeholder from a
 * spliced string and should not have to. Numbered `$1` placeholders inside
 * plain strings keep the rule mechanical, which is why the column list below
 * is written out twice rather than shared through a constant: sharing it would
 * mean interpolating it.
 */

/**
 * Both walks are depth-capped. `parent_post_id` is immutable and always points
 * at a post that already existed, so a cycle cannot arise through the API —
 * but a recursive CTE that meets one does not error, it runs until the server
 * runs out of memory, and "impossible by construction" is not something to bet
 * a production database on.
 */
const MAX_DEPTH = 50;

/** A tree draws boxes and edges. Anything past this is a visualiser's problem. */
const MAX_DESCENDANTS = 200;

export type LineageRow = {
  id: string;
  slug: string;
  title: string;
  author_id: string;
  author_name: string;
  department: string;
  project_type: 'weekend' | 'mini' | 'final_year';
  status: 'draft' | 'published' | 'submitted' | 'graded';
  parent_post_id: string | null;
  depth: number;
  fork_count: number;
  upvote_count: number;
  published_at: Date | null;
};

// Upward: the post, then its parent, then its parent's parent. Depth 0 (the
// post itself) is filtered out here rather than by the caller — every caller
// wants relatives, not "relatives and also me".
const ANCESTORS_SQL = `
  WITH RECURSIVE ancestors AS (
    SELECT id, parent_post_id, 0 AS depth
    FROM posts
    WHERE id = $1
    UNION ALL
    SELECT p.id, p.parent_post_id, a.depth + 1
    FROM posts p
    INNER JOIN ancestors a ON p.id = a.parent_post_id
    WHERE a.depth < $2
  )
  SELECT p.id, p.slug, p.title, p.author_id, u.name AS author_name, p.department,
         p.project_type, p.status, p.parent_post_id, p.fork_count, p.upvote_count,
         p.published_at, a.depth
  FROM ancestors a
  INNER JOIN posts p ON p.id = a.id
  INNER JOIN users u ON u.id = p.author_id
  WHERE a.depth > 0
  ORDER BY a.depth ASC`;

// Downward, breadth-first: every direct fork before any grandchild, so a tree
// drawn from this list is drawn a generation at a time.
const DESCENDANTS_SQL = `
  WITH RECURSIVE descendants AS (
    SELECT id, parent_post_id, 0 AS depth
    FROM posts
    WHERE id = $1
    UNION ALL
    SELECT p.id, p.parent_post_id, d.depth + 1
    FROM posts p
    INNER JOIN descendants d ON p.parent_post_id = d.id
    WHERE d.depth < $2
  )
  SELECT p.id, p.slug, p.title, p.author_id, u.name AS author_name, p.department,
         p.project_type, p.status, p.parent_post_id, p.fork_count, p.upvote_count,
         p.published_at, d.depth
  FROM descendants d
  INNER JOIN posts p ON p.id = d.id
  INNER JOIN users u ON u.id = p.author_id
  WHERE d.depth > 0
  ORDER BY d.depth ASC, p.published_at DESC NULLS LAST, p.id ASC
  LIMIT $3`;

export async function selectAncestors(db: Db, postId: string): Promise<LineageRow[]> {
  const result = await db.$client.query<LineageRow>(ANCESTORS_SQL, [postId, MAX_DEPTH]);
  return result.rows;
}

export async function selectDescendants(db: Db, postId: string): Promise<LineageRow[]> {
  const result = await db.$client.query<LineageRow>(DESCENDANTS_SQL, [
    postId,
    MAX_DEPTH,
    MAX_DESCENDANTS,
  ]);
  return result.rows;
}

/**
 * Ancestor IDs alone, oldest first. Phase 3's plagiarism check scopes its
 * pgvector similarity query to exactly this set (FR-GRADE-09) and has no use
 * for the rest of the row.
 */
export async function selectAncestorIds(db: Db, postId: string): Promise<string[]> {
  const rows = await selectAncestors(db, postId);
  return rows.map((row) => row.id);
}
