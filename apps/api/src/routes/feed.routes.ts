import type { FastifyInstance } from 'fastify';
import { feedQuerySchema } from '@retry/types';
import { AppError } from '../lib/errors.js';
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
    // Three of the five modes rank against the caller's own department and
    // semester, so the feed is per-viewer even when the filters are not.
    if (!request.auth) throw new AppError('UNAUTHENTICATED', 401, 'Missing access token.');
    const query = feedQuerySchema.parse(request.query);
    return reply.send(await deps.service.getFeed(query, request.auth.sub));
  });
}
