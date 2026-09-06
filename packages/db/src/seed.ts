/* eslint-disable no-console -- seed is a CLI script, not production code */
// Bootstrap seed: creates the admin account from env (FR-AUTH-05 — privileged
// accounts are never self-registered).
//
// `pnpm db:seed` alone does only that — it is safe to run against any database,
// including a production one. `pnpm db:seed --demo` additionally seeds the
// Phase 1 demo archive (accounts, projects, teams) so a fresh checkout opens to
// a populated feed instead of an empty state. Never ask for demo data in
// production: every demo account shares one password.
//
// `SEED_DEMO_DATA=true` does the same thing, because that is what CONTRIBUTING.md
// and DATABASE.md have said since before this existed. The flag is the one to
// prefer: an env var can be left set in a .env that gets copied to a server,
// whereas a flag has to be typed on the run that means it.
import 'dotenv/config';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { createDb } from './index.js';
import { seedDemo } from './seed-demo.js';
import { users } from './schema.js';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024, // 19 MiB — OWASP default (SECURITY.md §1)
  timeCost: 2,
  parallelism: 1,
} as const;

async function main() {
  const { DATABASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  if (!DATABASE_URL || !ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('DATABASE_URL, ADMIN_EMAIL and ADMIN_PASSWORD are required');
  }

  const { db, pool } = createDb({ connectionString: DATABASE_URL });
  try {
    const existing = await db.query.users.findFirst({ where: eq(users.email, ADMIN_EMAIL) });
    if (existing) {
      console.log(`admin ${ADMIN_EMAIL} already exists — nothing to do`);
    } else {
      const passwordHash = await argon2.hash(ADMIN_PASSWORD, ARGON2_OPTIONS);
      await db.insert(users).values({
        email: ADMIN_EMAIL.toLowerCase(),
        passwordHash,
        name: 'Administrator',
        role: 'admin',
        emailVerifiedAt: new Date(),
        onboardingCompletedAt: new Date(),
      });
      console.log(`admin ${ADMIN_EMAIL} created`);
    }
    // Not an early return above: an existing admin must not stop --demo, which
    // is the flag people re-run when they are unsure whether it took.
    if (process.argv.includes('--demo') || process.env.SEED_DEMO_DATA === 'true') {
      await seedDemo(db);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
