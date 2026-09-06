import type { FastifyInstance } from 'fastify';
import { feedQuerySchema } from '@retry/types';
import type { AuthGuards } from '../plugins/auth.js';
import type { FeedService } from '../services/feed.service.js';

// The feed is readable by every authenticated role — alumni read the archive
// (SRS §3.3) and faculty browse it, they just cannot post to it.
export function feedRoutes(
  app: FastifyInstance,
  deps: { service: FeedService; guards: AuthGuards },
): void {
  app.get('/feed', { preHandler: [deps.guards.requireAuth] }, async (request, reply) => {
    return reply.send(await deps.service.getFeed(feedQuerySchema.parse(request.query)));
  });
}
