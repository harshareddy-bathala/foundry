import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { posts, type Db, type PostRow } from '@retry/db';
import type { FeedQuery, FeedResponse } from '@retry/types';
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
    const visible = inArray(posts.status, ['published', 'submitted', 'graded']);

    // (published_at, id) < (cursor.publishedAt, cursor.id), spelled out because
    // Drizzle has no row-value comparison helper.
    const afterCursor = cursor
      ? or(
          lt(posts.publishedAt, cursor.publishedAt),
          and(eq(posts.publishedAt, cursor.publishedAt), lt(posts.id, cursor.id)),
        )
      : undefined;

    // One extra row answers "is there another page?" without a second count(*).
    const rows = await db
      .select()
      .from(posts)
      .where(afterCursor ? and(visible, afterCursor) : visible)
      .orderBy(desc(posts.publishedAt), desc(posts.id))
      .limit(query.limit + 1);

    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: await postsService.toCards(page),
      nextCursor: rows.length > query.limit && last ? encodeCursor(last) : null,
    };
  }

  return { getFeed };
}

export type FeedService = ReturnType<typeof createFeedService>;
