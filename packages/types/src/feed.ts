import { z } from 'zod';
import type { PostCardDto } from './posts.js';

// FR-FEED-02 names five modes. Only `latest` is served today (Phase 1); the
// ranked modes need the Redis recompute job that lands in Phase 2. The enum
// lists all five now so that phase widens an accepted VALUE rather than
// changing the shape of every client call.
export const FEED_MODES = ['latest', 'for-you', 'department', 'discover', 'trending'] as const;
export type FeedMode = (typeof FEED_MODES)[number];

export const IMPLEMENTED_FEED_MODES = ['latest'] as const satisfies readonly FeedMode[];

/** FR-FEED-04: at least 20 per page. */
export const FEED_PAGE_SIZE = 20;

export const feedQuerySchema = z
  .object({
    mode: z.enum(FEED_MODES).default('latest'),
    // Opaque keyset cursor from the previous page — never an offset, which
    // skips or repeats rows when a post is published mid-scroll.
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(FEED_PAGE_SIZE),
  })
  .strict();
export type FeedQuery = z.infer<typeof feedQuerySchema>;

export type FeedResponse = {
  items: PostCardDto[];
  /** Pass back as ?cursor= for the next page; null when the feed is exhausted. */
  nextCursor: string | null;
};
