import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { FeedFacetsDto, FeedResponse, PostDetailDto } from '@retry/types';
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

  // -------------------------------------------------------------------------
  // The four ranked modes (FR-FEED-01/02)
  // -------------------------------------------------------------------------

  /** Publishes a post in a given department, optionally upvoted `votes` times. */
  const seedRanked = async (
    token: string,
    title: string,
    department: string,
    votes = 0,
  ): Promise<PostDetailDto> => {
    const res = await post(token, '/api/posts', {
      title,
      description: BODY,
      projectType: 'mini',
      department,
      semesterBuilt: 4,
    });
    const created = (res.json() as { post: PostDetailDto }).post;
    await post(token, `/api/posts/${created.id}/publish`);
    for (let i = 0; i < votes; i += 1) {
      const voter = await ctx.seedUser('student');
      await post(voter.token, `/api/posts/${created.id}/upvote`);
    }
    return created;
  };

  it('shows only your own department in department mode', async () => {
    const author = await ctx.seedUser('student', { department: 'Computer Science' });
    await seedRanked(author.token, 'Mine', 'Computer Science');
    await seedRanked(author.token, 'Theirs', 'Mechatronics');

    const feed = (await get(author.token, '/api/feed?mode=department')).json() as FeedResponse;
    expect(feed.items.map((p) => p.title)).toEqual(['Mine']);
  });

  it('says why department mode is empty when the profile has no department', async () => {
    const author = await ctx.seedUser('student');
    await seedRanked(author.token, 'Something', 'Computer Science');

    const feed = (await get(author.token, '/api/feed?mode=department')).json() as FeedResponse;
    // Empty because the question could not be asked, which is not the same
    // thing as "no projects" — and only the server knows which happened.
    expect(feed.items).toEqual([]);
    expect(feed.needsProfile).toBe('department');
  });

  it('excludes your own department in discover, and ranks by upvote velocity', async () => {
    const viewer = await ctx.seedUser('student', { department: 'Computer Science' });
    const author = await ctx.seedUser('student');
    await seedRanked(author.token, 'Home Turf', 'Computer Science', 5);
    await seedRanked(author.token, 'Quiet Neighbour', 'Mechatronics', 1);
    await seedRanked(author.token, 'Busy Neighbour', 'Mechatronics', 4);

    const feed = (await get(viewer.token, '/api/feed?mode=discover')).json() as FeedResponse;
    expect(feed.items.map((p) => p.title)).toEqual(['Busy Neighbour', 'Quiet Neighbour']);
  });

  it('trends on upvotes in the window, not on everything ever published', async () => {
    const viewer = await ctx.seedUser('student', { department: 'Computer Science' });
    const author = await ctx.seedUser('student');
    await seedRanked(author.token, 'Nobody Voted', 'Computer Science', 0);
    await seedRanked(author.token, 'One Vote', 'Computer Science', 1);
    await seedRanked(author.token, 'Three Votes', 'Computer Science', 3);

    const feed = (await get(viewer.token, '/api/feed?mode=trending')).json() as FeedResponse;
    // A trending tab full of zero-score posts is Latest with a different name.
    expect(feed.items.map((p) => p.title)).toEqual(['Three Votes', 'One Vote']);
  });

  it('puts your own department above a stranger department in for-you', async () => {
    const viewer = await ctx.seedUser('student', { department: 'Computer Science', semester: 4 });
    const author = await ctx.seedUser('student');
    // The popular one is in another department; the quiet one is at home. The
    // department weight is meant to outrank a handful of upvotes.
    await seedRanked(author.token, 'Popular Elsewhere', 'Mechatronics', 3);
    await seedRanked(author.token, 'Quiet At Home', 'Computer Science', 0);

    const feed = (await get(viewer.token, '/api/feed?mode=for-you')).json() as FeedResponse;
    expect(feed.items[0]?.title).toBe('Quiet At Home');
    expect(feed.items).toHaveLength(2);
  });

  it('pages a ranked feed without repeating or skipping a post', async () => {
    const viewer = await ctx.seedUser('student', { department: 'Computer Science', semester: 4 });
    const author = await ctx.seedUser('student');
    for (let i = 0; i < 7; i += 1) {
      await seedRanked(author.token, `Ranked Project ${i}`, 'Computer Science', i % 3);
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const url = `/api/feed?mode=for-you&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const body = (await get(viewer.token, url)).json() as FeedResponse;
      seen.push(...body.items.map((p) => p.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }

    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
  });

  it('carries filters into a ranked mode rather than dropping them', async () => {
    const viewer = await ctx.seedUser('student', { department: 'Computer Science', semester: 4 });
    const author = await ctx.seedUser('student');
    await seedRanked(author.token, 'Weekend One', 'Computer Science', 2);
    const mini = await seedRanked(author.token, 'Mini One', 'Computer Science', 5);

    const feed = (await get(
      viewer.token,
      '/api/feed?mode=for-you&projectType=mini&q=Mini',
    )).json() as FeedResponse;
    expect(feed.items.map((p) => p.id)).toEqual([mini.id]);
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

  // FR-FEED-03. Filters run against the same keyset query as the unfiltered
  // feed, which is the part worth testing: narrowing a list must not quietly
  // turn its paging back into an offset.
  describe('filters', () => {
    /** Three posts that differ in exactly one facet each. */
    const seedThree = async (token: string) => {
      const specs = [
        { title: 'CS Mini Web', department: 'Computer Science', projectType: 'mini', semesterBuilt: 4, domain: 'Education', techStack: ['React', 'Node.js'] },
        { title: 'ECE Weekend Rig', department: 'Electronics', projectType: 'weekend', semesterBuilt: 7, domain: 'Other', techStack: ['C++', 'Arduino'] },
        { title: 'CS Final Ledger', department: 'Computer Science', projectType: 'final_year', semesterBuilt: 6, domain: 'Fintech', techStack: ['React', 'PostgreSQL'] },
      ];
      for (const spec of specs) {
        const res = await post(token, '/api/posts', { description: BODY, ...spec });
        expect(res.statusCode).toBe(201);
        const created = (res.json() as { post: PostDetailDto }).post;
        await post(token, `/api/posts/${created.id}/publish`);
      }
    };

    const titles = async (token: string, query: string) =>
      ((await get(token, `/api/feed?${query}`)).json() as FeedResponse).items.map((p) => p.title);

    it('narrows by department, type, semester and domain', async () => {
      const student = await ctx.seedUser('student');
      await seedThree(student.token);

      expect(await titles(student.token, 'department=Computer%20Science')).toEqual([
        'CS Final Ledger',
        'CS Mini Web',
      ]);
      expect(await titles(student.token, 'projectType=weekend')).toEqual(['ECE Weekend Rig']);
      expect(await titles(student.token, 'semester=6')).toEqual(['CS Final Ledger']);
      expect(await titles(student.token, 'domain=Fintech')).toEqual(['CS Final Ledger']);
    });

    it('combines filters with AND, and tech tags with OR', async () => {
      const student = await ctx.seedUser('student');
      await seedThree(student.token);

      // Two filters narrow to their intersection.
      expect(
        await titles(student.token, 'department=Computer%20Science&projectType=mini'),
      ).toEqual(['CS Mini Web']);

      // Several tech tags widen: "show me these" means either, not both.
      expect(await titles(student.token, 'tech=Arduino&tech=PostgreSQL')).toEqual([
        'CS Final Ledger',
        'ECE Weekend Rig',
      ]);
    });

    it('searches titles and descriptions, and treats % as a character not a wildcard', async () => {
      const student = await ctx.seedUser('student');
      await seedThree(student.token);

      expect(await titles(student.token, 'q=ledger')).toEqual(['CS Final Ledger']);
      // Every body contains this phrase, so search reaches the description too.
      expect((await titles(student.token, 'q=hundred-character')).length).toBe(3);
      // Unescaped, '%%' becomes LIKE '%%%%' and matches every row. Escaped, it
      // is two literal percent signs, which no post contains.
      expect(await titles(student.token, 'q=%25%25')).toEqual([]);
    });

    it('pages a filtered feed on the same keyset cursor', async () => {
      const student = await ctx.seedUser('student');
      await seedThree(student.token);

      const first = (await get(
        student.token,
        '/api/feed?department=Computer%20Science&limit=1',
      )).json() as FeedResponse;
      expect(first.items.map((p) => p.title)).toEqual(['CS Final Ledger']);
      expect(first.nextCursor).toBeTruthy();

      const second = (await get(
        student.token,
        `/api/feed?department=Computer%20Science&limit=1&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      )).json() as FeedResponse;
      // The filter survives the cursor: the Electronics post must not reappear.
      expect(second.items.map((p) => p.title)).toEqual(['CS Mini Web']);
      expect(second.nextCursor).toBeNull();
    });
  });

  describe('facets', () => {
    it('counts only what the archive actually holds', async () => {
      const student = await ctx.seedUser('student');
      const published = await seedPost(student.token, 'A Published Project');
      await seedPost(student.token, 'A Hidden Draft', false);

      const { facets } = (await get(student.token, '/api/feed/facets')).json() as {
        facets: FeedFacetsDto;
      };

      // The draft is in neither the total nor any bucket — offering a filter
      // that returns nothing is the failure this endpoint exists to prevent.
      expect(facets.total).toBe(1);
      expect(facets.departments).toEqual([{ value: 'Computer Science', count: 1 }]);
      expect(facets.projectTypes).toEqual([{ value: 'mini', count: 1 }]);
      expect(facets.semesters).toEqual([{ value: 4, count: 1 }]);
      expect(published.domain).toBeNull();
      // A post with no domain groups as null, which is not a filter value.
      expect(facets.domains).toEqual([]);
    });

    it('unnests tech tags and orders them by how often they are used', async () => {
      const student = await ctx.seedUser('student');
      for (const [title, techStack] of [
        ['One', ['React', 'Go']],
        ['Two', ['React']],
      ] as const) {
        const res = await post(student.token, '/api/posts', {
          title: `Tech Project ${title}`,
          description: BODY,
          projectType: 'mini',
          department: 'Computer Science',
          semesterBuilt: 4,
          techStack: [...techStack],
        });
        const created = (res.json() as { post: PostDetailDto }).post;
        await post(student.token, `/api/posts/${created.id}/publish`);
      }

      const { facets } = (await get(student.token, '/api/feed/facets')).json() as {
        facets: FeedFacetsDto;
      };
      expect(facets.tech).toEqual([
        { value: 'React', count: 2 },
        { value: 'Go', count: 1 },
      ]);
    });
  });
});
