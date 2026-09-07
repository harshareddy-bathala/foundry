import { z } from 'zod';

// The post contract (SRS §4.2 FR-POST-01…10). Schemas here are the single
// definition shared by the Fastify routes and the react-hook-form resolvers —
// a validation rule written twice is a validation rule that disagrees with
// itself (CONVENTIONS.md §1).

export const POST_STATUSES = ['draft', 'published', 'submitted', 'graded'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const PROJECT_TYPES = ['weekend', 'mini', 'final_year'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

/** What a student is actually choosing between, for the editor's radio group. */
export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  weekend: 'Weekend Project',
  mini: 'Mini Project',
  final_year: 'Final Year Project',
};

// Same list as rooms (FR-POST-02: "the same list used in rooms"), mirroring the
// domain_tag pg enum. Casing matters — these values go into the column as-is.
export const DOMAIN_TAGS = [
  'Education',
  'Healthcare',
  'Fintech',
  'Logistics',
  'Government',
  'Social',
  'Productivity',
  'Other',
] as const;
export type DomainTag = (typeof DOMAIN_TAGS)[number];

/**
 * Suggestions for the tech-stack picker, not a whitelist: FR-POST-02 asks for
 * "multi-select from a predefined list, with free-form addition", so the schema
 * accepts any trimmed string and this list only seeds the UI.
 */
export const TECH_STACK_SUGGESTIONS = [
  'React', 'Next.js', 'Vue', 'Angular', 'Flutter', 'React Native',
  'Node.js', 'Express', 'Fastify', 'Django', 'Flask', 'FastAPI', 'Spring Boot', '.NET',
  'TypeScript', 'JavaScript', 'Python', 'Java', 'C++', 'C#', 'Go', 'Rust', 'Kotlin', 'Swift',
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Firebase', 'Supabase',
  'TensorFlow', 'PyTorch', 'scikit-learn', 'OpenCV',
  'Arduino', 'Raspberry Pi', 'ESP32', 'Docker', 'AWS', 'Figma',
] as const;

/** Minimum description length (FR-POST-01). Exported so the editor can show a counter. */
export const MIN_DESCRIPTION_LENGTH = 100;
export const MAX_TITLE_LENGTH = 80;
export const MAX_TECH_STACK_TAGS = 10;
/** How much of the description a feed card shows (FR-POST-09). */
export const EXCERPT_LENGTH = 180;

// An optional URL field that an HTML form submits as '' when left blank. Without
// the empty-to-undefined step every untouched optional field fails url() and the
// student is told their blank GitHub box is an invalid URL.
const optionalUrl = z
  .string()
  .trim()
  .max(2048)
  .url()
  .or(z.literal(''))
  .transform((value) => (value === '' ? undefined : value))
  .optional();

const techStackSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(MAX_TECH_STACK_TAGS)
  .optional();

// FR-POST-01 (required) + FR-POST-02 (optional). `status` is deliberately absent:
// a post is always created as a draft and only the transition endpoints move it.
export const createPostSchema = z
  .object({
    title: z.string().trim().min(4).max(MAX_TITLE_LENGTH),
    description: z.string().trim().min(MIN_DESCRIPTION_LENGTH).max(20_000),
    projectType: z.enum(PROJECT_TYPES),
    department: z.string().trim().min(2).max(80),
    semesterBuilt: z.number().int().min(1).max(8),
    domain: z.enum(DOMAIN_TAGS).optional(),
    techStack: techStackSchema,
    githubUrl: optionalUrl,
    demoUrl: optionalUrl,
    demoVideoUrl: optionalUrl,
    coverImageUrl: optionalUrl,
  })
  .strict();
export type CreatePostInput = z.infer<typeof createPostSchema>;

/**
 * Every field optional; an empty body is a no-op rather than an error (the
 * convention updateRoomSchema set). `null` clears an optional field, omitted
 * leaves it alone.
 *
 * Absent on purpose: `slug` (frozen at creation — FR-POST-06 promises a stable
 * shareable link), `status` (transitions only), and `parentPostId` (immutable
 * after insert — FR-LINEAGE-02).
 */
export const updatePostSchema = z
  .object({
    title: z.string().trim().min(4).max(MAX_TITLE_LENGTH).optional(),
    description: z.string().trim().min(MIN_DESCRIPTION_LENGTH).max(20_000).optional(),
    projectType: z.enum(PROJECT_TYPES).optional(),
    department: z.string().trim().min(2).max(80).optional(),
    semesterBuilt: z.number().int().min(1).max(8).optional(),
    domain: z.enum(DOMAIN_TAGS).nullable().optional(),
    techStack: techStackSchema,
    githubUrl: optionalUrl.or(z.null()),
    demoUrl: optionalUrl.or(z.null()),
    demoVideoUrl: optionalUrl.or(z.null()),
    coverImageUrl: optionalUrl.or(z.null()),
  })
  .strict();
export type UpdatePostInput = z.infer<typeof updatePostSchema>;

/** The author block every card and detail page renders. */
export type PostAuthorDto = {
  id: string;
  name: string;
  avatarUrl: string | null;
  department: string | null;
};

/** Accepted team members only — FR-TEAM-02 keeps pending and declined private. */
export type PostTeamMemberDto = {
  userId: string;
  name: string;
  avatarUrl: string | null;
};

// FR-POST-09: exactly the fields the card draws, plus a short excerpt.
//
// NOT the full description: a feed page of 20 posts would ship 20 × 20 kB of
// prose to render three lines of it. The server truncates instead, so the card
// gets its snippet and the payload stays a feed payload.
export type PostCardDto = {
  id: string;
  slug: string;
  title: string;
  status: PostStatus;
  author: PostAuthorDto;
  team: PostTeamMemberDto[];
  department: string;
  semesterBuilt: number;
  projectType: ProjectType;
  domain: DomainTag | null;
  techStack: string[];
  /** First ~180 characters of the description, on a word boundary. */
  excerpt: string;
  coverImageUrl: string | null;
  /** FR-POST-09's "Live Demo" button; null hides it. */
  demoUrl: string | null;
  /** The card's other outbound link. Reading the source is the point of an archive. */
  githubUrl: string | null;
  upvoteCount: number;
  commentCount: number;
  forkCount: number;
  /**
   * The viewer's own state, resolved server-side in one query per feed page.
   * A card cannot work this out for itself, and a client that fetches it per
   * card turns one feed request into forty-one.
   */
  viewerHasUpvoted: boolean;
  viewerHasSaved: boolean;
  /** ISO, null while the post has never been published. */
  publishedAt: string | null;
  createdAt: string;
};

// FR-POST-08. Computed on read, never stored: a stored checklist is a checklist
// that goes stale the moment someone edits the post. Informational only — no
// item blocks publishing.
export type ReadinessDto = {
  hasTitle: boolean;
  hasDescription: boolean;
  hasTechStack: boolean;
  hasGithubUrl: boolean;
  hasDemoUrl: boolean;
  hasTeamMember: boolean;
};

/** The direct parent, for FR-POST-10's "Part of Lineage" block (FR-LINEAGE-07). */
export type PostParentDto = {
  id: string;
  slug: string;
  title: string;
  authorName: string;
  /**
   * Carried so the attribution line can say when a fork crossed departments —
   * FR-LINEAGE-06 treats that as a thing worth noticing, not an anomaly.
   */
  department: string;
};

export type PostDetailDto = PostCardDto & {
  description: string;
  demoVideoUrl: string | null;
  /** FR-POST-05: the demo URL as it stood at first submit. Author + faculty only. */
  frozenDemoUrl: string | null;
  parent: PostParentDto | null;
  forkRationale: string | null;
  updatedAt: string;
  /** Author-only, draft-only (FR-POST-08); null for everyone else. */
  readiness: ReadinessDto | null;
  /** Whether the caller may edit — false once submitted, so the UI can say why. */
  canEdit: boolean;
  /** Pending invitations, visible to the post's author alone (FR-TEAM-02). */
  pendingTeam: PostTeamMemberDto[];
};

/** Every mutation that returns a post returns the detail shape. */
export type PostResponse = { post: PostDetailDto };
