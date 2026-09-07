import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createCommentSchema } from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { AuthGuards } from '../plugins/auth.js';
import type { CommentActor, SocialService } from '../services/social.service.js';

const postIdParamsSchema = z.object({ id: z.string().uuid() }).strict();
const slugOrIdParamsSchema = z.object({ slugOrId: z.string().trim().min(1).max(200) }).strict();
const commentIdParamsSchema = z.object({ id: z.string().uuid() }).strict();

/**
 * Social routes (FR-SOCIAL-01…06).
 *
 * Upvoting, saving and commenting are open to students, faculty and alumni —
 * alumni reading and commenting on the archive is the point of the role
 * (SRS §3.3). Admin is excluded: an admin account is an operational identity
 * that does account management and nothing else.
 */
export function socialRoutes(
  app: FastifyInstance,
  deps: { service: SocialService; guards: AuthGuards },
): void {
  const { service, guards } = deps;
  const participants = { preHandler: [guards.requireRole(['student', 'faculty', 'alumni'])] };
  const anyUser = { preHandler: [guards.requireAuth] };

  function sub(request: { auth: { sub: string } | null }): string {
    if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, 'Missing access token.');
    return request.auth.sub;
  }

  /**
   * Hard Rule 6 in practice: the role is read here, in the routing layer, and
   * handed to the service as a capability. FR-SOCIAL-04 lets faculty delete any
   * comment, but the service decides on row facts alone and never learns what
   * anyone's role is.
   */
  function actor(request: FastifyRequest): CommentActor {
    if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, 'Missing access token.');
    return { id: request.auth.sub, canModerate: request.auth.role === 'faculty' };
  }

  // Set, not toggle (FR-SOCIAL-01). A retried POST is a no-op rather than an
  // un-upvote — see the service for why that matters on a flaky connection.
  app.post('/posts/:id/upvote', participants, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    return reply.send(await service.setUpvote(id, sub(request), true));
  });

  app.delete('/posts/:id/upvote', participants, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    return reply.send(await service.setUpvote(id, sub(request), false));
  });

  app.post('/posts/:id/save', participants, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    return reply.send(await service.setSave(id, sub(request), true));
  });

  app.delete('/posts/:id/save', participants, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    return reply.send(await service.setSave(id, sub(request), false));
  });

  // FR-SOCIAL-05's Saved tab. Nobody else can read it — a save is private, so
  // there is no `/users/:id/saved`, only "mine".
  app.get('/users/me/saved', anyUser, async (request, reply) => {
    return reply.send({ posts: await service.listSaved(sub(request)) });
  });

  // Slug or id: the detail page holds a slug, the editor holds an id.
  app.get('/posts/:slugOrId/comments', anyUser, async (request, reply) => {
    const { slugOrId } = slugOrIdParamsSchema.parse(request.params);
    return reply.send(await service.listComments(slugOrId, actor(request)));
  });

  app.post('/posts/:id/comments', participants, async (request, reply) => {
    const { id } = postIdParamsSchema.parse(request.params);
    const comment = await service.createComment(
      id,
      actor(request),
      createCommentSchema.parse(request.body),
    );
    return reply.status(201).send({ comment });
  });

  app.delete('/comments/:id', participants, async (request, reply) => {
    const { id } = commentIdParamsSchema.parse(request.params);
    return reply.send(await service.deleteComment(id, actor(request)));
  });
}
