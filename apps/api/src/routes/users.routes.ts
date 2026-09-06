import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { updateProfileSchema, userSearchQuerySchema } from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { AuthGuards } from '../plugins/auth.js';
import type { UsersService } from '../services/users.service.js';

const userIdParamsSchema = z.object({ id: z.string().uuid() }).strict();

export function usersRoutes(
  app: FastifyInstance,
  deps: { service: UsersService; guards: AuthGuards },
): void {
  const { service, guards } = deps;
  const anyUser = { preHandler: [guards.requireAuth] };

  function sub(request: { auth: { sub: string } | null }): string {
    if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, 'Missing access token.');
    return request.auth.sub;
  }

  // Registered before /users/:id so the literal path is not swallowed by the
  // parameterised one.
  app.get('/users/search', anyUser, async (request, reply) => {
    const { q } = userSearchQuerySchema.parse(request.query);
    return reply.send(await service.searchUsers(q, sub(request)));
  });

  app.get('/users/:id', anyUser, async (request, reply) => {
    const { id } = userIdParamsSchema.parse(request.params);
    return reply.send(await service.getProfile(id, sub(request)));
  });

  // Admins are excluded: an admin account is an operational identity with no
  // profile to keep (CLAUDE.md role table — "account management only").
  app.patch(
    '/users/me',
    { preHandler: [guards.requireRole(['student', 'faculty', 'alumni'])] },
    async (request, reply) => {
      await service.updateProfile(sub(request), updateProfileSchema.parse(request.body));
      return reply.status(204).send();
    },
  );
}
