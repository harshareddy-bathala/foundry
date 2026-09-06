/* eslint-disable no-console -- seed is a CLI script, not production code */
// Demo data for `pnpm db:seed --demo`: enough of an archive that a teammate
// pulling this branch opens the app to a populated feed rather than an empty
// state. Never run in production — every account here shares one password.
//
// Written as literals rather than through the API on purpose. This is the
// database's own script; it must work before the API is running, and it must
// not depend on @retry/types (that direction would make the schema package
// depend on the contract package that describes it).
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import type { Db } from './index.js';
import { posts, teamMembers, users } from './schema.js';

// One password for every demo account. Overridable so a shared dev box is not
// stuck with a value printed in a public repo.
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'correct-horse-battery';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1,
} as const;

type DemoUser = {
  key: string;
  email: string;
  name: string;
  role: 'student' | 'faculty' | 'alumni';
  department: string;
  batchYear: string;
  semester: number | null;
  bio: string;
};

// Faculty and alumni are here so the role-dependent surfaces (a read-only feed,
// the absence of a "New project" button) can be seen without hand-making an
// account — not because either of them posts.
const DEMO_USERS: DemoUser[] = [
  {
    key: 'harsha',
    email: 'harsha@nttf.co.in',
    name: 'Harsha Bathala',
    role: 'student',
    department: 'Computer Science',
    batchYear: '2026',
    semester: 6,
    bio: 'Backend and a bit of everything else. Currently interested in how far you can get without a framework.',
  },
  {
    key: 'priya',
    email: 'priya@nttf.co.in',
    name: 'Priya Nair',
    role: 'student',
    department: 'Computer Science',
    batchYear: '2026',
    semester: 6,
    bio: 'Frontend, maps and anything with a live view. Ask me about the bus tracker.',
  },
  {
    key: 'arjun',
    email: 'arjun@nttf.co.in',
    name: 'Arjun Rao',
    role: 'student',
    department: 'Electronics',
    batchYear: '2025',
    semester: 8,
    bio: 'Embedded systems. I would rather debug a circuit than a CSS grid.',
  },
  {
    key: 'meera',
    email: 'meera@nttf.co.in',
    name: 'Meera Iyer',
    role: 'student',
    department: 'Mechatronics',
    batchYear: '2028',
    semester: 4,
    bio: 'Second year, learning in public.',
  },
  {
    key: 'faculty',
    email: 'rmurthy@nttf.co.in',
    name: 'R. Murthy',
    role: 'faculty',
    department: 'Computer Science',
    batchYear: '',
    semester: null,
    bio: 'Faculty, Computer Science.',
  },
  {
    key: 'alumni',
    email: 'kavya@nttf.co.in',
    name: 'Kavya Suresh',
    role: 'alumni',
    department: 'Computer Science',
    batchYear: '2022',
    semester: null,
    bio: 'Class of 2022. Happy to review anything with a README.',
  },
];

type DemoPost = {
  authorKey: string;
  slug: string;
  title: string;
  description: string;
  projectType: 'weekend' | 'mini' | 'final_year';
  status: 'draft' | 'published' | 'submitted';
  department: string;
  semesterBuilt: number;
  domain:
    | 'Education'
    | 'Healthcare'
    | 'Fintech'
    | 'Logistics'
    | 'Government'
    | 'Social'
    | 'Productivity'
    | 'Other'
    | null;
  techStack: string[];
  githubUrl?: string;
  demoUrl?: string;
  /** Days before "now" the post was published. Omitted for drafts. */
  publishedDaysAgo?: number;
};

// Two of the published posts deliberately share a publish day: the feed's
// cursor breaks ties on id, and a seed where every timestamp is unique would
// never show that path.
const DEMO_POSTS: DemoPost[] = [
  {
    authorKey: 'harsha',
    slug: 'smart-attendance-with-face-recognition-harsha-2026',
    title: 'Smart Attendance with Face Recognition',
    description:
      'Attendance in a 60-student lab costs the first ten minutes of every session, and the register is still wrong by the end of it. This reads the room from a single wide-angle camera at the front, matches faces against the class roster and writes a period-wise record the faculty can correct before it is final. Enrolment is three photos taken once. The interesting part was not the recognition — it was deciding what happens when the model is unsure, which is: nothing automatic. An unmatched face is queued for the lecturer to name, never guessed at.',
    projectType: 'final_year',
    status: 'published',
    department: 'Computer Science',
    semesterBuilt: 6,
    domain: 'Education',
    techStack: ['Python', 'FastAPI', 'OpenCV', 'PostgreSQL', 'React'],
    githubUrl: 'https://github.com/example/smart-attendance',
    demoUrl: 'https://attendance.example.dev',
    publishedDaysAgo: 2,
  },
  {
    authorKey: 'priya',
    slug: 'bus-route-live-tracker-priya-2026',
    title: 'Bus Route Live Tracker',
    description:
      'The college buses have no schedule anyone trusts, so everybody leaves twenty minutes early. A driver opens a page on their phone, it posts a location every fifteen seconds, and students watching the route see a marker that is at most fifteen seconds stale. No app to install on either side. Battery on the driver phone turned out to be the whole design constraint: the first version tracked continuously and drained a phone in two hours, so it now batches positions and sleeps between them.',
    projectType: 'mini',
    status: 'published',
    department: 'Computer Science',
    semesterBuilt: 5,
    domain: 'Logistics',
    techStack: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Leaflet'],
    githubUrl: 'https://github.com/example/bus-tracker',
    demoUrl: 'https://bus.example.dev',
    publishedDaysAgo: 4,
  },
  {
    authorKey: 'arjun',
    slug: 'dual-axis-solar-tracker-arjun-2025',
    title: 'Dual-Axis Solar Tracker Controller',
    description:
      'A panel that follows the sun on two axes, driven by four LDRs and a pair of servos on an ATmega328P. The gain over a fixed panel measured at 28% across a clear day, which is roughly what the literature promises and rather less than the datasheets imply. Most of the build was spent on the part nobody writes about: hysteresis. The first controller hunted continuously around noon and spent more energy moving than it collected, so it now only corrects past a deadband and never moves at all below a light threshold.',
    projectType: 'mini',
    status: 'published',
    department: 'Electronics',
    semesterBuilt: 7,
    domain: 'Other',
    techStack: ['C++', 'Arduino', 'KiCad'],
    githubUrl: 'https://github.com/example/solar-tracker',
    publishedDaysAgo: 4,
  },
  {
    authorKey: 'meera',
    slug: 'hostel-mess-menu-voting-meera-2028',
    title: 'Hostel Mess Menu Voting',
    description:
      'The mess committee decides next week on Sunday and hears from about six people. This collects a vote from everyone in the hostel in the two days before that meeting: four options per meal, one vote each, results visible only after voting closes so nobody is influenced by a running total. Built in a weekend, and the schema is deliberately dull — one table of votes with a unique constraint on student and meal, which is the entire fraud model.',
    projectType: 'weekend',
    status: 'published',
    department: 'Mechatronics',
    semesterBuilt: 3,
    domain: 'Productivity',
    techStack: ['JavaScript', 'Express', 'MongoDB'],
    publishedDaysAgo: 9,
  },
  {
    authorKey: 'priya',
    slug: 'campus-lost-and-found-priya-2026',
    title: 'Campus Lost and Found',
    description:
      'A noticeboard for things people drop. Post what you lost or what you found, with a photo and where, and the two lists are matched loosely on category and location rather than searched. Contact details are never shown: a match opens a message thread instead, because posting a phone number on a public board to recover a water bottle is a bad trade. Fourteen items were reunited in the three weeks it ran on the department network.',
    projectType: 'weekend',
    status: 'published',
    department: 'Computer Science',
    semesterBuilt: 4,
    domain: 'Social',
    techStack: ['React', 'Firebase'],
    publishedDaysAgo: 16,
  },
  {
    authorKey: 'harsha',
    slug: 'lab-equipment-booking-system-harsha-2026',
    title: 'Lab Equipment Booking System',
    description:
      'The oscilloscopes are booked on a paper sheet taped to the door, which means you discover a clash by walking there. This is that sheet, with the two rules the paper could not enforce: no double booking, and no booking a slot you have already missed twice this month. Submitted for grading, so the demo link is frozen at the version that was assessed — the running one has moved on since.',
    projectType: 'final_year',
    status: 'submitted',
    department: 'Computer Science',
    semesterBuilt: 6,
    domain: 'Productivity',
    techStack: ['TypeScript', 'Fastify', 'PostgreSQL', 'React'],
    githubUrl: 'https://github.com/example/lab-booking',
    demoUrl: 'https://labs.example.dev',
    publishedDaysAgo: 21,
  },
  {
    authorKey: 'harsha',
    slug: 'offline-first-lab-report-notes-harsha-2026',
    title: 'Offline-First Notes for Lab Reports',
    description:
      'A draft, and it looks like one on purpose — this is what an unfinished project looks like on a profile. The idea is note-taking that assumes the lab has no working WiFi: everything is written locally and reconciled when a network appears, with conflicts kept side by side rather than resolved by a timestamp that means nothing when two devices disagree about the time.',
    projectType: 'weekend',
    status: 'draft',
    department: 'Computer Science',
    semesterBuilt: 6,
    domain: 'Productivity',
    techStack: ['TypeScript', 'React'],
  },
  {
    authorKey: 'meera',
    slug: 'robotic-arm-kinematics-visualiser-meera-2028',
    title: 'Robotic Arm Kinematics Visualiser',
    description:
      'Forward and inverse kinematics for a 4-DOF arm, drawn in the browser so you can drag the end effector and watch the joint angles solve. Written because the textbook diagrams are static and the maths only became obvious once something moved. Still a draft: the inverse solver picks a valid solution rather than the nearest one, so the arm occasionally snaps through a configuration no real servo would survive.',
    projectType: 'mini',
    status: 'draft',
    department: 'Mechatronics',
    semesterBuilt: 4,
    domain: 'Other',
    techStack: ['TypeScript', 'React', 'Python'],
  },
];

/** Teammates, by post slug → [{ user key, status }]. Only `accepted` shows publicly. */
const DEMO_TEAM: Record<string, { userKey: string; status: 'pending' | 'accepted' }[]> = {
  'smart-attendance-with-face-recognition-harsha-2026': [
    { userKey: 'priya', status: 'accepted' },
    { userKey: 'arjun', status: 'pending' },
  ],
  'bus-route-live-tracker-priya-2026': [{ userKey: 'harsha', status: 'accepted' }],
  'lab-equipment-booking-system-harsha-2026': [{ userKey: 'meera', status: 'accepted' }],
};

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export async function seedDemo(db: Db): Promise<void> {
  const passwordHash = await argon2.hash(DEMO_PASSWORD, ARGON2_OPTIONS);
  const now = new Date();

  // One transaction for the whole thing. A seed that fails halfway leaves a
  // database nobody can reason about — and this one failed halfway the first
  // time it met a hand-seeded dev database, which is exactly the case it exists
  // to survive. Every insert is also conflict-tolerant, so a partially seeded
  // database converges rather than crashing on the row it already has.
  const created = await db.transaction(async (tx) => {
    const idByKey = new Map<string, string>();
    for (const demo of DEMO_USERS) {
      const [row] = await tx
        .insert(users)
        .values({
          email: demo.email,
          passwordHash,
          name: demo.name,
          role: demo.role,
          department: demo.department,
          batchYear: demo.batchYear || null,
          semester: demo.semester,
          bio: demo.bio,
          emailVerifiedAt: now,
          onboardingCompletedAt: now,
        })
        // Deliberately not resetting the password of an account that already
        // exists: someone may be logged in as it, or have changed it.
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      const id = row?.id ?? (await findUserId(tx, demo.email));
      idByKey.set(demo.key, id);
    }

    let newPosts = 0;
    const postIdBySlug = new Map<string, string>();
    for (const demo of DEMO_POSTS) {
      const authorId = idByKey.get(demo.authorKey);
      if (!authorId) throw new Error(`unknown demo author ${demo.authorKey}`);
      const publishedAt =
        demo.publishedDaysAgo === undefined ? null : daysAgo(demo.publishedDaysAgo);
      const [row] = await tx
        .insert(posts)
        .values({
          authorId,
          title: demo.title,
          slug: demo.slug,
          description: demo.description,
          projectType: demo.projectType,
          status: demo.status,
          department: demo.department,
          semesterBuilt: demo.semesterBuilt,
          domain: demo.domain,
          techStack: demo.techStack,
          githubUrl: demo.githubUrl ?? null,
          demoUrl: demo.demoUrl ?? null,
          // FR-POST-05: a submitted post has already frozen its demo link. The
          // seed writes what the transition would have written.
          frozenDemoUrl: demo.status === 'submitted' ? (demo.demoUrl ?? null) : null,
          publishedAt,
          createdAt: publishedAt ?? daysAgo(1),
          updatedAt: publishedAt ?? daysAgo(1),
        })
        .onConflictDoNothing({ target: posts.slug })
        .returning({ id: posts.id });
      if (row) newPosts += 1;
      postIdBySlug.set(demo.slug, row?.id ?? (await findPostId(tx, demo.slug)));
    }

    for (const [slug, members] of Object.entries(DEMO_TEAM)) {
      const postId = postIdBySlug.get(slug);
      if (!postId) throw new Error(`unknown demo post ${slug}`);
      for (const member of members) {
        const userId = idByKey.get(member.userKey);
        if (!userId) throw new Error(`unknown demo teammate ${member.userKey}`);
        await tx
          .insert(teamMembers)
          .values({
            postId,
            userId,
            status: member.status,
            respondedAt: member.status === 'accepted' ? now : null,
          })
          .onConflictDoNothing();
      }
    }
    return newPosts;
  });

  if (created === 0) {
    console.log('demo data already present — nothing to do');
    return;
  }
  console.log(
    `demo data seeded: ${DEMO_USERS.length} accounts, ${created} new projects — password "${DEMO_PASSWORD}"`,
  );
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

async function findUserId(tx: Tx, email: string): Promise<string> {
  const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (!row) throw new Error(`demo user ${email} neither inserted nor found`);
  return row.id;
}

async function findPostId(tx: Tx, slug: string): Promise<string> {
  const [row] = await tx.select({ id: posts.id }).from(posts).where(eq(posts.slug, slug)).limit(1);
  if (!row) throw new Error(`demo post ${slug} neither inserted nor found`);
  return row.id;
}
