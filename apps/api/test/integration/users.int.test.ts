import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { users } from '@retry/db';
import type { PostDetailDto, ProfileResponse, UserSearchResponse } from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

// Profiles (FR-PROFILE-01) and the people-search behind the teammate picker
// (FR-TEAM-01). The recurring question in both is "who is allowed to see this".

const BODY =
  'A project description long enough to clear the hundred-character floor that FR-POST-01 ' +
  'puts on every post body, written once and reused across this whole suite.';

describe.skipIf(!hasTestDb)('users and profiles', () => {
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

  const seedPost = async (token: string, title: string, publish = true) => {
    const res = await post(token, '/api/posts', {
      title,
      description: BODY,
      projectType: 'mini',
      department: 'Computer Science',
      semesterBuilt: 4,
    });
    const created = (res.json() as { post: PostDetailDto }).post;
    if (publish) await post(token, `/api/posts/${created.id}/publish`);
    return created;
  };

  it('shows published work to anyone', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    const published = await seedPost(author.token, 'Public Project');

    const profile = (await get(reader.token, `/api/users/${author.id}`)).json() as ProfileResponse;
    expect(profile.profile.id).toBe(author.id);
    expect(profile.posts.map((p) => p.id)).toEqual([published.id]);
  });

  it('keeps drafts to the profile owner (FR-PROFILE-01)', async () => {
    const author = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    await seedPost(author.token, 'Public Project');
    const draft = await seedPost(author.token, 'Private Draft Project', false);

    const asStranger = (await get(reader.token, `/api/users/${author.id}`)).json() as ProfileResponse;
    expect(asStranger.drafts).toEqual([]);
    expect(asStranger.posts.map((p) => p.id)).not.toContain(draft.id);

    const asSelf = (await get(author.token, `/api/users/${author.id}`)).json() as ProfileResponse;
    expect(asSelf.drafts.map((p) => p.id)).toEqual([draft.id]);
    // …and a draft is never double-counted into the published grid.
    expect(asSelf.posts.map((p) => p.id)).not.toContain(draft.id);
  });

  it('404s a suspended account rather than rendering a shell', async () => {
    const suspended = await ctx.seedUser('student');
    const reader = await ctx.seedUser('student');
    // Written directly: the admin suspend route is still an open Phase 0
    // checklist item, and the profile rule should not wait on it.
    await ctx.db.update(users).set({ isSuspended: true }).where(eq(users.id, suspended.id));

    const res = await get(reader.token, `/api/users/${suspended.id}`);
    expect(res.statusCode).toBe(404);
  });

  it('edits bio and avatar, and nothing else', async () => {
    const student = await ctx.seedUser('student');
    const ok = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/users/me',
      headers: { authorization: `Bearer ${student.token}` },
      payload: { bio: 'Builds things that beep.' },
    });
    expect(ok.statusCode).toBe(204);

    const profile = (await get(student.token, `/api/users/${student.id}`)).json() as ProfileResponse;
    expect(profile.profile.bio).toBe('Builds things that beep.');

    // Name, department, batch and semester are onboarding facts: changing them
    // would rewrite the attribution on past work.
    const rejected = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/users/me',
      headers: { authorization: `Bearer ${student.token}` },
      payload: { name: 'Someone Else' },
    });
    expect(rejected.statusCode).toBe(400);
  });

  it('searches students by name and email, never returning the searcher', async () => {
    const searcher = await ctx.seedUser('student');
    const other = await ctx.seedUser('student');

    const byEmail = (await get(searcher.token, `/api/users/search?q=${other.email}`))
      .json() as UserSearchResponse;
    expect(byEmail.users.map((u) => u.id)).toEqual([other.id]);

    const all = (await get(searcher.token, '/api/users/search?q=Test')).json() as UserSearchResponse;
    expect(all.users.map((u) => u.id)).not.toContain(searcher.id);
  });

  it('omits faculty from search, since only students can join a team', async () => {
    const searcher = await ctx.seedUser('student');
    const teacher = await ctx.seedUser('faculty');

    const res = (await get(searcher.token, `/api/users/search?q=${teacher.email}`))
      .json() as UserSearchResponse;
    expect(res.users).toEqual([]);
  });

  it('treats SQL wildcards in the query as literal characters', async () => {
    const searcher = await ctx.seedUser('student');
    await ctx.seedUser('student');
    // '%%' unescaped would match every student in the college.
    const res = (await get(searcher.token, '/api/users/search?q=%25%25')).json() as UserSearchResponse;
    expect(res.users).toEqual([]);
  });
});
