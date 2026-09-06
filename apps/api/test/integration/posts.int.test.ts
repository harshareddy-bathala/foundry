import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PostDetailDto } from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

// Posts (Phase 1): creation, the FR-POST-04 state machine, the FR-POST-05
// demo-URL freeze, edit/delete locking, and draft visibility.

const VALID_POST = {
  title: 'Smart Attendance System',
  description:
    'A face-recognition attendance system for lab sessions, built on a Raspberry Pi with a ' +
    'local Postgres store so it keeps working when the campus network drops out mid-class.',
  projectType: 'mini' as const,
  department: 'Computer Science',
  semesterBuilt: 5,
};

describe.skipIf(!hasTestDb)('posts API', () => {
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

  const patch = async (token: string, url: string, payload: Record<string, unknown>) =>
    ctx.app.inject({ method: 'PATCH', url, headers: { authorization: `Bearer ${token}` }, payload });

  const del = async (token: string, url: string) =>
    ctx.app.inject({ method: 'DELETE', url, headers: { authorization: `Bearer ${token}` } });

  const create = async (token: string, overrides: Record<string, unknown> = {}) => {
    const res = await post(token, '/api/posts', { ...VALID_POST, ...overrides });
    expect(res.statusCode).toBe(201);
    return (res.json() as { post: PostDetailDto }).post;
  };

  it('creates a draft with a citation-shaped slug (FR-POST-06)', async () => {
    const student = await ctx.seedUser('student');
    const created = await create(student.token);

    expect(created.status).toBe('draft');
    expect(created.publishedAt).toBeNull();
    expect(created.slug).toMatch(/^smart-attendance-system-test-\d{4}$/);
    expect(created.canEdit).toBe(true);
  });

  it('gives a second post with the same title a distinct slug', async () => {
    const student = await ctx.seedUser('student');
    const first = await create(student.token);
    const second = await create(student.token);
    expect(second.slug).not.toBe(first.slug);
    expect(second.slug).toBe(`${first.slug}-2`);
  });

  it('rejects a description under the FR-POST-01 minimum', async () => {
    const student = await ctx.seedUser('student');
    const res = await post(student.token, '/api/posts', { ...VALID_POST, description: 'too short' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('is fetchable by slug as well as by id (FR-POST-06)', async () => {
    const student = await ctx.seedUser('student');
    const created = await create(student.token);
    await post(student.token, `/api/posts/${created.id}/publish`);

    const bySlug = await get(student.token, `/api/posts/${created.slug}`);
    expect(bySlug.statusCode).toBe(200);
    expect((bySlug.json() as { post: PostDetailDto }).post.id).toBe(created.id);
  });

  it('hides a draft from everyone but its author', async () => {
    const author = await ctx.seedUser('student');
    const stranger = await ctx.seedUser('student');
    const draft = await create(author.token);

    // 404 rather than 403: a stranger should not learn the slug is taken.
    const res = await get(stranger.token, `/api/posts/${draft.slug}`);
    expect(res.statusCode).toBe(404);
  });

  describe('the state machine (FR-POST-04)', () => {
    it('walks draft to published to submitted and back to draft', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token, { demoUrl: 'https://demo.example.com/v1' });

      const published = await post(student.token, `/api/posts/${created.id}/publish`);
      expect(published.json().post.status).toBe('published');
      expect(published.json().post.publishedAt).not.toBeNull();

      const submitted = await post(student.token, `/api/posts/${created.id}/submit`);
      expect(submitted.json().post.status).toBe('submitted');

      const withdrawn = await post(student.token, `/api/posts/${created.id}/withdraw`);
      expect(withdrawn.json().post.status).toBe('draft');
    });

    it('rejects every illegal edge with 409', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);

      // From draft, only publish is legal.
      for (const action of ['unpublish', 'submit', 'withdraw']) {
        const res = await post(student.token, `/api/posts/${created.id}/${action}`);
        expect(res.statusCode, `draft -> ${action}`).toBe(409);
        expect(res.json().error.code).toBe('INVALID_STATUS_TRANSITION');
      }

      // From published, publishing again is not a no-op, it is a mistake.
      await post(student.token, `/api/posts/${created.id}/publish`);
      const again = await post(student.token, `/api/posts/${created.id}/publish`);
      expect(again.statusCode).toBe(409);
    });

    it('keeps the original publish date when a post is unpublished and republished', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);
      const first = await post(student.token, `/api/posts/${created.id}/publish`);
      const firstDate = first.json().post.publishedAt;

      await post(student.token, `/api/posts/${created.id}/unpublish`);
      const second = await post(student.token, `/api/posts/${created.id}/publish`);

      // Otherwise unpublishing would be a way to jump the Latest feed's queue.
      expect(second.json().post.publishedAt).toBe(firstDate);
    });

    it('lets only the author drive transitions', async () => {
      const author = await ctx.seedUser('student');
      const stranger = await ctx.seedUser('student');
      const created = await create(author.token);

      const res = await post(stranger.token, `/api/posts/${created.id}/publish`);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('NOT_POST_AUTHOR');
    });
  });

  describe('the demo-URL freeze (FR-POST-05)', () => {
    it('copies demo_url on the first submit and never rewrites it', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token, { demoUrl: 'https://v1.example.com' });
      await post(student.token, `/api/posts/${created.id}/publish`);

      const submitted = await post(student.token, `/api/posts/${created.id}/submit`);
      expect(submitted.json().post.frozenDemoUrl).toBe('https://v1.example.com');

      // Withdraw, move the deployment, submit again: the frozen copy is
      // evidence of what was submitted, so a second submit must not touch it.
      await post(student.token, `/api/posts/${created.id}/withdraw`);
      await patch(student.token, `/api/posts/${created.id}`, { demoUrl: 'https://v2.example.com' });
      await post(student.token, `/api/posts/${created.id}/publish`);
      const resubmitted = await post(student.token, `/api/posts/${created.id}/submit`);

      expect(resubmitted.json().post.demoUrl).toBe('https://v2.example.com');
      expect(resubmitted.json().post.frozenDemoUrl).toBe('https://v1.example.com');
    });

    it('preserves the frozen URL through a withdraw', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token, { demoUrl: 'https://v1.example.com' });
      await post(student.token, `/api/posts/${created.id}/publish`);
      await post(student.token, `/api/posts/${created.id}/submit`);

      const withdrawn = await post(student.token, `/api/posts/${created.id}/withdraw`);
      expect(withdrawn.json().post.frozenDemoUrl).toBe('https://v1.example.com');
    });

    it('allows submitting a project that has no demo URL at all', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);
      await post(student.token, `/api/posts/${created.id}/publish`);

      const submitted = await post(student.token, `/api/posts/${created.id}/submit`);
      expect(submitted.statusCode).toBe(200);
      expect(submitted.json().post.frozenDemoUrl).toBeNull();
    });

    it('shows the frozen URL to the author and to nobody else', async () => {
      const author = await ctx.seedUser('student');
      const reader = await ctx.seedUser('student');
      const created = await create(author.token, { demoUrl: 'https://v1.example.com' });
      await post(author.token, `/api/posts/${created.id}/publish`);
      await post(author.token, `/api/posts/${created.id}/submit`);

      const seen = await get(reader.token, `/api/posts/${created.slug}`);
      expect(seen.json().post.frozenDemoUrl).toBeNull();
    });
  });

  describe('the submitted lock', () => {
    const submitOne = async (token: string) => {
      const created = await create(token);
      await post(token, `/api/posts/${created.id}/publish`);
      await post(token, `/api/posts/${created.id}/submit`);
      return created;
    };

    it('409s an edit while submitted (FR-POST-05)', async () => {
      const student = await ctx.seedUser('student');
      const created = await submitOne(student.token);

      const res = await patch(student.token, `/api/posts/${created.id}`, { title: 'Renamed' });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('POST_NOT_EDITABLE');
    });

    it('409s a delete while submitted (FR-POST-07)', async () => {
      const student = await ctx.seedUser('student');
      const created = await submitOne(student.token);

      const res = await del(student.token, `/api/posts/${created.id}`);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('POST_NOT_DELETABLE');
    });

    it('re-opens editing after a withdraw', async () => {
      const student = await ctx.seedUser('student');
      const created = await submitOne(student.token);
      await post(student.token, `/api/posts/${created.id}/withdraw`);

      const res = await patch(student.token, `/api/posts/${created.id}`, { title: 'Renamed Well' });
      expect(res.statusCode).toBe(200);
      expect(res.json().post.title).toBe('Renamed Well');
    });

    it('deletes a draft', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);
      expect((await del(student.token, `/api/posts/${created.id}`)).statusCode).toBe(204);
      expect((await get(student.token, `/api/posts/${created.slug}`)).statusCode).toBe(404);
    });
  });

  describe('edits', () => {
    it('never moves the slug when the title changes (FR-POST-06)', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);

      const res = await patch(student.token, `/api/posts/${created.id}`, {
        title: 'Completely Different Name',
      });
      // A shareable link that dies when a typo is fixed is not shareable.
      expect(res.json().post.slug).toBe(created.slug);
      expect(res.json().post.title).toBe('Completely Different Name');
    });

    it('treats an empty body as a no-op rather than an error', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);
      expect((await patch(student.token, `/api/posts/${created.id}`, {})).statusCode).toBe(200);
    });

    it('clears an optional field when sent null', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token, { githubUrl: 'https://github.com/a/b' });
      const res = await patch(student.token, `/api/posts/${created.id}`, { githubUrl: null });
      expect(res.json().post.githubUrl).toBeNull();
    });

    it('refuses an unknown field instead of silently dropping it', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token);
      // strict() is what stops a client from thinking it set `status` directly.
      const res = await patch(student.token, `/api/posts/${created.id}`, { status: 'published' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('the readiness checklist (FR-POST-08)', () => {
    it('reports each rule and stays informational', async () => {
      const student = await ctx.seedUser('student');
      const created = await create(student.token, {
        techStack: ['Python', 'OpenCV'],
        githubUrl: 'https://github.com/a/b',
      });

      const res = await get(student.token, `/api/posts/${created.id}/readiness`);
      expect(res.json().readiness).toEqual({
        hasTitle: true,
        hasDescription: true,
        hasTechStack: true,
        hasGithubUrl: true,
        hasDemoUrl: false,
        hasTeamMember: false,
      });

      // Nothing on that list blocks publishing.
      expect((await post(student.token, `/api/posts/${created.id}/publish`)).statusCode).toBe(200);
    });

    it('is attached to the detail payload only for the author, and only on a draft', async () => {
      const author = await ctx.seedUser('student');
      const reader = await ctx.seedUser('student');
      const created = await create(author.token);

      expect(
        (await get(author.token, `/api/posts/${created.id}`)).json().post.readiness,
      ).not.toBeNull();

      await post(author.token, `/api/posts/${created.id}/publish`);
      expect((await get(author.token, `/api/posts/${created.id}`)).json().post.readiness).toBeNull();
      expect(
        (await get(reader.token, `/api/posts/${created.slug}`)).json().post.readiness,
      ).toBeNull();
    });
  });
});
