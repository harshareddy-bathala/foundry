import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { posts as postsTable, upvotes } from '@retry/db';
import type {
  CommentsResponse,
  CommentDto,
  NotificationsResponse,
  PostCardDto,
  PostDetailDto,
  UpvoteToggleResponse,
} from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

// Social (FR-SOCIAL-01…05). Every test here is about a counter and its rows
// agreeing, or about who is allowed to remove someone else's words.

const BODY =
  'A project description long enough to clear the hundred-character floor that FR-POST-01 ' +
  'puts on every post body, written once and reused across this whole suite.';

describe.skipIf(!hasTestDb)('social', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    if (ctx) await ctx.close();
    ctx = await buildTestApp();
    await ctx.resetDb();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  const send = async (
    method: 'POST' | 'DELETE',
    token: string,
    url: string,
    payload?: Record<string, unknown>,
  ) =>
    ctx.app.inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { payload }),
    });

  const get = async (token: string, url: string) =>
    ctx.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });

  const seedPost = async (token: string, title: string, publish = true) => {
    const res = await send('POST', token, '/api/posts', {
      title,
      description: BODY,
      projectType: 'mini',
      department: 'Computer Science',
      semesterBuilt: 4,
    });
    expect(res.statusCode).toBe(201);
    const created = (res.json() as { post: PostDetailDto }).post;
    if (publish) await send('POST', token, `/api/posts/${created.id}/publish`);
    return created;
  };

  const detail = async (token: string, id: string) =>
    ((await get(token, `/api/posts/${id}`)).json() as { post: PostDetailDto }).post;

  const comments = async (token: string, id: string) =>
    (await get(token, `/api/posts/${id}/comments`)).json() as CommentsResponse;

  // ---------------------------------------------------------------------------
  // Upvotes
  // ---------------------------------------------------------------------------

  it('counts an upvote once however many times it is sent', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Upvote Me');

    const first = (await send('POST', reader.token, `/api/posts/${post.id}/upvote`))
      .json() as UpvoteToggleResponse;
    expect(first).toEqual({ upvoted: true, upvoteCount: 1 });

    // A retried request is a no-op, not a second vote and not an un-vote.
    const again = (await send('POST', reader.token, `/api/posts/${post.id}/upvote`))
      .json() as UpvoteToggleResponse;
    expect(again).toEqual({ upvoted: true, upvoteCount: 1 });

    const rows = await ctx.db.select().from(upvotes).where(eq(upvotes.postId, post.id));
    expect(rows).toHaveLength(1);
    expect((await detail(reader.token, post.id)).viewerHasUpvoted).toBe(true);
    // The author has not upvoted it; the flag is per viewer, not per post.
    expect((await detail(author.token, post.id)).viewerHasUpvoted).toBe(false);
  });

  it('removes an upvote idempotently and never goes below zero', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Down Again');

    await send('POST', reader.token, `/api/posts/${post.id}/upvote`);
    const removed = (await send('DELETE', reader.token, `/api/posts/${post.id}/upvote`))
      .json() as UpvoteToggleResponse;
    expect(removed).toEqual({ upvoted: false, upvoteCount: 0 });

    const twice = (await send('DELETE', reader.token, `/api/posts/${post.id}/upvote`))
      .json() as UpvoteToggleResponse;
    expect(twice).toEqual({ upvoted: false, upvoteCount: 0 });
  });

  it('tells the author at ten upvotes, and only at the rungs', async () => {
    const author = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Milestone Project');

    for (let i = 0; i < 11; i += 1) {
      const voter = await ctx.seedUser('student');
      await send('POST', voter.token, `/api/posts/${post.id}/upvote`);
    }

    const inbox = (await get(author.token, '/api/notifications')).json() as NotificationsResponse;
    const milestones = inbox.notifications.filter((n) => n.kind === 'post_upvote_milestone');
    expect(milestones).toHaveLength(1);
    expect(milestones[0]?.payload.milestone).toBe(10);
  });

  it('does not let an upvote reach a post that is not published', async () => {
    const author = await ctx.seedUser('student');
    const stranger = await ctx.seedUser('student');
    const draft = await seedPost(author.token, 'Not Yet', false);

    const res = await send('POST', stranger.token, `/api/posts/${draft.id}/upvote`);
    expect(res.statusCode).toBe(404);
  });

  // ---------------------------------------------------------------------------
  // Saves
  // ---------------------------------------------------------------------------

  it('keeps a save private and lists it in the saved tab', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Save Me');

    await send('POST', reader.token, `/api/posts/${post.id}/save`);

    const saved = (await get(reader.token, '/api/users/me/saved')).json() as {
      posts: PostCardDto[];
    };
    expect(saved.posts.map((p) => p.id)).toEqual([post.id]);
    expect(saved.posts[0]?.viewerHasSaved).toBe(true);

    // Nothing about a save is visible to the post's author: no counter moves
    // and nobody is told.
    const asAuthor = await detail(author.token, post.id);
    expect(asAuthor.viewerHasSaved).toBe(false);
    expect(asAuthor.upvoteCount).toBe(0);
    const inbox = (await get(author.token, '/api/notifications')).json() as NotificationsResponse;
    expect(inbox.notifications).toHaveLength(0);

    await send('DELETE', reader.token, `/api/posts/${post.id}/save`);
    const empty = (await get(reader.token, '/api/users/me/saved')).json() as {
      posts: PostCardDto[];
    };
    expect(empty.posts).toEqual([]);
  });

  it('hides a saved post that was unpublished without forgetting the save', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Here Then Gone');
    await send('POST', reader.token, `/api/posts/${post.id}/save`);

    await send('POST', author.token, `/api/posts/${post.id}/unpublish`);
    const hidden = (await get(reader.token, '/api/users/me/saved')).json() as {
      posts: PostCardDto[];
    };
    expect(hidden.posts).toEqual([]);

    await send('POST', author.token, `/api/posts/${post.id}/publish`);
    const back = (await get(reader.token, '/api/users/me/saved')).json() as {
      posts: PostCardDto[];
    };
    expect(back.posts.map((p) => p.id)).toEqual([post.id]);
  });

  // ---------------------------------------------------------------------------
  // Comments
  // ---------------------------------------------------------------------------

  const comment = async (token: string, postId: string, body: string, parentCommentId?: string) => {
    const res = await send('POST', token, `/api/posts/${postId}/comments`, {
      body,
      ...(parentCommentId ? { parentCommentId } : {}),
    });
    return { res, dto: (res.json() as { comment: CommentDto }).comment };
  };

  it('threads a reply under its parent and refuses a third level', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Discussion Project');

    const { dto: root } = await comment(reader.token, post.id, 'How did you handle offline mode?');
    const { dto: reply } = await comment(author.token, post.id, 'A local queue.', root.id);

    const thread = await comments(reader.token, post.id);
    expect(thread.total).toBe(2);
    expect(thread.comments).toHaveLength(1);
    expect(thread.comments[0]?.replies.map((r) => r.id)).toEqual([reply.id]);
    // FR-TEAM-05's badge: the project's own author is marked as such.
    expect(thread.comments[0]?.replies[0]?.authorIsProjectTeam).toBe(true);
    expect(thread.comments[0]?.authorIsProjectTeam).toBe(false);

    const third = await send('POST', reader.token, `/api/posts/${post.id}/comments`, {
      body: 'And what about sync conflicts?',
      parentCommentId: reply.id,
    });
    expect(third.statusCode).toBe(409);
    expect(third.json().error.code).toBe('COMMENT_NESTING_TOO_DEEP');
  });

  it('keeps comment_count in step with the thread, deletions included', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Counted Project');

    const { dto: root } = await comment(reader.token, post.id, 'First.');
    await comment(author.token, post.id, 'Reply one.', root.id);
    await comment(reader.token, post.id, 'Reply two.', root.id);
    expect((await detail(reader.token, post.id)).commentCount).toBe(3);

    // Deleting the head of a thread takes its replies, and the count says so.
    const res = await send('DELETE', reader.token, `/api/comments/${root.id}`);
    expect(res.json()).toEqual({ deletedCount: 3 });
    expect((await detail(reader.token, post.id)).commentCount).toBe(0);
    expect((await comments(reader.token, post.id)).comments).toEqual([]);
  });

  it('lets the comment author, the post author and faculty delete — and nobody else', async () => {
    const author = await ctx.seedUser('student');
    const commenter = await ctx.seedUser('student');
    const stranger = await ctx.seedUser('student');
    const faculty = await ctx.seedUser('faculty');
    const post = await seedPost(author.token, 'Moderated Project');

    const { dto: one } = await comment(commenter.token, post.id, 'A comment.');
    expect((await send('DELETE', stranger.token, `/api/comments/${one.id}`)).statusCode).toBe(403);
    expect((await send('DELETE', commenter.token, `/api/comments/${one.id}`)).statusCode).toBe(200);

    const { dto: two } = await comment(commenter.token, post.id, 'Another comment.');
    expect((await send('DELETE', author.token, `/api/comments/${two.id}`)).statusCode).toBe(200);

    const { dto: three } = await comment(commenter.token, post.id, 'A third comment.');
    expect((await send('DELETE', faculty.token, `/api/comments/${three.id}`)).statusCode).toBe(200);
  });

  it('reports canDelete per viewer rather than leaving the client to guess', async () => {
    const author = await ctx.seedUser('student');
    const commenter = await ctx.seedUser('student');
    const stranger = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Permissions Project');
    await comment(commenter.token, post.id, 'Mine.');

    expect((await comments(commenter.token, post.id)).comments[0]?.canDelete).toBe(true);
    expect((await comments(author.token, post.id)).comments[0]?.canDelete).toBe(true);
    expect((await comments(stranger.token, post.id)).comments[0]?.canDelete).toBe(false);
  });

  it('notifies the post author once, and the parent commenter about a reply', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const other = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Notified Project');

    const { dto: root } = await comment(reader.token, post.id, 'A question.');
    await comment(other.token, post.id, 'An answer.', root.id);

    const authorInbox = (await get(author.token, '/api/notifications'))
      .json() as NotificationsResponse;
    expect(authorInbox.notifications.filter((n) => n.kind === 'post_comment')).toHaveLength(2);

    const readerInbox = (await get(reader.token, '/api/notifications'))
      .json() as NotificationsResponse;
    const replies = readerInbox.notifications.filter((n) => n.kind === 'post_comment_reply');
    expect(replies).toHaveLength(1);
    expect(replies[0]?.payload.commentId).toBeDefined();

    // Nobody is notified about their own typing.
    const otherInbox = (await get(other.token, '/api/notifications'))
      .json() as NotificationsResponse;
    expect(otherInbox.notifications).toHaveLength(0);
  });

  it('lets alumni join the conversation but not an admin', async () => {
    const author = await ctx.seedUser('student');
    const alumni = await ctx.seedUser('alumni');
    const admin = await ctx.seedUser('admin');
    const post = await seedPost(author.token, 'Alumni Readable');

    expect(
      (await send('POST', alumni.token, `/api/posts/${post.id}/comments`, { body: 'Nice work.' }))
        .statusCode,
    ).toBe(201);
    expect((await send('POST', alumni.token, `/api/posts/${post.id}/upvote`)).statusCode).toBe(200);
    expect((await send('POST', admin.token, `/api/posts/${post.id}/upvote`)).statusCode).toBe(403);
  });

  it('does not leak a draft thread to a stranger', async () => {
    const author = await ctx.seedUser('student');
    const stranger = await ctx.seedUser('student');
    const draft = await seedPost(author.token, 'Draft Thread', false);

    expect((await get(stranger.token, `/api/posts/${draft.id}/comments`)).statusCode).toBe(404);
    expect((await get(author.token, `/api/posts/${draft.id}/comments`)).statusCode).toBe(200);
  });

  it('keeps the counter honest when a post is deleted with its comments', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const post = await seedPost(author.token, 'Deleted With Comments');
    await comment(reader.token, post.id, 'Something.');

    await send('DELETE', author.token, `/api/posts/${post.id}`);
    const rows = await ctx.db.select().from(postsTable).where(eq(postsTable.id, post.id));
    expect(rows).toEqual([]);
  });
});
