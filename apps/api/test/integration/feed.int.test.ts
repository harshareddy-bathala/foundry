import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FeedResponse, PostDetailDto } from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

// The Latest feed (FR-FEED-02 latest mode, FR-FEED-04 paging). The paging tests
// are the point: a keyset cursor exists specifically so a post published
// mid-scroll cannot duplicate or skip a row, and only a boundary test proves it.

const BODY =
  'A project description long enough to clear the hundred-character floor that FR-POST-01 ' +
  'puts on every post body, written once and reused across this whole suite.';

describe.skipIf(!hasTestDb)('feed', () => {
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

  /** Creates a post and optionally publishes it; returns the detail DTO. */
  const seedPost = async (token: string, title: string, publish = true) => {
    const res = await post(token, '/api/posts', {
      title,
      description: BODY,
      projectType: 'mini',
      department: 'Computer Science',
      semesterBuilt: 4,
    });
    expect(res.statusCode).toBe(201);
    const created = (res.json() as { post: PostDetailDto }).post;
    if (publish) await post(token, `/api/posts/${created.id}/publish`);
    return created;
  };

  it('returns published posts newest first', async () => {
    const student = await ctx.seedUser('student');
    await seedPost(student.token, 'First Project');
    await seedPost(student.token, 'Second Project');

    const feed = (await get(student.token, '/api/feed')).json() as FeedResponse;
    expect(feed.items.map((p) => p.title)).toEqual(['Second Project', 'First Project']);
    expect(feed.nextCursor).toBeNull();
  });

  it('excludes drafts, and includes them the moment they are published', async () => {
    const student = await ctx.seedUser('student');
    const draft = await seedPost(student.token, 'Unfinished Project', false);

    let feed = (await get(student.token, '/api/feed')).json() as FeedResponse;
    expect(feed.items).toEqual([]);

    await post(student.token, `/api/posts/${draft.id}/publish`);
    feed = (await get(student.token, '/api/feed')).json() as FeedResponse;
    expect(feed.items.map((p) => p.id)).toEqual([draft.id]);
  });

  it('keeps a submitted post in the feed', async () => {
    const student = await ctx.seedUser('student');
    const created = await seedPost(student.token, 'Submitted Project');
    await post(student.token, `/api/posts/${created.id}/submit`);

    // Submitting for grading is not un-publishing; a post vanishing that day
    // would read as a deletion to everyone who had already seen it.
    const feed = (await get(student.token, '/api/feed')).json() as FeedResponse;
    expect(feed.items.map((p) => p.id)).toEqual([created.id]);
  });

  it('pages with a cursor, losing and repeating nothing', async () => {
    const student = await ctx.seedUser('student');
    const total = 25;
    for (let i = 0; i < total; i += 1) {
      await seedPost(student.token, `Project Number ${String(i).padStart(2, '0')}`);
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/api/feed?limit=10${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const page = (await get(student.token, url)).json() as FeedResponse;
      seen.push(...page.items.map((p) => p.id));
      cursor = page.nextCursor;
      pages += 1;
      expect(pages, 'cursor paging did not terminate').toBeLessThan(10);
    } while (cursor !== null);

    expect(seen).toHaveLength(total);
    expect(new Set(seen).size, 'a post appeared on two pages').toBe(total);
  });

  it('does not shift a page when a post is published mid-scroll', async () => {
    const student = await ctx.seedUser('student');
    for (let i = 0; i < 6; i += 1) await seedPost(student.token, `Original Project ${i}`);

    const first = (await get(student.token, '/api/feed?limit=3')).json() as FeedResponse;
    // The exact failure an OFFSET feed has: a new row at the top pushes the
    // last item of page 1 down into page 2, and the reader sees it twice.
    await seedPost(student.token, 'Late Arrival Project');
    const second = (await get(
      student.token,
      `/api/feed?limit=3&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
    )).json() as FeedResponse;

    const overlap = first.items.filter((a) => second.items.some((b) => b.id === a.id));
    expect(overlap).toEqual([]);
  });

  it('collapses newlines and cuts the excerpt on a word boundary', async () => {
    const student = await ctx.seedUser('student');
    const res = await post(student.token, '/api/posts', {
      title: 'Multiline Description Project',
      description:
        'First paragraph of the write-up.\n\n' +
        'Second paragraph, which exists so that the body comfortably overruns the excerpt limit ' +
        'and therefore has to be cut somewhere sensible rather than in the middle of a word, ' +
        'which is the whole point of the helper being tested here.',
      projectType: 'mini',
      department: 'Computer Science',
      semesterBuilt: 4,
    });
    const created = (res.json() as { post: PostDetailDto }).post;
    await post(student.token, `/api/posts/${created.id}/publish`);

    const [card] = ((await get(student.token, '/api/feed')).json() as FeedResponse).items;
    expect(card?.excerpt).not.toContain('\n');
    expect(card?.excerpt.endsWith('…')).toBe(true);
    // Cut on a space, so the last word is never left as a fragment.
    expect(card?.excerpt.slice(0, -1)).not.toMatch(/\s$/);
  });

  it('rejects a corrupt cursor rather than serving the first page again', async () => {
    const student = await ctx.seedUser('student');
    const res = await get(student.token, '/api/feed?cursor=not-a-real-cursor');
    expect(res.statusCode).toBe(400);
  });

  it('says plainly that ranked modes are not built yet', async () => {
    const student = await ctx.seedUser('student');
    const res = await get(student.token, '/api/feed?mode=trending');
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('FEED_MODE_UNAVAILABLE');
  });

  it('is readable by alumni and faculty, who cannot post to it', async () => {
    const student = await ctx.seedUser('student');
    await seedPost(student.token, 'Readable Project');

    for (const role of ['alumni', 'faculty'] as const) {
      const reader = await ctx.seedUser(role);
      const feed = (await get(reader.token, '/api/feed')).json() as FeedResponse;
      expect(feed.items).toHaveLength(1);
    }
  });

  it('carries everything the post card draws (FR-POST-09)', async () => {
    const student = await ctx.seedUser('student');
    const res = await post(student.token, '/api/posts', {
      title: 'Fully Described Project',
      description: BODY,
      projectType: 'final_year',
      department: 'Computer Science',
      semesterBuilt: 6,
      domain: 'Education',
      techStack: ['React', 'Fastify'],
      demoUrl: 'https://demo.example.com',
      coverImageUrl: 'https://images.example.com/cover.png',
    });
    const created = (res.json() as { post: PostDetailDto }).post;
    await post(student.token, `/api/posts/${created.id}/publish`);

    const [card] = ((await get(student.token, '/api/feed')).json() as FeedResponse).items;
    expect(card).toMatchObject({
      title: 'Fully Described Project',
      projectType: 'final_year',
      domain: 'Education',
      techStack: ['React', 'Fastify'],
      demoUrl: 'https://demo.example.com',
      coverImageUrl: 'https://images.example.com/cover.png',
      upvoteCount: 0,
      commentCount: 0,
    });
    expect(card?.author.name).toBeTruthy();
    // The card carries a snippet, never the whole body.
    expect(card).not.toHaveProperty('description');
    expect(card?.excerpt.length).toBeLessThanOrEqual(181);
    expect(card?.excerpt.startsWith('A project description long enough')).toBe(true);
  });
});
