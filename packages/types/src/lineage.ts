import { z } from 'zod';
import type { PostStatus, ProjectType } from './posts.js';

// Lineage (SRS §4.4 FR-LINEAGE-01…07). The DAG is one self-FK on `posts`; the
// only thing that needs a contract is the fork input and the traversal result.

/**
 * FR-LINEAGE-01. The rationale is the whole point of the gesture: a fork with
 * no stated intent is a copy, and the archive already has a word for that.
 * Fifty characters is roughly one honest sentence.
 */
export const MIN_FORK_RATIONALE_LENGTH = 50;
export const MAX_FORK_RATIONALE_LENGTH = 2000;

export const forkPostSchema = z
  .object({
    rationale: z
      .string()
      .trim()
      .min(MIN_FORK_RATIONALE_LENGTH)
      .max(MAX_FORK_RATIONALE_LENGTH),
  })
  .strict();
export type ForkPostInput = z.infer<typeof forkPostSchema>;

/** What a fork inherits from its parent (FR-LINEAGE-02) — all still editable. */
export const FORK_TITLE_SUFFIX = ' — fork';

/**
 * One node of the family tree. Deliberately thinner than a post card: a tree
 * draws titles and edges, and shipping 40 excerpts and cover images to draw
 * 40 boxes is a page of prose nobody reads.
 */
export type LineageNodeDto = {
  id: string;
  slug: string;
  title: string;
  authorId: string;
  authorName: string;
  department: string;
  projectType: ProjectType;
  status: PostStatus;
  parentPostId: string | null;
  /** Distance from the post that was asked about: 1 = its parent or its child. */
  depth: number;
  forkCount: number;
  upvoteCount: number;
  publishedAt: string | null;
};

/**
 * FR-LINEAGE-04. Ancestors go up, descendants go down, both with depth, and the
 * post asked about is `self` rather than a depth-0 row in either list — a tree
 * that includes its own root twice is a tree every caller has to de-duplicate.
 */
export type LineageDto = {
  self: LineageNodeDto;
  /** Nearest parent first. */
  ancestors: LineageNodeDto[];
  /** Breadth-first: every direct fork before any grandchild. */
  descendants: LineageNodeDto[];
  /** Ancestors + descendants; 0 means this post is alone in the archive. */
  relativeCount: number;
};

export type LineageResponse = { lineage: LineageDto };
