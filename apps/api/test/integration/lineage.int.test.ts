import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { posts as postsTable } from '@retry/db';
import type { LineageDto, NotificationsResponse, PostDetailDto } from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

// Lineage (FR-LINEAGE-01…07). The interesting cases are the ones a fork can get
// wrong quietly: a counter that counts drafts, a tree that leaks one, and an
// inherited field that mis-attributes someone else's work.

const BODY =
  'A project description long enough to clear the hundred-character floor that FR-POST-01 ' +
  'puts on every post body, written once and reused across this whole suite.';

const RATIONALE =
  'I want to add offline support and replace the polling loop with a websocket connection.';

describe.skipIf(!hasTestDb)('lineage', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    if (ctx) await ctx.close();
    ctx = await buildTestApp();
    await ctx.resetDb();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  const post = async (token: string, url: string, payload?: Record<string, unknown>) =>
    ctx.app.inject({
      method: 'POST',
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(payload === undefined ? {} : { payload }),
    });

  const get = async (token: string, url: string) =>
    ctx.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });

  const seedPost = async (
    token: string,
    title: string,
    publish = true,
    overrides: Record<string, unknown> = {},
  ) => {
    const res = await post(token, '/api/posts', {
      title,
      description: BODY,
      projectType: 'mini',
      department: 'Computer Science',
      semesterBuilt: 4,
      techStack: ['React', 'Node.js'],
      githubUrl: 'https://github.com/example/parent',
      ...overrides,
    });
    expect(res.statusCode).toBe(201);
    const created = (res.json() as { post: PostDetailDto }).post;
    if (publish) await post(token, `/api/posts/${created.id}/publish`);
    return created;
  };

  const fork = async (token: string, postId: string, rationale = RATIONALE) =>
    post(token, `/api/posts/${postId}/fork`, { rationale });

  const detail = async (token: string, slugOrId: string) =>
    ((await get(token, `/api/posts/${slugOrId}`)).json() as { post: PostDetailDto }).post;

  const lineageOf = async (token: string, slugOrId: string) =>
    ((await get(token, `/api/posts/${slugOrId}/lineage`)).json() as { lineage: LineageDto }).lineage;

  it('creates a draft that carries the parent, the rationale and an editable title', async () => {
    const author = await ctx.seedUser('student');
    const forker = await ctx.seedUser('student');
    const parent = await seedPost(author.token, 'Attendance Tracker');

    const res = await fork(forker.token, parent.id);
    expect(res.statusCode).toBe(201);
    const forked = (res.json() as { post: PostDetailDto }).post;

    expect(forked.status).toBe('draft');
    expect(forked.title).toBe('Attendance Tracker — fork');
    expect(forked.forkRationale).toBe(RATIONALE);
    expect(forked.parent).toMatchObject({ id: parent.id, title: 'Attendance Tracker' });
    // FR-LINEAGE-02's inheritance: the things you would otherwise retype.
    expect(forked.techStack).toEqual(['React', 'Node.js']);
    expect(forked.projectType).toBe('mini');
    // Not the parent's links: a new post pointing at someone else's repository
    // is a mis-attribution the student never made.
    expect(forked.githubUrl).toBeNull();
    // Not the parent's prose either.
    expect(forked.description).not.toContain(BODY);
    expect(forked.description).toContain(RATIONALE);
  });

  it('refuses a rationale that is not one honest sentence', async () => {
    const author = await ctx.seedUser('student');
    const forker = await ctx.seedUser('student');
    const parent = await seedPost(author.token, 'Bus Tracker');

    const res = await fork(forker.token, parent.id, 'because');
    expect(res.statusCode).toBe(400);
  });

  it('will not fork something that has never been published', async () => {
    const author = await ctx.seedUser('student');
    const parent = await seedPost(author.token, 'Secret Draft', false);

    // Its own author can see it, and is told why rather than getting a 404.
    const own = await fork(author.token, parent.id);
    expect(own.statusCode).toBe(409);
    expect(own.json().error.code).toBe('POST_NOT_FORKABLE');

    // A stranger does not learn it exists at all.
    const stranger = await ctx.seedUser('student');
    expect((await fork(stranger.token, parent.id)).statusCode).toBe(404);
  });

  it('counts only forks that are actually visible', async () => {
    const author = await ctx.seedUser('student');
    const forker = await ctx.seedUser('student');
    const parent = await seedPost(author.token, 'Water Level Monitor');

    const forked = (
      (await fork(forker.token, parent.id)).json() as { post: PostDetailDto }
    ).post;
    // A draft fork is not part of the archive yet.
    expect((await detail(author.token, parent.id)).forkCount).toBe(0);

    await post(forker.token, `/api/posts/${forked.id}/publish`);
    expect((await detail(author.token, parent.id)).forkCount).toBe(1);

    await post(forker.token, `/api/posts/${forked.id}/unpublish`);
    expect((await detail(author.token, parent.id)).forkCount).toBe(0);

    // And a deleted fork stops counting rather than leaving a number behind.
    await post(forker.token, `/api/posts/${forked.id}/publish`);
    expect((await detail(author.token, parent.id)).forkCount).toBe(1);
    await ctx.app.inject({
      method: 'DELETE',
      url: `/api/posts/${forked.id}`,
      headers: { authorization: `Bearer ${forker.token}` },
    });
    expect((await detail(author.token, parent.id)).forkCount).toBe(0);
  });

  it('defaults the fork to the forker department, which is what makes a fork cross-department', async () => {
    const author = await ctx.seedUser('student', { department: 'Computer Science' });
    const forker = await ctx.seedUser('student', { department: 'Mechatronics', semester: 6 });
    const parent = await seedPost(author.token, 'Line Follower', true, {
      department: 'Computer Science',
    });

    const forked = ((await fork(forker.token, parent.id)).json() as { post: PostDetailDto }).post;
    expect(forked.department).toBe('Mechatronics');
    expect(forked.semesterBuilt).toBe(6);
    // FR-LINEAGE-06: the attribution line can say the fork crossed departments.
    expect(forked.parent?.department).toBe('Computer Science');
  });

  it('tells the parent author, and does not tell you about your own fork', async () => {
    const author = await ctx.seedUser('student');
    const forker = await ctx.seedUser('student');
    const parent = await seedPost(author.token, 'Hostel Menu App');

    await fork(forker.token, parent.id);
    const inbox = (await get(author.token, '/api/notifications')).json() as NotificationsResponse;
    const forkNote = inbox.notifications.find((n) => n.kind === 'post_forked');
    expect(forkNote?.payload.postId).toBe(parent.id);
    expect(forkNote?.payload.forkId).toBeDefined();

    // Forking your own project is allowed — a v2 is a legitimate thing to do —
    // and does not notify you about yourself.
    await fork(author.token, parent.id);
    const own = (await get(author.token, '/api/notifications')).json() as NotificationsResponse;
    expect(own.notifications.filter((n) => n.kind === 'post_forked')).toHaveLength(1);
  });

  it('walks up and down with depth, and never counts the post itself as its own relative', async () => {
    const a = await ctx.seedUser('student');
    const b = await ctx.seedUser('student');
    const c = await ctx.seedUser('student');

    const root = await seedPost(a.token, 'Generation One');
    const child = ((await fork(b.token, root.id)).json() as { post: PostDetailDto }).post;
    await post(b.token, `/api/posts/${child.id}/publish`);
    const grandchild = ((await fork(c.token, child.id)).json() as { post: PostDetailDto }).post;
    await post(c.token, `/api/posts/${grandchild.id}/publish`);

    const fromMiddle = await lineageOf(a.token, child.id);
    expect(fromMiddle.self.id).toBe(child.id);
    expect(fromMiddle.ancestors.map((n) => [n.id, n.depth])).toEqual([[root.id, 1]]);
    expect(fromMiddle.descendants.map((n) => [n.id, n.depth])).toEqual([[grandchild.id, 1]]);
    expect(fromMiddle.relativeCount).toBe(2);

    const fromRoot = await lineageOf(a.token, root.id);
    expect(fromRoot.ancestors).toEqual([]);
    expect(fromRoot.descendants.map((n) => n.depth)).toEqual([1, 2]);
  });

  it('keeps an unpublished fork out of everyone else tree', async () => {
    const author = await ctx.seedUser('student');
    const forker = await ctx.seedUser('student');
    const root = await seedPost(author.token, 'Public Root');
    await fork(forker.token, root.id);

    expect((await lineageOf(author.token, root.id)).descendants).toEqual([]);
    // Its own author still sees it — it is their draft.
    const theirs = await lineageOf(forker.token, root.id);
    expect(theirs.descendants).toHaveLength(1);
    expect(theirs.descendants[0]?.status).toBe('draft');
  });

  it('survives a cycle the API cannot create but a database can hold', async () => {
    const author = await ctx.seedUser('student');
    const a = await seedPost(author.token, 'Cycle A');
    const b = await seedPost(author.token, 'Cycle B');

    // TESTING.md §3.1's "cycle impossibility". It is impossible through the
    // API — a fork always creates a NEW row, and `parent_post_id` is not in the
    // update schema — so the only way to prove the traversal is safe is to
    // write one directly and watch the depth cap hold. Without it a recursive
    // CTE meeting a cycle does not error: it runs until the server dies.
    await ctx.db
      .update(postsTable)
      .set({ parentPostId: b.id })
      .where(eq(postsTable.id, a.id));
    await ctx.db
      .update(postsTable)
      .set({ parentPostId: a.id })
      .where(eq(postsTable.id, b.id));

    const res = await get(author.token, `/api/posts/${a.id}/lineage`);
    expect(res.statusCode).toBe(200);
    const lineage = (res.json() as { lineage: LineageDto }).lineage;
    // Bounded, and bounded by the cap rather than by luck.
    expect(lineage.ancestors.length).toBeLessThanOrEqual(50);
    expect(lineage.descendants.length).toBeLessThanOrEqual(200);
  }, 20_000);

  it('refuses to let an edit move a post to a different parent', async () => {
    const author = await ctx.seedUser('student');
    const forker = await ctx.seedUser('student');
    const parent = await seedPost(author.token, 'Immutable Parent');
    const other = await seedPost(author.token, 'Another Project');
    const forked = ((await fork(forker.token, parent.id)).json() as { post: PostDetailDto }).post;

    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/posts/${forked.id}`,
      headers: { authorization: `Bearer ${forker.token}` },
      payload: { parentPostId: other.id },
    });
    // The field is not in the update schema at all (FR-LINEAGE-02).
    expect(res.statusCode).toBe(400);
    expect((await detail(forker.token, forked.id)).parent?.id).toBe(parent.id);
  });
});
