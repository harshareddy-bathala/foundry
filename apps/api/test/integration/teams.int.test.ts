import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PostDetailDto, ProfileResponse, TeamInvitesResponse } from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

// Team invitations (FR-TEAM-01…03). The rule that matters most here is the
// privacy one: only ACCEPTED members are ever public.

const VALID_POST = {
  title: 'Campus Lost and Found',
  description:
    'A lost-and-found board for the campus, with photo uploads and a claim flow so the ' +
    'security desk stops being the single point of failure for every misplaced calculator.',
  projectType: 'weekend' as const,
  department: 'Computer Science',
  semesterBuilt: 3,
};

describe.skipIf(!hasTestDb)('team invitations', () => {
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

  const createPost = async (token: string) => {
    const res = await post(token, '/api/posts', VALID_POST);
    expect(res.statusCode).toBe(201);
    return (res.json() as { post: PostDetailDto }).post;
  };

  /** Author + invitee + a published post with a pending invitation on it. */
  const setup = async () => {
    const author = await ctx.seedUser('student');
    const mate = await ctx.seedUser('student');
    const created = await createPost(author.token);
    const invited = await post(author.token, `/api/posts/${created.id}/team`, { email: mate.email });
    expect(invited.statusCode).toBe(201);
    const { inviteId } = invited.json() as { inviteId: string };
    return { author, mate, created, inviteId };
  };

  it('notifies the invitee, and the invitation is theirs to find (FR-TEAM-01)', async () => {
    const { mate, created } = await setup();

    const invites = (await get(mate.token, '/api/team-invites')).json() as TeamInvitesResponse;
    expect(invites.invites).toHaveLength(1);
    expect(invites.invites[0]?.postTitle).toBe(created.title);

    // The mention IS the notification — written in the same transaction as the row.
    const bell = (await get(mate.token, '/api/notifications')).json();
    expect(bell.notifications[0].kind).toBe('team_invite');
    expect(bell.notifications[0].payload.postSlug).toBe(created.slug);
  });

  it('keeps a pending invitation off the public record (FR-TEAM-02)', async () => {
    const { author, mate, created } = await setup();
    const reader = await ctx.seedUser('student');
    await post(author.token, `/api/posts/${created.id}/publish`);

    const seenByStranger = (await get(reader.token, `/api/posts/${created.slug}`)).json()
      .post as PostDetailDto;
    expect(seenByStranger.team).toEqual([]);
    expect(seenByStranger.pendingTeam).toEqual([]);

    // The author, and only the author, can see who has not answered yet.
    const seenByAuthor = (await get(author.token, `/api/posts/${created.slug}`)).json()
      .post as PostDetailDto;
    expect(seenByAuthor.pendingTeam.map((m) => m.userId)).toEqual([mate.id]);
  });

  it('publishes the member on accept and tells the author', async () => {
    const { author, mate, created, inviteId } = await setup();

    const res = await post(mate.token, `/api/team-invites/${inviteId}/respond`, {
      action: 'accept',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().postSlug).toBe(created.slug);

    const detail = (await get(author.token, `/api/posts/${created.id}`)).json()
      .post as PostDetailDto;
    expect(detail.team.map((m) => m.userId)).toEqual([mate.id]);
    expect(detail.pendingTeam).toEqual([]);

    const bell = (await get(author.token, '/api/notifications')).json();
    expect(bell.notifications[0].kind).toBe('team_invite_accepted');
  });

  it('tells nobody about a decline', async () => {
    const { author, created, inviteId, mate } = await setup();

    const res = await post(mate.token, `/api/team-invites/${inviteId}/respond`, {
      action: 'decline',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().postSlug).toBeNull();

    // Saying no costs a student nothing socially — the same rule room invites follow.
    const bell = (await get(author.token, '/api/notifications')).json();
    expect(bell.notifications).toHaveLength(0);

    const detail = (await get(author.token, `/api/posts/${created.id}`)).json()
      .post as PostDetailDto;
    expect(detail.team).toEqual([]);
    expect(detail.pendingTeam).toEqual([]);
  });

  it('refuses to re-ask someone who declined', async () => {
    const { author, created, inviteId, mate } = await setup();
    await post(mate.token, `/api/team-invites/${inviteId}/respond`, { action: 'decline' });

    const again = await post(author.token, `/api/posts/${created.id}/team`, { email: mate.email });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('ALREADY_ON_TEAM');
  });

  it('refuses a second answer to the same invitation', async () => {
    const { inviteId, mate } = await setup();
    await post(mate.token, `/api/team-invites/${inviteId}/respond`, { action: 'accept' });

    const again = await post(mate.token, `/api/team-invites/${inviteId}/respond`, {
      action: 'decline',
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('TEAM_INVITE_NOT_PENDING');
  });

  it('refuses a duplicate pending invitation', async () => {
    const { author, created, mate } = await setup();
    const again = await post(author.token, `/api/posts/${created.id}/team`, { email: mate.email });
    expect(again.statusCode).toBe(409);
  });

  it('lets only the author invite', async () => {
    const { created, mate } = await setup();
    const outsider = await ctx.seedUser('student');
    const res = await post(outsider.token, `/api/posts/${created.id}/team`, { email: mate.email });
    expect(res.statusCode).toBe(403);
  });

  it('refuses faculty on a team', async () => {
    const author = await ctx.seedUser('student');
    const teacher = await ctx.seedUser('faculty');
    const created = await createPost(author.token);

    // Faculty on a team would be grading their own project.
    const res = await post(author.token, `/api/posts/${created.id}/team`, { email: teacher.email });
    expect(res.statusCode).toBe(403);
  });

  it('surfaces the post under Team Projects on the member profile (FR-TEAM-03)', async () => {
    const { author, mate, created, inviteId } = await setup();
    await post(mate.token, `/api/team-invites/${inviteId}/respond`, { action: 'accept' });
    await post(author.token, `/api/posts/${created.id}/publish`);

    const profile = (await get(mate.token, `/api/users/${mate.id}`)).json() as ProfileResponse;
    // Distinct from their own posts — they did not author this one.
    expect(profile.posts).toEqual([]);
    expect(profile.teamProjects.map((p) => p.id)).toEqual([created.id]);

    const authorProfile = (await get(mate.token, `/api/users/${author.id}`)).json() as ProfileResponse;
    expect(authorProfile.posts.map((p) => p.id)).toEqual([created.id]);
    expect(authorProfile.teamProjects).toEqual([]);
  });

  it('notifies accepted teammates when the project is published', async () => {
    const { author, mate, created, inviteId } = await setup();
    await post(mate.token, `/api/team-invites/${inviteId}/respond`, { action: 'accept' });
    await post(author.token, `/api/posts/${created.id}/publish`);

    const bell = (await get(mate.token, '/api/notifications')).json();
    expect(bell.notifications[0].kind).toBe('post_published');
    // The author does not notify themselves.
    const authorBell = (await get(author.token, '/api/notifications')).json();
    expect(authorBell.notifications.map((n: { kind: string }) => n.kind)).not.toContain(
      'post_published',
    );
  });
});
