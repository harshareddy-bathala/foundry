import { and, arrayOverlaps, count, desc, eq, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { posts, type Db, type PostRow } from '@retry/db';
import type { FeedFacetsDto, FeedQuery, FeedResponse } from '@retry/types';
import { IMPLEMENTED_FEED_MODES } from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { PostsService } from './posts.service.js';

/**
 * The feed (FR-FEED-02/04). Phase 1 serves `latest` — strict reverse
 * chronological — and nothing else. The ranked modes need the 15-minute Redis
 * recompute (FR-FEED-06) that lands in Phase 2; until then an unimplemented
 * mode is an honest 409 rather than a silently-wrong list.
 */

/**
 * Keyset cursor: the last row's (publishedAt, id).
 *
 * Not an OFFSET. A student publishing while someone scrolls shifts every later
 * page by one, so an offset feed silently repeats one post and skips another.
 * The id breaks ties between posts published in the same millisecond, which is
 * rare in life and constant in a seeded test.
 */
type Cursor = { publishedAt: Date; id: string };

function encodeCursor(row: PostRow): string {
  const publishedAt = row.publishedAt ?? row.createdAt;
  return Buffer.from(`${publishedAt.toISOString()}|${row.id}`, 'utf8').toString('base64url');
}

function decodeCursor(raw: string): Cursor {
  const decoded = Buffer.from(raw, 'base64url').toString('utf8');
  const [iso, id] = decoded.split('|');
  const publishedAt = iso ? new Date(iso) : new Date(Number.NaN);
  if (!id || Number.isNaN(publishedAt.getTime())) {
    // A hand-edited cursor is a client bug, not a server error.
    throw new AppError('VALIDATION_ERROR', 400, 'That feed cursor is not valid.');
  }
  return { publishedAt, id };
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
  async function getFeed(query: FeedQuery): Promise<FeedResponse> {
    if (!IMPLEMENTED_FEED_MODES.includes(query.mode as 'latest')) {
      throw new AppError(
        'FEED_MODE_UNAVAILABLE',
        409,
        `The ${query.mode} feed arrives with ranked feeds. Latest is available now.`,
      );
    }

    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    // Submitted and graded posts stay in the feed: submitting for grading is not
    // un-publishing, and a post vanishing the day it is submitted would read as
    // a deletion to everyone who had seen it.
    const where: SQL[] = [inArray(posts.status, ['published', 'submitted', 'graded'])];

    // (published_at, id) < (cursor.publishedAt, cursor.id), spelled out because
    // Drizzle has no row-value comparison helper.
    if (cursor) {
      const afterCursor = or(
        lt(posts.publishedAt, cursor.publishedAt),
        and(eq(posts.publishedAt, cursor.publishedAt), lt(posts.id, cursor.id)),
      );
      if (afterCursor) where.push(afterCursor);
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

    // One extra row answers "is there another page?" without a second count(*).
    const rows = await db
      .select()
      .from(posts)
      .where(and(...where))
      .orderBy(desc(posts.publishedAt), desc(posts.id))
      .limit(query.limit + 1);

    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: await postsService.toCards(page),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
    };
  }

  /**
   * FR-FEED-03's vocabulary, read off the archive rather than off the enums.
   * Five small grouped counts over a table that is a few thousand rows at
   * college scale — cheaper than the page of posts it accompanies, and it
   * means the bar can never offer a filter that returns nothing.
   */
  async function getFacets(): Promise<FeedFacetsDto> {
    const visible = inArray(posts.status, ['published', 'submitted', 'graded']);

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
