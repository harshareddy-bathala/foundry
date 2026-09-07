import { z } from 'zod';
import {
  DOMAIN_TAGS,
  PROJECT_TYPES,
  type DomainTag,
  type PostCardDto,
  type ProjectType,
} from './posts.js';

// FR-FEED-02 names five modes. Only `latest` is served today (Phase 1); the
// ranked modes need the Redis recompute job that lands in Phase 2. The enum
// lists all five now so that phase widens an accepted VALUE rather than
// changing the shape of every client call.
export const FEED_MODES = ['latest', 'for-you', 'department', 'discover', 'trending'] as const;
export type FeedMode = (typeof FEED_MODES)[number];

export const IMPLEMENTED_FEED_MODES = ['latest'] as const satisfies readonly FeedMode[];

/** FR-FEED-04: at least 20 per page. */
export const FEED_PAGE_SIZE = 20;

/**
 * FR-FEED-03's filters. Every one of these is a real column on `posts`, so
 * they work on the `latest` feed today rather than waiting for ranking:
 * narrowing a list is not the same problem as ordering one.
 *
 * `q` is a plain substring match over title and description. It is not
 * pgvector semantic search (FR-SEARCH, Phase 2) and does not pretend to be —
 * but a student looking for "attendance" should not have to scroll for it.
 */
export const feedQuerySchema = z
  .object({
    mode: z.enum(FEED_MODES).default('latest'),
    // Opaque keyset cursor from the previous page — never an offset, which
    // skips or repeats rows when a post is published mid-scroll.
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(FEED_PAGE_SIZE),
    department: z.string().trim().min(1).max(80).optional(),
    projectType: z.enum(PROJECT_TYPES).optional(),
    domain: z.enum(DOMAIN_TAGS).optional(),
    semester: z.coerce.number().int().min(1).max(8).optional(),
    // Repeatable in the query string (?tech=React&tech=Node.js); a single
    // value arrives as a string, so both shapes are accepted and normalised.
    tech: z
      .union([z.string(), z.array(z.string())])
      .transform((v) => (Array.isArray(v) ? v : [v]))
      .pipe(z.array(z.string().trim().min(1).max(40)).max(5))
      .optional(),
    q: z.string().trim().min(2).max(80).optional(),
  })
  .strict();
export type FeedQuery = z.infer<typeof feedQuerySchema>;

/** The filter half of a feed query — what the filter bar owns. */
export type FeedFilters = Pick<
  FeedQuery,
  'department' | 'projectType' | 'domain' | 'semester' | 'tech' | 'q'
>;

export type FeedResponse = {
  items: PostCardDto[];
  /** Pass back as ?cursor= for the next page; null when the feed is exhausted. */
  nextCursor: string | null;
};

/**
 * What the filter bar is allowed to offer. Computed from the posts that
 * actually exist rather than from the enums: offering "Mechatronics" in a
 * college that has never posted one is a filter that can only disappoint.
 * Counts let the bar show how much a choice will narrow the list.
 */
export type FeedFacetsDto = {
  departments: { value: string; count: number }[];
  projectTypes: { value: ProjectType; count: number }[];
  domains: { value: DomainTag; count: number }[];
  semesters: { value: number; count: number }[];
  tech: { value: string; count: number }[];
  total: number;
};
