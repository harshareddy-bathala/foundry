// Table-driven RBAC matrix (TESTING.md §3.2). Grows a row per protected route
// as domains land — the table IS the spec.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Role } from '@retry/types';
import { buildTestApp, hasTestDb, type TestContext } from '../helpers.js';

type RbacCase = {
  route: string;
  method: 'GET' | 'POST';
  payload?: Record<string, unknown>;
  allowed: Role[];
};

const ONBOARDING_PAYLOAD = {
  name: 'T User',
  department: 'CSE',
  batchYear: '2023-2026',
  semester: 4,
};

// A valid body, so a role that IS allowed through fails validation or 404s
// (both < 403) rather than passing for the wrong reason.
const VALID_POST_PAYLOAD = {
  title: 'RBAC Probe Project',
  description:
    'A placeholder project body long enough to clear the hundred-character floor that ' +
    'FR-POST-01 puts on every description, so that only the role gate can reject this.',
  projectType: 'weekend',
  department: 'CSE',
  semesterBuilt: 3,
};

const MATRIX: RbacCase[] = [
  { route: '/api/auth/me', method: 'GET', allowed: ['student', 'faculty', 'alumni', 'admin'] },
  {
    route: '/api/auth/onboarding',
    method: 'POST',
    payload: ONBOARDING_PAYLOAD,
    allowed: ['student'],
  },
  // Posts are student-authored (SRS §3.2). Alumni read the archive and comment;
  // they never create posts. Faculty grade work, they do not submit it.
  { route: '/api/posts', method: 'POST', payload: VALID_POST_PAYLOAD, allowed: ['student'] },
  { route: '/api/team-invites', method: 'GET', allowed: ['student'] },
  // Reading is open to every authenticated account: alumni browse the archive
  // (SRS §3.3) and faculty browse it before grading.
  { route: '/api/feed', method: 'GET', allowed: ['student', 'faculty', 'alumni', 'admin'] },
  {
    route: '/api/users/search?q=someone',
    method: 'GET',
    allowed: ['student', 'faculty', 'alumni', 'admin'],
  },
];

const ALL_ROLES: Role[] = ['student', 'faculty', 'alumni', 'admin'];

describe.skipIf(!hasTestDb)('RBAC matrix', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx ??= await buildTestApp();
    await ctx.resetDb();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  describe.each(MATRIX)('$method $route', ({ route, method, payload, allowed }) => {
    it.each(ALL_ROLES)('%s', async (role) => {
      const { token } = await ctx.seedUser(role);
      const res = await ctx.app.inject({
        method,
        url: route,
        headers: { authorization: `Bearer ${token}` },
        ...(payload ? { payload } : {}),
      });
      if (allowed.includes(role)) {
        expect(res.statusCode).toBeLessThan(403);
      } else {
        expect(res.statusCode).toBe(403);
        expect(res.json().error.code).toBe('FORBIDDEN');
      }
    });

    it('rejects missing token with UNAUTHENTICATED', async () => {
      const res = await ctx.app.inject({ method, url: route, ...(payload ? { payload } : {}) });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHENTICATED');
    });
  });
});
