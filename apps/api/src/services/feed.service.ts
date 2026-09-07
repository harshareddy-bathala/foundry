import {
  and,
  arrayOverlaps,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { posts, upvotes, users, type Db, type PostRow } from '@retry/db';
import type { FeedFacetsDto, FeedMode, FeedQuery, FeedResponse } from '@retry/types';
import { IMPLEMENTED_FEED_MODES } from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { PostsService } from './posts.service.js';

/**
 * The feed (FR-FEED-01…04). Five modes over one query builder: two of them
 * order by time, three of them order by a score.
 *
 * **Scores are computed per request, not cached.** FR-FEED-06 (P2) asks for a
 * 15-minute Redis recompute. Measured on a synthetic archive of 5,000 posts
 * and 85,000 upvotes — generous for a college of 4,000 students — one page of
 * For You takes ~9 ms and Trending ~35 ms, both a single sort over one scan.
 * A cache would buy back tens of milliseconds at the price of a second source
 * of truth, a job to keep it warm, and a fifteen-minute window in which an
 * upvote visibly does nothing. The seam is here when the numbers change:
 * `rankingExpression()` is the only thing a cache would have to replace.
 */

/** Trending's window (FR-FEED-02: "top upvoted posts in the last 7 days"). */
const TRENDING_WINDOW_DAYS = 7;

/**
 * For You's weights (FR-FEED-01's named signals).
 *
 * Deliberately small integers rather than tuned constants: nobody has feed
 * data to tune against yet, and a weight of 0.6137 would only pretend
 * otherwise. What matters is the ordering they encode — your own department
 * outranks a stranger's popularity, and both outrank pure recency.
 */
const WEIGHTS = {
  department: 3,
  semesterProximity: 2,
  upvotes: 1.5,
  comments: 1,
  recency: 2,
} as const;

/** Beyond this many semesters apart, proximity contributes nothing. */
const SEMESTER_SPREAD = 4;

type Cursor = {
  /** Present on ranked modes only. */
  score: number | null;
  publishedAt: Date;
  id: string;
  /**
   * The instant the first page was ranked against. Carried so that every later
   * page ranks against the same "now" — otherwise a scroll that takes a minute
   * re-scores every row between pages and a post can appear twice.
   */
  asOf: Date;
};

function encodeCursor(row: PostRow, score: number | null, asOf: Date): string {
  const publishedAt = row.publishedAt ?? row.createdAt;
  const parts = [
    score === null ? '' : String(score),
    publishedAt.toISOString(),
    row.id,
    asOf.toISOString(),
  ];
  return Buffer.from(parts.join('|'), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): Cursor {
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const [scoreRaw, iso, id, asOfIso] = decoded.split('|');
  const publishedAt = iso ? new Date(iso) : new Date(Number.NaN);
  const asOf = asOfIso ? new Date(asOfIso) : new Date();
  const score = scoreRaw ? Number(scoreRaw) : null;
  if (!id || Number.isNaN(publishedAt.getTime()) || (score !== null && Number.isNaN(score))) {
    // A hand-edited cursor is a client bug, not a server error.
    throw new AppError('VALIDATION_ERROR', 400, 'That feed cursor is not valid.');
  }
  return { score, publishedAt, id, asOf: Number.isNaN(asOf.getTime()) ? new Date() : asOf };
}

/**
 * `%` and `_` are wildcards to LIKE. Left raw, a search for "50%" matches every
 * post, which reads as a broken filter rather than as an escaping bug.
 */
function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export type FeedServiceDeps = { db: Db; postsService: PostsService };

export function createFeedService({ db, postsService }: FeedServiceDeps) {
  type Viewer = { id: string; department: string | null; semester: number | null };

  async function loadViewer(viewerId: string): Promise<Viewer> {
    const [row] = await db
      .select({ id: users.id, department: users.department, semester: users.semester })
      .from(users)
      .where(eq(users.id, viewerId))
      .limit(1);
    return row ?? { id: viewerId, department: null, semester: null };
  }

  /**
   * The score, as one SQL expression per mode.
   *
   * All three read `posts.upvote_count` and `posts.comment_count` — the
   * denormalised counters — rather than counting rows, which is what keeps this
   * a single scan instead of two correlated subqueries per card. Trending is
   * the exception: "in the last 7 days" is a question the counter cannot
   * answer, so it joins a grouped count over that window alone.
   */
  function rankingExpression(mode: FeedMode, viewer: Viewer, asOf: Date): SQL<number> | null {
    // Hours since publication, floored at one so a post published this minute
    // does not divide by ~zero and rank above everything ever written.
    const ageHours = sql<number>`greatest(extract(epoch from (${asOf}::timestamptz - coalesce(${posts.publishedAt}, ${posts.createdAt}))) / 3600.0, 1)`;

    if (mode === 'discover') {
      // FR-FEED-02: "ranked by upvote velocity" — upvotes per hour since posting.
      return sql<number>`(${posts.upvoteCount}::float / ${ageHours})`;
    }

    if (mode === 'trending') {
      // Joined in getFeed as `recent_upvotes`; coalesced because a post with no
      // upvotes in the window has no row in that aggregate at all.
      return sql<number>`coalesce(recent_upvotes.recent, 0)::float`;
    }

    if (mode === 'for-you') {
      // FR-FEED-01's signals, each normalised to roughly 0–1 before weighting so
      // one of them cannot quietly dominate by being measured in bigger units.
      const departmentMatch = viewer.department
        ? sql<number>`(case when ${posts.department} = ${viewer.department} then 1 else 0 end)`
        : sql<number>`0`;
      const semesterProximity =
        viewer.semester === null
          ? sql<number>`0`
          : sql<number>`greatest(0, 1 - (abs(${posts.semesterBuilt} - ${viewer.semester})::float / ${SEMESTER_SPREAD}))`;
      // ln, not the raw count: the difference between 0 and 10 upvotes says far
      // more than the difference between 90 and 100.
      const popularity = sql<number>`ln(1 + ${posts.upvoteCount}::float)`;
      const discussion = sql<number>`ln(1 + ${posts.commentCount}::float)`;
      // Decays smoothly rather than cutting off: a great post from last month
      // still places, it just has to be better than this week's.
      const recency = sql<number>`(1.0 / (1.0 + (${ageHours} / 24.0)))`;

      return sql<number>`(
        ${WEIGHTS.department} * ${departmentMatch}
        + ${WEIGHTS.semesterProximity} * ${semesterProximity}
        + ${WEIGHTS.upvotes} * ${popularity}
        + ${WEIGHTS.comments} * ${discussion}
        + ${WEIGHTS.recency} * ${recency}
      )`;
    }

    return null;
  }

  async function getFeed(query: FeedQuery, viewerId: string): Promise<FeedResponse> {
    if (!IMPLEMENTED_FEED_MODES.includes(query.mode)) {
      throw new AppError(
        'FEED_MODE_UNAVAILABLE',
        409,
        `The ${query.mode} feed is not available yet.`,
      );
    }

    const viewer = await loadViewer(viewerId);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    // First page fixes the clock; later pages inherit it from the cursor.
    const asOf = cursor?.asOf ?? new Date();

    // Submitted and graded posts stay in the feed: submitting for grading is not
    // un-publishing, and a post vanishing the day it is submitted would read as
    // a deletion to everyone who had seen it.
    const where: SQL[] = [inArray(posts.status, [...postsService.PUBLIC_STATUSES])];

    // FR-FEED-02's two department-aware modes. Without a department on the
    // profile, `department` has nothing to filter by and says so; Discover
    // simply stops excluding anything.
    let needsProfile: FeedResponse['needsProfile'];
    if (query.mode === 'department') {
      if (!viewer.department) return { items: [], nextCursor: null, needsProfile: 'department' };
      where.push(eq(posts.department, viewer.department));
    }
    if (query.mode === 'discover') {
      if (viewer.department) where.push(ne(posts.department, viewer.department));
      else needsProfile = 'department';
    }
    if (query.mode === 'for-you' && !viewer.department) needsProfile = 'department';

    if (query.mode === 'trending') {
      const since = new Date(asOf.getTime() - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      // Only posts with an upvote inside the window can trend. Without this a
      // "Trending" tab full of zero-score posts is just Latest with a new name.
      where.push(
        sql`exists (select 1 from ${upvotes} where ${upvotes.postId} = ${posts.id} and ${upvotes.createdAt} >= ${since})`,
      );
    }

    // FR-FEED-03. Filters compose with the cursor rather than replacing it, so
    // paging a filtered feed stays keyset — narrowing the list must not quietly
    // turn paging back into an offset.
    if (query.department) where.push(eq(posts.department, query.department));
    if (query.projectType) where.push(eq(posts.projectType, query.projectType));
    if (query.domain) where.push(eq(posts.domain, query.domain));
    if (query.semester !== undefined) where.push(eq(posts.semesterBuilt, query.semester));
    // Overlap, not containment: picking React and Python should find a project
    // using either, which is how a reader means "show me these".
    if (query.tech?.length) where.push(arrayOverlaps(posts.techStack, query.tech));
    if (query.q) {
      const needle = `%${escapeLike(query.q)}%`;
      const match = or(ilike(posts.title, needle), ilike(posts.description, needle));
      if (match) where.push(match);
    }

    const score = rankingExpression(query.mode, viewer, asOf);
    // The chronological modes still select a score column, always zero: one
    // result shape for five modes beats two code paths that drift apart.
    const scoreField = score ?? sql<number>`0`;
    const publishedOrCreated = sql`coalesce(${posts.publishedAt}, ${posts.createdAt})`;

    if (cursor) {
      // (score, published_at, id) strictly after the last row of the previous
      // page, spelled out because Drizzle has no row-value comparison helper.
      const after =
        score && cursor.score !== null
          ? or(
              lt(score, cursor.score),
              and(
                eq(score, cursor.score),
                or(
                  lt(publishedOrCreated, cursor.publishedAt),
                  and(eq(publishedOrCreated, cursor.publishedAt), lt(posts.id, cursor.id)),
                ),
              ),
            )
          : or(
              lt(publishedOrCreated, cursor.publishedAt),
              and(eq(publishedOrCreated, cursor.publishedAt), lt(posts.id, cursor.id)),
            );
      if (after) where.push(after);
    }

    // One extra row answers "is there another page?" without a second count(*).
    const limit = query.limit + 1;
    const order = score
      ? [desc(score), desc(publishedOrCreated), desc(posts.id)]
      : [desc(publishedOrCreated), desc(posts.id)];

    const fields = { post: posts, score: scoreField };
    const rows: { post: PostRow; score: number }[] =
      query.mode === 'trending'
        ? await db
            .select(fields)
            .from(posts)
            .leftJoin(recentUpvotes(asOf), sql`recent_upvotes.post_id = ${posts.id}`)
            .where(and(...where))
            .orderBy(...order)
            .limit(limit)
        : await db
            .select(fields)
            .from(posts)
            .where(and(...where))
            .orderBy(...order)
            .limit(limit);

    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: await postsService.toCards(
        page.map((r) => r.post),
        viewerId,
      ),
      nextCursor:
        rows.length > query.limit && last
          ? encodeCursor(last.post, score ? Number(last.score) : null, asOf)
          : null,
      ...(needsProfile ? { needsProfile } : {}),
    };
  }

  /** Upvotes inside Trending's window, grouped by post — one pass, not one per card. */
  function recentUpvotes(asOf: Date) {
    const since = new Date(asOf.getTime() - TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    return db
      .select({ postId: upvotes.postId, recent: count().as('recent') })
      .from(upvotes)
      .where(gte(upvotes.createdAt, since))
      .groupBy(upvotes.postId)
      .as('recent_upvotes');
  }

  /**
   * FR-FEED-03's vocabulary, read off the archive rather than off the enums.
   * Five small grouped counts over a table that is a few thousand rows at
   * college scale — cheaper than the page of posts it accompanies, and it
   * means the bar can never offer a filter that returns nothing.
   */
  async function getFacets(): Promise<FeedFacetsDto> {
    const visible = inArray(posts.status, [...postsService.PUBLIC_STATUSES]);

    const [departments, projectTypes, domains, semesters, total] = await Promise.all([
      db
        .select({ value: posts.department, count: count() })
        .from(posts)
        .where(visible)
        .groupBy(posts.department)
        .orderBy(desc(count()), posts.department),
      db
        .select({ value: posts.projectType, count: count() })
        .from(posts)
        .where(visible)
        .groupBy(posts.projectType),
      db
        .select({ value: posts.domain, count: count() })
        .from(posts)
        .where(visible)
        .groupBy(posts.domain)
        .orderBy(desc(count())),
      db
        .select({ value: posts.semesterBuilt, count: count() })
        .from(posts)
        .where(visible)
        .groupBy(posts.semesterBuilt)
        .orderBy(posts.semesterBuilt),
      db.select({ count: count() }).from(posts).where(visible),
    ]);

    // The one place unnesting an array column is worth raw SQL: Drizzle has no
    // builder for UNNEST in the FROM clause, and the alternative is reading
    // every row's tech_stack into Node to count it.
    const tech = await db.execute<{ value: string; count: number }>(sql`
      SELECT tag AS value, count(*)::int AS count
      FROM ${posts}, unnest(${posts.techStack}) AS tag
      WHERE ${visible}
      GROUP BY tag
      ORDER BY count DESC, tag ASC
      LIMIT 24
    `);

    return {
      departments,
      projectTypes,
      // A post without a domain groups as null; it is not a filter value.
      domains: domains.flatMap((row) => (row.value ? [{ value: row.value, count: row.count }] : [])),
      semesters,
      tech: tech.rows.map((row) => ({ value: row.value, count: Number(row.count) })),
      total: total[0]?.count ?? 0,
    };
  }

  return { getFeed, getFacets };
}

export type FeedService = ReturnType<typeof createFeedService>;
