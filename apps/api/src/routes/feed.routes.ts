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
  const anyUser = { preHandler: [deps.guards.requireAuth] };

  // Registered before /feed so the literal path is not swallowed — Fastify's
  // router would not confuse them, but the ordering keeps the two together.
  app.get('/feed/facets', anyUser, async (_request, reply) => {
    return reply.send({ facets: await deps.service.getFacets() });
  });

  app.get('/feed', anyUser, async (request, reply) => {
    return reply.send(await deps.service.getFeed(feedQuerySchema.parse(request.query)));
  });
}
