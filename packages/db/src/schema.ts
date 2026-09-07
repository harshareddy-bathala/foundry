// Phase 0 tables (users + auth tokens) plus the rooms Phase 4 world tables.
// The rest of DATABASE.md lands with its own phase (posts/lineage in Phase 1,
// the rooms workspace columns — blueprint, whiteboard_state, … — with the main
// rooms phase) so migrations stay reviewable.
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const userRole = pgEnum('user_role', ['student', 'faculty', 'alumni', 'admin']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: userRole('role').notNull().default('student'),
  department: text('department'),
  batchYear: text('batch_year'),
  semester: integer('semester'),
  bio: text('bio'),
  avatarUrl: text('avatar_url'),
  // The world character, as @retry/maps' canonical layer-selection string
  // (e.g. 'body_03|eyes_02|outfit_07|hair_04_04|acc_11'). Per USER, not per
  // room membership — a person's character is theirs everywhere (migration
  // 0006 moved it off room_members). NULL = never chosen; the creator opens.
  avatarSprite: text('avatar_sprite'),
  // null = inactive account (FR-AUTH-02)
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  // FR-AUTH-04: set once the onboarding form is submitted
  onboardingCompletedAt: timestamp('onboarding_completed_at', { withTimezone: true }),
  isSuspended: boolean('is_suspended').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Opaque refresh tokens, hashed at rest, rotated on every use (SECURITY.md §1).
// family_id groups a rotation chain: reuse of a rotated token revokes the family.
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('refresh_tokens_user_idx').on(t.userId), index('refresh_tokens_family_idx').on(t.familyId)],
);

export const emailTokenPurpose = pgEnum('email_token_purpose', ['verify_email', 'reset_password']);

// Single-use, 1 h TTL, hashed at rest (SECURITY.md §1) — verification + reset links.
export const emailTokens = pgTable(
  'email_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: emailTokenPurpose('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('email_tokens_user_idx').on(t.userId)],
);

// ---------------------------------------------------------------------------
// Shared vocabulary
// ---------------------------------------------------------------------------

// One tag list for posts and rooms, deliberately: SRS FR-POST-02 asks for "the
// same list used in rooms" so a feed filter and a room's context header line
// up. Declared here because both blocks below reference it. Canonical copy of
// the values lives in packages/protocol/src/events.ts (the wire contract).
export const domainTag = pgEnum('domain_tag', [
  'Education',
  'Healthcare',
  'Fintech',
  'Logistics',
  'Government',
  'Social',
  'Productivity',
  'Other',
]);

// ---------------------------------------------------------------------------
// Posts, teams and profiles (Phase 1)
// ---------------------------------------------------------------------------

export const postStatus = pgEnum('post_status', ['draft', 'published', 'submitted', 'graded']);
export const projectType = pgEnum('project_type', ['weekend', 'mini', 'final_year']);
export const teamStatus = pgEnum('team_status', ['pending', 'accepted', 'declined']);

// The archive itself (FR-POST-01/02). Three groups of columns are created here
// but written by LATER phases, so `posts` needs one migration instead of three:
//   * parent_post_id / fork_rationale / fork_count — lineage, Phase 2
//   * upvote_count / comment_count — social, Phase 2 (the post card reads them
//     today and would otherwise need a null-vs-zero distinction that means
//     nothing to a reader)
//   * frozen_demo_url is written NOW (FR-POST-05) but grading itself is Phase 3.
//
// `domain` reuses the shared domainTag enum declared above.
export const posts = pgTable(
  'posts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // RESTRICT, not cascade: a post is the archive's unit of record. Deleting
    // an author must fail loudly rather than silently erase their work and
    // every fork's parent link with it.
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    // FR-POST-06. Generated once at creation and never regenerated — a
    // shareable link that changes when the title is edited is not shareable.
    slug: text('slug').notNull().unique(),
    description: text('description').notNull(),
    projectType: projectType('project_type').notNull(),
    // FR-POST-04. Every transition goes through the table in posts.service.ts;
    // nothing else assigns this column.
    status: postStatus('status').notNull().default('draft'),
    department: text('department').notNull(),
    semesterBuilt: integer('semester_built').notNull(),
    domain: domainTag('domain'),
    techStack: text('tech_stack').array().notNull().default(sql`'{}'::text[]`),
    githubUrl: text('github_url'),
    demoUrl: text('demo_url'),
    demoVideoUrl: text('demo_video_url'),
    // An external link for now, like demo_video_url. Uploading (sharp re-encode,
    // Nginx-served) waits for the droplet — see PROGRESS.md deviations.
    coverImageUrl: text('cover_image_url'),
    // FR-POST-05: a plain string copy of demo_url taken on the FIRST submit and
    // never written again, not even by a later submit. Withdraw keeps it.
    frozenDemoUrl: text('frozen_demo_url'),
    // The feed orders on this, not created_at: a project drafted in March and
    // published in July belongs at the top of Latest, not buried in March.
    // NULL for anything that has never been published.
    publishedAt: timestamp('published_at', { withTimezone: true }),
    // --- Lineage (Phase 2) — columns only, no code writes these yet ---
    // SET NULL rather than cascade: deleting a parent orphans its forks, it
    // does not delete other students' work (FR-LINEAGE-06).
    parentPostId: uuid('parent_post_id').references((): AnyPgColumn => posts.id, {
      onDelete: 'set null',
    }),
    forkRationale: text('fork_rationale'),
    forkCount: integer('fork_count').notNull().default(0),
    // --- Social (Phase 2) — denormalised counters read by the post card ---
    upvoteCount: integer('upvote_count').notNull().default(0),
    commentCount: integer('comment_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The Latest feed's only query: published rows, newest first.
    index('posts_status_published_idx').on(t.status, t.publishedAt.desc()),
    index('posts_author_idx').on(t.authorId),
    index('posts_department_idx').on(t.department),
    index('posts_parent_idx').on(t.parentPostId),
    index('posts_tech_stack_idx').using('gin', t.techStack),
  ],
);

// FR-TEAM-01/02. Only `accepted` rows are ever returned by any DTO: pending and
// declined invitations are visible to the invitee alone, never to the post's
// readers and never to the author as a public list.
export const teamMembers = pgTable(
  'team_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: teamStatus('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (t) => [
    // One row per person per post. Unlike room invites this is NOT partial:
    // a declined invitation is a standing answer, and re-asking is a
    // conversation to have in person, not a button to press again.
    uniqueIndex('team_members_post_user_idx').on(t.postId, t.userId),
    index('team_members_user_status_idx').on(t.userId, t.status),
  ],
);

export type PostRow = typeof posts.$inferSelect;
export type NewPostRow = typeof posts.$inferInsert;
export type TeamMemberRow = typeof teamMembers.$inferSelect;

// ---------------------------------------------------------------------------
// Social (Phase 2) — upvotes, saves and comments
// ---------------------------------------------------------------------------

// FR-SOCIAL-01. One row per person per post; the toggle is an insert or a
// delete, never an UPDATE, so "did I upvote this" is a row's existence rather
// than a flag that can disagree with the counter.
//
// `posts.upvote_count` is denormalised and maintained in the same transaction
// as the row. The counter is what the feed sorts and pages on, and a COUNT(*)
// per card is 20 subqueries per feed page.
export const upvotes = pgTable(
  'upvotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The exactly-once rule of FR-SOCIAL-01, held by the database rather than
    // by a read-then-write in the service: two taps in flight at once cannot
    // both insert.
    uniqueIndex('upvotes_post_user_idx').on(t.postId, t.userId),
    // Trending counts upvotes inside a 7-day window (FR-FEED-02), which reads
    // this table by post and date rather than by post alone.
    index('upvotes_post_created_idx').on(t.postId, t.createdAt),
    // "Which of these 20 cards have I upvoted" — one query per feed page.
    index('upvotes_user_idx').on(t.userId),
  ],
);

// FR-SOCIAL-05. Same shape as upvotes and deliberately a separate table: a save
// is private (nobody is told, no counter moves) and an upvote is public. Merging
// them behind a `kind` column would make every read filter for the difference.
export const saves = pgTable(
  'saves',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('saves_post_user_idx').on(t.postId, t.userId),
    // The Saved tab: this person's saves, most recent first.
    index('saves_user_created_idx').on(t.userId, t.createdAt.desc()),
  ],
);

// FR-SOCIAL-02/03. Markdown body, rendered by the same component as a post
// description. Exactly one level of nesting: a reply's parent must itself be a
// root comment, which the service enforces because the database cannot express
// "this FK's target must have a null FK".
//
// Deletes are real deletes, not tombstones. A "[deleted]" placeholder is a row
// that every count, filter and page boundary then has to remember to exclude —
// and the honest reading of "may delete their own comments" (FR-SOCIAL-04) is
// that the comment is gone. Replies go with their parent by cascade, so the UI
// says how many before asking.
export const comments = pgTable(
  'comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    postId: uuid('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // NULL = a root comment. Cascade, so deleting a thread's head takes its
    // replies rather than orphaning them into a second root.
    parentCommentId: uuid('parent_comment_id').references((): AnyPgColumn => comments.id, {
      onDelete: 'cascade',
    }),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The thread as the detail page reads it: one post, oldest first.
    index('comments_post_created_idx').on(t.postId, t.createdAt),
    index('comments_parent_idx').on(t.parentCommentId),
    index('comments_author_idx').on(t.authorId),
  ],
);

export type UpvoteRow = typeof upvotes.$inferSelect;
export type SaveRow = typeof saves.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;

// ---------------------------------------------------------------------------
// Rooms multi-map world (rooms build plan Phase 4)
// ---------------------------------------------------------------------------

// Canonical definitions live in packages/protocol/src/events.ts (the wire
// contract); these mirror them, exactly as kanbanColumnKey already does.
export const projectStage = pgEnum('project_stage', [
  'ideation',
  'planning',
  'building',
  'testing',
  'complete',
]);

export const roomVisibility = pgEnum('room_visibility', ['public', 'private']);
export const roomAccessPolicy = pgEnum('room_access_policy', ['open', 'knock', 'invite_only']);
export const roomMemberRole = pgEnum('room_member_role', ['owner', 'member']);
export const roomAccessRequestStatus = pgEnum('room_access_request_status', [
  'pending',
  'granted',
  'denied',
]);

// Minimal rooms table for the multi-map world. Workspace columns (blueprint_*,
// whiteboard_state, project context…) arrive with the main-app rooms phase.
// door_x/door_y: the room's Commons door slot position in TILE coords —
// assigned from the lowest free slot when a public room is created, NULL for
// private rooms (privacy by absence: no door is ever rendered).
export const rooms = pgTable('rooms', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  description: text('description'),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id),
  visibility: roomVisibility('visibility').notNull().default('private'),
  accessPolicy: roomAccessPolicy('access_policy').notNull().default('invite_only'),
  doorX: integer('door_x'),
  doorY: integer('door_y'),
  mapTemplate: text('map_template').notNull().default('studio_a'),
  // Project context header (FR-ROOM-09). The room's own `name` doubles as the
  // project name — two editable names for one thing would only ever disagree.
  projectStage: projectStage('project_stage').notNull().default('ideation'),
  domainTag: domainTag('domain_tag'),
  // tldraw document (FR-ROOM-38), written by the whiteboard sync server only.
  whiteboardState: jsonb('whiteboard_state'),
  // Denormalised "something happened in here" clock for the room list ordering
  // (FR-ROOM-06). Bumped by chat/kanban/whiteboard writes; deliberately NOT
  // updated_at, which moves on every row edit including whiteboard autosaves.
  lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// current_map_id: the room's id while the member's live-space presence is in
// this room; doubles as "last-active room" for spawn resolution (cleared only
// when the user enters a DIFFERENT room, not on disconnect). last_position:
// {x, y, dir} in tile units, written on transition-out/disconnect only — no
// attendance or session history is ever stored (CLAUDE.md room rules).
export const roomMembers = pgTable(
  'room_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: roomMemberRole('role').notNull().default('member'),
    currentMapId: text('current_map_id'),
    lastPosition: jsonb('last_position').$type<{ x: number; y: number; dir: string }>(),
    // Heartbeat of live presence, NULL when the socket closes. Combined with
    // current_map_id this answers "who is in this room right now" (FR-ROOM-07/08)
    // without a sessions table — which SRS line 301 forbids. It is a single
    // mutable cell per membership, never an append-only attendance history.
    presenceSeenAt: timestamp('presence_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('room_members_room_user_idx').on(t.roomId, t.userId),
    index('room_members_user_idx').on(t.userId),
  ],
);

// Knock flow (access_policy = 'knock'). A granted request admits the requester
// for that live session only — it is an audit row, not a standing permission.
export const roomAccessRequests = pgTable(
  'room_access_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    requesterId: uuid('requester_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: roomAccessRequestStatus('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id),
  },
  (t) => [index('room_access_requests_room_idx').on(t.roomId)],
);

// ---------------------------------------------------------------------------
// Room lifecycle & membership (R3)
// ---------------------------------------------------------------------------

export const roomInviteStatus = pgEnum('room_invite_status', ['pending', 'accepted', 'declined']);

// FR-ROOM-04. Declined invites are kept (the invitee's own record) but are never
// surfaced to the room — see the service: a decline notifies nobody.
export const roomInvites = pgTable(
  'room_invites',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    inviterId: uuid('inviter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    inviteeId: uuid('invitee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: roomInviteStatus('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    respondedAt: timestamp('responded_at', { withTimezone: true }),
  },
  (t) => [
    // One live invite per person per room; re-inviting after a decline is fine,
    // so the constraint is partial rather than on the pair outright.
    uniqueIndex('room_invites_pending_idx')
      .on(t.roomId, t.inviteeId)
      .where(sql`status = 'pending'`),
    index('room_invites_invitee_idx').on(t.inviteeId, t.status),
  ],
);

// Generic notification feed. `kind` is text rather than an enum on purpose:
// posts, grading and the Idea Hub all reuse this table, and each new kind
// would otherwise need an ALTER TYPE that Drizzle cannot run inside a
// migration transaction. The union below is the type-level contract.
export type NotificationKind =
  | 'room_invite'
  | 'room_invite_accepted'
  | 'room_member_removed'
  | 'room_deleted'
  | 'room_ownership_transferred'
  // Phase 1 (FR-TEAM-01/02). Added without a migration, which is the whole
  // reason `kind` is text rather than an enum.
  | 'team_invite'
  | 'team_invite_accepted'
  | 'post_published'
  // Phase 2 (FR-NOTIF-01). Still no migration: `kind` is text.
  | 'post_forked'
  | 'post_comment'
  | 'post_comment_reply'
  | 'post_upvote_milestone';

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<NotificationKind>().notNull(),
    payload: jsonb('payload').notNull().default({}),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notifications_user_created_idx').on(t.userId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Workspace (R4)
// ---------------------------------------------------------------------------

// One row per room, created on first edit. Kept off `rooms` deliberately: that
// row is read on every join and door-plaque rebuild, and blueprint prose is
// neither small nor needed there.
export const roomBlueprint = pgTable('room_blueprint', {
  roomId: uuid('room_id')
    .primaryKey()
    .references(() => rooms.id, { onDelete: 'cascade' }),
  // FR-ROOM-11: all three optional, never validated, empty is a real answer.
  problem: text('problem'),
  audience: text('audience'),
  existing: text('existing'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const blueprintField = pgEnum('blueprint_field', ['problem', 'audience', 'existing']);

// FR-ROOM-12: "how our thinking evolved", for the team's own reference only —
// never shown to faculty and never an input to grading.
export const roomBlueprintEdits = pgTable(
  'room_blueprint_edits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    field: blueprintField('field').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    value: text('value').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('room_blueprint_edits_room_idx').on(t.roomId, t.createdAt)],
);

export const journeyKind = pgEnum('journey_kind', [
  'room_created',
  'blueprint_first_edit',
  'stage_change',
]);

// FR-ROOM-17. Append-only and server-generated — a member can never write one
// directly. The weekly "Done" rollup is NOT stored: it is computed from the
// board at read time, so it stays true when cards move afterwards.
export const roomJourneyEntries = pgTable(
  'room_journey_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    kind: journeyKind('kind').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('room_journey_entries_room_idx').on(t.roomId, t.createdAt)],
);

// ---------------------------------------------------------------------------
// Persistent panels (rooms build plan Phase 6)
// ---------------------------------------------------------------------------

// Plain text only (FR-ROOM-35), stored indefinitely, deleted only via room
// deletion cascade (FR-ROOM-36).
export const roomMessages = pgTable(
  'room_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('room_messages_room_created_idx').on(t.roomId, t.createdAt)],
);

export const kanbanColumnKey = pgEnum('kanban_column', ['todo', 'doing', 'done', 'parked']);

// Stores RENAMED column labels only (FR-ROOM-18); absence = default label.
export const kanbanColumns = pgTable(
  'kanban_columns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    key: kanbanColumnKey('key').notNull(),
    label: text('label').notNull(),
  },
  (t) => [uniqueIndex('kanban_columns_room_key_idx').on(t.roomId, t.key)],
);

// position is fractional (real): a drag writes ONE row, never reindexes the
// column — integer reindexing races when two members drag simultaneously.
export const kanbanCards = pgTable(
  'kanban_cards',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roomId: uuid('room_id')
      .notNull()
      .references(() => rooms.id, { onDelete: 'cascade' }),
    column: kanbanColumnKey('column').notNull().default('todo'),
    title: text('title').notNull(),
    description: text('description'),
    assigneeId: uuid('assignee_id').references(() => users.id),
    // FR-ROOM-21 (P2): optional one-line note when moved to done/parked.
    moveNote: text('move_note'),
    position: real('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('kanban_cards_room_idx').on(t.roomId)],
);

export type RoomRow = typeof rooms.$inferSelect;
export type NewRoomRow = typeof rooms.$inferInsert;
export type RoomMemberRow = typeof roomMembers.$inferSelect;
export type RoomAccessRequestRow = typeof roomAccessRequests.$inferSelect;
export type RoomInviteRow = typeof roomInvites.$inferSelect;
export type RoomBlueprintRow = typeof roomBlueprint.$inferSelect;
export type RoomJourneyEntryRow = typeof roomJourneyEntries.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type RoomMessageRow = typeof roomMessages.$inferSelect;
export type KanbanCardRow = typeof kanbanCards.$inferSelect;
export type KanbanColumnRow = typeof kanbanColumns.$inferSelect;

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;
export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type EmailTokenRow = typeof emailTokens.$inferSelect;
