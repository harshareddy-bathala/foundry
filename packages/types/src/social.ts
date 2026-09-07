import { z } from 'zod';
import type { PostAuthorDto } from './posts.js';

// Social (SRS §4.9 FR-SOCIAL-01…06). Upvote, save, comment, share.

export const MAX_COMMENT_LENGTH = 4000;

/**
 * FR-SOCIAL-02/03. `parentCommentId` is the only nesting control there is:
 * present means a reply, absent means a root comment, and a reply to a reply
 * is refused by the service (409) rather than silently flattened — flattening
 * moves someone's words under a different sentence than they answered.
 */
export const createCommentSchema = z
  .object({
    body: z.string().trim().min(1).max(MAX_COMMENT_LENGTH),
    parentCommentId: z.string().uuid().optional(),
  })
  .strict();
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

export type CommentDto = {
  id: string;
  postId: string;
  parentCommentId: string | null;
  /** Markdown, rendered by the same component as a post description. */
  body: string;
  author: PostAuthorDto;
  /** FR-TEAM-05's badge, computed: the post's author, or an accepted teammate. */
  authorIsProjectTeam: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * FR-SOCIAL-04, decided by the server. The client must not re-derive it —
   * "my comment, or a comment on my post, or I am faculty" is three facts the
   * browser only partly has.
   */
  canDelete: boolean;
  /** Only ever populated on a root comment; one level of nesting, exactly. */
  replies: CommentDto[];
};

export type CommentsResponse = {
  comments: CommentDto[];
  /** Roots plus replies — what `posts.comment_count` holds. */
  total: number;
};

export type CommentResponse = { comment: CommentDto };

/**
 * The result of a toggle. The count comes back with it so the button does not
 * have to guess: an optimistic +1 that disagrees with the server is a number
 * that flickers on the next refetch.
 */
export type UpvoteToggleResponse = { upvoted: boolean; upvoteCount: number };
export type SaveToggleResponse = { saved: boolean };

/**
 * How many replies a delete will take with it (FR-SOCIAL-04). Returned so the
 * client can say "this also removes 3 replies" *before* asking, rather than
 * apologising after.
 */
export type CommentDeleteResponse = { deletedCount: number };
