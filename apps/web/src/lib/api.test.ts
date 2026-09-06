import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, setAccessToken, tryRefresh } from './api.js';

// Refresh tokens rotate on every use and the server treats reuse of a rotated
// one as theft — it revokes the whole family (SECURITY.md §1). Concurrent
// refreshes are therefore not merely wasteful, they log the student out. The
// app fires four queries at once on the feed (feed + the bell's three lists),
// so this is the ordinary case, not a rare one.
describe('api client — refresh is single-flight', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setAccessToken('expired-token');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setAccessToken(null);
    vi.restoreAllMocks();
  });

  function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(typeof input === 'string' ? input : String(input), init),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  }

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  it('sends one refresh when several requests expire together', async () => {
    let refreshes = 0;
    let rotated = false;
    mockFetch(async (url, init) => {
      if (url === '/api/auth/refresh') {
        refreshes += 1;
        // Rotation: the cookie this request presented is now spent. A second
        // concurrent refresh is what the server calls reuse.
        if (rotated) return json({ error: { code: 'TOKEN_INVALID' } }, 401);
        // Slow enough that the other three callers are still waiting.
        await new Promise((resolve) => setTimeout(resolve, 10));
        rotated = true;
        return json({ accessToken: 'fresh', user: { id: 'u1' } });
      }
      const auth = new Headers(init?.headers).get('authorization');
      return auth === 'Bearer fresh' ? json({ ok: true }) : json({}, 401);
    });

    const results = await Promise.all([
      api.get('/feed'),
      api.get('/invites'),
      api.get('/notifications'),
      api.get('/team-invites'),
    ]);

    expect(refreshes).toBe(1);
    expect(results).toHaveLength(4);
  });

  it('lets a later expiry refresh again once the first flight has settled', async () => {
    let refreshes = 0;
    mockFetch(async (url) => {
      if (url === '/api/auth/refresh') {
        refreshes += 1;
        return json({ accessToken: `fresh-${refreshes}`, user: { id: 'u1' } });
      }
      return json({}, 401);
    });

    await tryRefresh();
    await tryRefresh();

    expect(refreshes).toBe(2);
  });

  it('clears the access token when the refresh cookie is gone', async () => {
    mockFetch(async () => json({ error: { code: 'TOKEN_INVALID' } }, 401));
    await expect(tryRefresh()).resolves.toBeNull();
  });
});
