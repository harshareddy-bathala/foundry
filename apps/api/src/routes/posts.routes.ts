import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createPostSchema,
  forkPostSchema,
  teamInviteSchema,
  teamRespondSchema,
  updatePostSchema,
} from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { AuthGuards } from '../plugins/auth.js';
import type { PostsService, PostAction } from '../services/posts.service.js';

const postIdParamsSchema = z.object({ id: z.string().uuid() }).strict();
// The detail route accepts either — FR-POST-06 shares slugs, the editor holds ids.
const slugOrIdParamsSchema = z.object({ slugOrId: z.string().trim().min(1).max(200) }).strict();
const teamMemberParamsSchema = z
  .object({ id: z.string().uuid(), userId: z.string().uuid() })
  .strict();
const inviteParamsSchema = z.object({ id: z.string().uuid() }).strict();

/**
 * Posts are student-authored (SRS §3.2: faculty and alumni never create posts),
 * so writes are studentOnly and reads are open to any authenticated account.
 * RBAC lives here and nowhere else (Hard Rule 6); authorship is a per-row fact
 * the service checks.
 */
export function postsRoutes(
  app: FastifyInstance,
  deps: { service: PostsService; guards: AuthGuards },
): void {
  const { service, guards } = deps;
  const studentOnly = { preHandler: [guards.requireRole(['student'])] };
  const anyUser = { preHandler: [guards.requireAuth] };

  function sub(request: { auth: { sub: string } | null }): string {
    if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, 'Missing access token.');
    return request.auth.sub;
  }

  app.post('/posts', studentOnly, async (request, reply) => {
    const post = await service.createPost(sub(request), createPostSchema.parse(request.body));
    return reply.status(201).send({ post });
  });

  app.get('/posts/:slugOrId', anyUser, async (request, reply) => {
    const { slugOrId } = slugOrIdParamsSchema.parse(request.params);
    return reply.send({ post: await service.getPost(slugOrId, sub(request)) });
  });

  app.patch('/posts/:id', studentOnly, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    const post = await service.updatePost(id, sub(request), updatePostSchema.parse(request.body));
    return reply.send({ post });
  });

  app.delete('/posts/:id', studentOnly, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    await service.deletePost(id, sub(request));
    return reply.status(204).send();
  });

  // FR-POST-04's four student-side edges. One handler: the transition table in
  // the service decides what is legal, so adding an edge never touches routing.
  for (const action of ['publish', 'unpublish', 'submit', 'withdraw'] satisfies PostAction[]) {
    app.post(`/posts/:id/${action}`, studentOnly, async (request, reply) => {
      const { id } = postIdParamsSchema.parse(request.params);
      return reply.send({ post: await service.transition(id, sub(request), action) });
    });
  }

  // FR-LINEAGE-01. Students only — forking authors a post, and faculty and
  // alumni never author posts (SRS §3.2).
  app.post('/posts/:id/fork', studentOnly, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    const post = await service.forkPost(id, sub(request), forkPostSchema.parse(request.body));
    return reply.status(201).send({ post });
  });

  // FR-LINEAGE-04. Readable by anyone who can read the post itself, which is
  // the check the service makes before it walks anything.
  app.get('/posts/:slugOrId/lineage', anyUser, async (request, reply) => {
    const { slugOrId } = slugOrIdParamsSchema.parse(request.params);
    return reply.send({ lineage: await service.getLineage(slugOrId, sub(request)) });
  });

  // FR-POST-08: informational, author-only, and only meaningful on a draft.
  app.get('/posts/:id/readiness', studentOnly, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    return reply.send({ readiness: await service.getReadiness(id, sub(request)) });
  });

  app.post('/posts/:id/team', studentOnly, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    const result = await service.inviteTeammate(id, sub(request), teamInviteSchema.parse(request.body));
    return reply.status(201).send(result);
  });

  app.delete('/posts/:id/team/:userId', studentOnly, async (request, reply) => {
    const { id, userId } = teamMemberParamsSchema.parse(request.params);
    await service.removeTeamMember(id, sub(request), userId);
    return reply.status(204).send();
  });

  // Invitations are addressed to a person, so they are listed and answered
  // outside any post's scope — the same shape room invites already use.
  app.get('/team-invites', studentOnly, async (request, reply) => {
    return reply.send(await service.listTeamInvites(sub(request)));
  });

  app.post('/team-invites/:id/respond', studentOnly, async (request, reply) => {
    const { id } = inviteParamsSchema.parse(request.params);
    const { action } = teamRespondSchema.parse(request.body);
    return reply.send(await service.respondToTeamInvite(id, sub(request), action));
  });
}
