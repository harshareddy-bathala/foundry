import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  comments,
  notifications,
  posts,
  saves,
  teamMembers,
  upvotes,
  users,
  type CommentRow,
  type Db,
  type NotificationKind,
  type PostRow,
} from '@retry/db';
import type {
  CommentDeleteResponse,
  CommentDto,
  CommentsResponse,
  CreateCommentInput,
  PostCardDto,
  SaveToggleResponse,
  UpvoteToggleResponse,
} from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { PostsService } from './posts.service.js';

/**
 * Social (FR-SOCIAL-01…06). Upvotes, saves and comments.
 *
 * Every write here touches two things — a row and a denormalised counter on
 * `posts` — so every write here is a transaction. A counter that disagrees
 * with its rows is not a rendering bug: it is the number the feed sorts on.
 */

/**
 * FR-NOTIF-01's "upvote milestone". Three rungs, and only the exact number
 * fires: a post that gains two upvotes at once crosses 10 once, not twice, and
 * an author is not told about their eleventh.
 */
const UPVOTE_MILESTONES = [10, 50, 100] as const;

/**
 * A thread the detail page renders in one go. Past this the page is not a
 * conversation any more and needs paging of its own — a Phase 7 problem, and
 * a limit that says so is better than a page that quietly truncates.
 */
const MAX_COMMENTS_PER_POST = 500;

export type SocialServiceDeps = { db: Db; postsService: PostsService };

/**
 * `canModerate` is passed IN by the route rather than derived here.
 *
 * FR-SOCIAL-04 gives faculty the right to delete any comment, which is a role
 * fact — and Hard Rule 6 keeps roles in the middleware layer. The route reads
 * the role it already holds and hands the service a capability; the service
 * decides on facts about rows (who wrote the comment, who owns the post) and
 * never learns what anyone's role is.
 */
export type CommentActor = { id: string; canModerate: boolean };

export function createSocialService({ db, postsService }: SocialServiceDeps) {
  type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

  // ---------------------------------------------------------------------------
  // Upvotes (FR-SOCIAL-01)
  // ---------------------------------------------------------------------------

  /**
   * Set, not toggle — two idempotent endpoints rather than one that flips.
   *
   * A toggle looks tidier until the network retries it: a POST that times out
   * and is sent again un-does the upvote it just made, and the student sees the
   * count bounce for reasons nothing in the UI can explain. Asking for the
   * state you want makes a retry a no-op.
   *
   * The insert decides whether anything happened. `onConflictDoNothing` returns
   * no row when the upvote already existed, so the counter moves exactly when a
   * row appears — no read-then-write for two simultaneous taps to slip past.
   */
  async function setUpvote(
    postSlugOrId: string,
    userId: string,
    upvoted: boolean,
  ): Promise<UpvoteToggleResponse> {
    const post = await postsService.loadVisiblePost(postSlugOrId, userId);

    return db.transaction(async (tx) => {
      if (!upvoted) {
        const removed = await tx
          .delete(upvotes)
          .where(and(eq(upvotes.postId, post.id), eq(upvotes.userId, userId)))
          .returning({ id: upvotes.id });
        if (removed.length === 0) {
          return { upvoted: false, upvoteCount: post.upvoteCount };
        }
        const [row] = await tx
          .update(posts)
          .set({ upvoteCount: sql`greatest(${posts.upvoteCount} - 1, 0)` })
          .where(eq(posts.id, post.id))
          .returning({ upvoteCount: posts.upvoteCount });
        return { upvoted: false, upvoteCount: row?.upvoteCount ?? 0 };
      }

      const inserted = await tx
        .insert(upvotes)
        .values({ postId: post.id, userId })
        .onConflictDoNothing({ target: [upvotes.postId, upvotes.userId] })
        .returning({ id: upvotes.id });
      if (inserted.length === 0) {
        return { upvoted: true, upvoteCount: post.upvoteCount };
      }

      const [row] = await tx
        .update(posts)
        .set({ upvoteCount: sql`${posts.upvoteCount} + 1` })
        .where(eq(posts.id, post.id))
        .returning({ upvoteCount: posts.upvoteCount });
      const upvoteCount = row?.upvoteCount ?? 0;

      // Written inside the transaction: an author told about a milestone that
      // then rolled back would have been told about a number that never was.
      if (
        post.authorId !== userId &&
        UPVOTE_MILESTONES.includes(upvoteCount as (typeof UPVOTE_MILESTONES)[number])
      ) {
        await tx.insert(notifications).values({
          userId: post.authorId,
          kind: 'post_upvote_milestone' satisfies NotificationKind,
          payload: {
            postId: post.id,
            postSlug: post.slug,
            postTitle: post.title,
            milestone: upvoteCount,
          },
        });
      }

      return { upvoted: true, upvoteCount };
    });
  }

  // ---------------------------------------------------------------------------
  // Saves (FR-SOCIAL-05)
  // ---------------------------------------------------------------------------

  /**
   * A save is private: no counter moves, nobody is notified, and the author of
   * the post is never told. That is the whole difference from an upvote, and it
   * is why these are two tables rather than one with a `kind`.
   */
  async function setSave(
    postSlugOrId: string,
    userId: string,
    saved: boolean,
  ): Promise<SaveToggleResponse> {
    const post = await postsService.loadVisiblePost(postSlugOrId, userId);
    if (!saved) {
      await db.delete(saves).where(and(eq(saves.postId, post.id), eq(saves.userId, userId)));
      return { saved: false };
    }
    await db
      .insert(saves)
      .values({ postId: post.id, userId })
      .onConflictDoNothing({ target: [saves.postId, saves.userId] });
    return { saved: true };
  }

  /** The Saved tab (FR-SOCIAL-05), most recently saved first. */
  async function listSaved(userId: string): Promise<PostCardDto[]> {
    const rows = await db
      .select({ post: posts })
      .from(saves)
      .innerJoin(posts, eq(posts.id, saves.postId))
      .where(eq(saves.userId, userId))
      .orderBy(desc(saves.createdAt));

    // A post saved while published and unpublished since is not shown — but the
    // save row stays, so it reappears if the author publishes again rather than
    // being silently dropped from someone's bookmarks.
    const visible = rows
      .map((r) => r.post)
      .filter((p) => postsService.PUBLIC_STATUSES.includes(p.status) || p.authorId === userId);
    return postsService.toCards(visible, userId);
  }

  // ---------------------------------------------------------------------------
  // Comments (FR-SOCIAL-02/03/04)
  // ---------------------------------------------------------------------------

  async function listComments(postSlugOrId: string, actor: CommentActor): Promise<CommentsResponse> {
    const post = await postsService.loadVisiblePost(postSlugOrId, actor.id);
    const rows = await db
      .select({
        comment: comments,
        authorName: users.name,
        authorAvatarUrl: users.avatarUrl,
        authorDepartment: users.department,
      })
      .from(comments)
      .innerJoin(users, eq(users.id, comments.authorId))
      .where(eq(comments.postId, post.id))
      .orderBy(asc(comments.createdAt))
      .limit(MAX_COMMENTS_PER_POST);

    const teamIds = await acceptedTeamIds(post.id);
    const isProjectTeam = (userId: string): boolean =>
      userId === post.authorId || teamIds.has(userId);

    const toDto = (row: (typeof rows)[number]): CommentDto => ({
      id: row.comment.id,
      postId: row.comment.postId,
      parentCommentId: row.comment.parentCommentId,
      body: row.comment.body,
      author: {
        id: row.comment.authorId,
        name: row.authorName,
        avatarUrl: row.authorAvatarUrl,
        department: row.authorDepartment,
      },
      authorIsProjectTeam: isProjectTeam(row.comment.authorId),
      createdAt: row.comment.createdAt.toISOString(),
      updatedAt: row.comment.updatedAt.toISOString(),
      canDelete: canDelete(row.comment, post, actor),
      replies: [],
    });

    // Roots in order, each carrying its replies in order. One pass, because the
    // rows already arrived sorted by time and a reply always follows its parent.
    const byId = new Map<string, CommentDto>();
    const roots: CommentDto[] = [];
    for (const row of rows) {
      const dto = toDto(row);
      byId.set(dto.id, dto);
      if (dto.parentCommentId === null) {
        roots.push(dto);
        continue;
      }
      // A reply whose parent is missing can only mean the parent was deleted
      // between the two statements; showing it as a root is better than
      // dropping someone's words on the floor.
      const parent = byId.get(dto.parentCommentId);
      if (parent) parent.replies.push(dto);
      else roots.push(dto);
    }

    return { comments: roots, total: rows.length };
  }

  async function createComment(
    postSlugOrId: string,
    actor: CommentActor,
    input: CreateCommentInput,
  ): Promise<CommentDto> {
    const post = await postsService.loadVisiblePost(postSlugOrId, actor.id);

    let parent: CommentRow | null = null;
    if (input.parentCommentId) {
      const [row] = await db
        .select()
        .from(comments)
        .where(eq(comments.id, input.parentCommentId))
        .limit(1);
      if (!row || row.postId !== post.id) {
        throw new AppError('NOT_FOUND', 404, 'That comment no longer exists.');
      }
      // FR-SOCIAL-03: exactly one level. Refused rather than silently
      // re-parented — flattening moves someone's words under a different
      // sentence than the one they answered.
      if (row.parentCommentId !== null) {
        throw new AppError(
          'COMMENT_NESTING_TOO_DEEP',
          409,
          'Replies go one level deep. Reply to the comment this one is under.',
        );
      }
      parent = row;
    }

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(comments)
        .values({
          postId: post.id,
          authorId: actor.id,
          parentCommentId: parent?.id ?? null,
          body: input.body,
        })
        .returning();
      if (!row) throw new Error('insert returned no comment row');

      await tx
        .update(posts)
        .set({ commentCount: sql`${posts.commentCount} + 1` })
        .where(eq(posts.id, post.id));

      await notifyOfComment(tx, post, parent, row, actor.id);
      return row;
    });

    const [author] = await db
      .select({ name: users.name, avatarUrl: users.avatarUrl, department: users.department })
      .from(users)
      .where(eq(users.id, actor.id))
      .limit(1);
    const teamIds = await acceptedTeamIds(post.id);

    return {
      id: created.id,
      postId: created.postId,
      parentCommentId: created.parentCommentId,
      body: created.body,
      author: {
        id: actor.id,
        name: author?.name ?? 'Unknown',
        avatarUrl: author?.avatarUrl ?? null,
        department: author?.department ?? null,
      },
      authorIsProjectTeam: actor.id === post.authorId || teamIds.has(actor.id),
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
      canDelete: true,
      replies: [],
    };
  }

  /**
   * FR-SOCIAL-04. Three people may delete a comment: whoever wrote it, whoever
   * owns the post it sits on, and faculty — the last of which reaches here as
   * `canModerate`, decided by the route.
   *
   * Replies go with their parent (the FK cascades), so the count comes back and
   * the UI states it before asking rather than apologising after.
   */
  async function deleteComment(
    commentId: string,
    actor: CommentActor,
  ): Promise<CommentDeleteResponse> {
    const [row] = await db.select().from(comments).where(eq(comments.id, commentId)).limit(1);
    if (!row) throw new AppError('NOT_FOUND', 404, 'That comment no longer exists.');

    const [post] = await db.select().from(posts).where(eq(posts.id, row.postId)).limit(1);
    if (!post) throw new AppError('NOT_FOUND', 404, 'That project no longer exists.');

    if (!canDelete(row, post, actor)) {
      throw new AppError(
        'NOT_COMMENT_DELETABLE',
        403,
        'You can only delete your own comments, or comments on your own project.',
      );
    }

    return db.transaction(async (tx) => {
      // Counted before the delete: after it, the cascade has already removed
      // the rows this number is about.
      const replies = await tx
        .select({ id: comments.id })
        .from(comments)
        .where(eq(comments.parentCommentId, row.id));
      const deletedCount = replies.length + 1;

      await tx.delete(comments).where(eq(comments.id, row.id));
      await tx
        .update(posts)
        .set({ commentCount: sql`greatest(${posts.commentCount} - ${deletedCount}, 0)` })
        .where(eq(posts.id, post.id));

      return { deletedCount };
    });
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function canDelete(comment: CommentRow, post: PostRow, actor: CommentActor): boolean {
    return comment.authorId === actor.id || post.authorId === actor.id || actor.canModerate;
  }

  async function acceptedTeamIds(postId: string): Promise<Set<string>> {
    const rows = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(and(eq(teamMembers.postId, postId), eq(teamMembers.status, 'accepted')));
    return new Set(rows.map((r) => r.userId));
  }

  /**
   * FR-NOTIF-01's comment notifications, deduplicated.
   *
   * The post's author hears about any comment on their project; the author of a
   * comment being replied to hears about the reply. When those are the same
   * person they get one notification, not two — and nobody is ever notified
   * about their own typing.
   */
  async function notifyOfComment(
    tx: Tx,
    post: PostRow,
    parent: CommentRow | null,
    created: CommentRow,
    actorId: string,
  ): Promise<void> {
    const [actor] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actorId))
      .limit(1);
    const payload = {
      postId: post.id,
      postSlug: post.slug,
      postTitle: post.title,
      commentId: created.id,
      actorName: actor?.name ?? 'Someone',
    };

    const rows: { userId: string; kind: NotificationKind; payload: typeof payload }[] = [];
    if (parent && parent.authorId !== actorId) {
      rows.push({ userId: parent.authorId, kind: 'post_comment_reply', payload });
    }
    if (post.authorId !== actorId && post.authorId !== parent?.authorId) {
      rows.push({ userId: post.authorId, kind: 'post_comment', payload });
    }
    if (rows.length > 0) await tx.insert(notifications).values(rows);
  }

  return { setUpvote, setSave, listSaved, listComments, createComment, deleteComment };
}

export type SocialService = ReturnType<typeof createSocialService>;
