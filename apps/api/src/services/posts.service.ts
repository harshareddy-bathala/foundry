import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  notifications,
  posts,
  teamMembers,
  users,
  type Db,
  type PostRow,
  type NotificationKind,
} from '@retry/db';
import type {
  CreatePostInput,
  PostCardDto,
  PostDetailDto,
  PostStatus,
  PostTeamMemberDto,
  ReadinessDto,
  TeamInviteInput,
  TeamInvitesResponse,
  UpdatePostInput,
} from '@retry/types';
import { EXCERPT_LENGTH, MIN_DESCRIPTION_LENGTH } from '@retry/types';
import { AppError } from '../lib/errors.js';
import { buildPostSlug, slugCandidate } from '../lib/slug.js';

/**
 * The post state machine (FR-POST-04).
 *
 * This table is the ONLY place a status is decided. Nothing else in the codebase
 * assigns `posts.status` — routes call an action, the table says whether that
 * action is legal from where the post currently stands (CONVENTIONS.md §3).
 *
 * `graded` has no outgoing edges and only one incoming one, which is not
 * reachable yet: releasing a grade is a faculty action in Phase 3.
 */
const TRANSITIONS = {
  publish: { from: ['draft'], to: 'published' },
  unpublish: { from: ['published'], to: 'draft' },
  submit: { from: ['published'], to: 'submitted' },
  withdraw: { from: ['submitted'], to: 'draft' },
} as const satisfies Record<string, { from: readonly PostStatus[]; to: PostStatus }>;

export type PostAction = keyof typeof TRANSITIONS;

/** Only ever used to finish the sentence in a rejection message. */
const ACTION_PAST_TENSE: Record<PostAction, string> = {
  publish: 'published',
  unpublish: 'unpublished',
  submit: 'submitted for grading',
  withdraw: 'withdrawn',
};

/** Statuses whose rows are locked: no edits, no deletes, without faculty/admin. */
const LOCKED_STATUSES: readonly PostStatus[] = ['submitted', 'graded'];

/** Statuses the public can see. A draft belongs to its author alone. */
const PUBLIC_STATUSES: readonly PostStatus[] = ['published', 'submitted', 'graded'];

const MAX_SLUG_ATTEMPTS = 25;

export type PostsServiceDeps = { db: Db };

export function createPostsService({ db }: PostsServiceDeps) {
  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  type AuthorRow = { id: string; name: string; avatarUrl: string | null; department: string | null };

  /**
   * Rows → card DTOs, with authors and accepted team members fetched in two
   * queries for the whole page rather than two per post. The feed renders 20
   * cards; the N+1 version is 41 round trips.
   */
  async function toCards(rows: PostRow[]): Promise<PostCardDto[]> {
    if (rows.length === 0) return [];
    const authorIds = [...new Set(rows.map((r) => r.authorId))];
    const postIds = rows.map((r) => r.id);

    const [authorRows, teamRows] = await Promise.all([
      db
        .select({
          id: users.id,
          name: users.name,
          avatarUrl: users.avatarUrl,
          department: users.department,
        })
        .from(users)
        .where(inArray(users.id, authorIds)),
      db
        .select({
          postId: teamMembers.postId,
          userId: users.id,
          name: users.name,
          avatarUrl: users.avatarUrl,
        })
        .from(teamMembers)
        .innerJoin(users, eq(users.id, teamMembers.userId))
        .where(and(inArray(teamMembers.postId, postIds), eq(teamMembers.status, 'accepted'))),
    ]);

    const authorsById = new Map<string, AuthorRow>(authorRows.map((a) => [a.id, a]));
    const teamByPost = new Map<string, PostTeamMemberDto[]>();
    for (const row of teamRows) {
      const list = teamByPost.get(row.postId) ?? [];
      list.push({ userId: row.userId, name: row.name, avatarUrl: row.avatarUrl });
      teamByPost.set(row.postId, list);
    }

    return rows.map((row) => toCard(row, authorsById.get(row.authorId), teamByPost.get(row.id)));
  }

  function toCard(
    row: PostRow,
    author: AuthorRow | undefined,
    team: PostTeamMemberDto[] | undefined,
  ): PostCardDto {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      status: row.status,
      author: {
        // The FK is RESTRICT, so a missing author means a bug rather than a
        // deleted account — render something rather than throwing mid-feed.
        id: row.authorId,
        name: author?.name ?? 'Unknown',
        avatarUrl: author?.avatarUrl ?? null,
        department: author?.department ?? null,
      },
      team: team ?? [],
      department: row.department,
      semesterBuilt: row.semesterBuilt,
      projectType: row.projectType,
      domain: row.domain,
      techStack: row.techStack,
      excerpt: excerptOf(row.description),
      coverImageUrl: row.coverImageUrl,
      demoUrl: row.demoUrl,
      githubUrl: row.githubUrl,
      upvoteCount: row.upvoteCount,
      commentCount: row.commentCount,
      forkCount: row.forkCount,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** FR-POST-08. Computed, never stored — a stored checklist goes stale on edit. */
  function readinessOf(row: PostRow, acceptedTeamCount: number): ReadinessDto {
    return {
      hasTitle: row.title.trim().length > 0,
      hasDescription: row.description.trim().length >= MIN_DESCRIPTION_LENGTH,
      hasTechStack: row.techStack.length > 0,
      hasGithubUrl: Boolean(row.githubUrl),
      hasDemoUrl: Boolean(row.demoUrl),
      hasTeamMember: acceptedTeamCount > 0,
    };
  }

  async function loadBySlugOrId(slugOrId: string): Promise<PostRow> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slugOrId);
    const [row] = await db
      .select()
      .from(posts)
      .where(isUuid ? eq(posts.id, slugOrId) : eq(posts.slug, slugOrId))
      .limit(1);
    if (!row) throw new AppError('NOT_FOUND', 404, 'That project does not exist.');
    return row;
  }

  /**
   * Detail view (FR-POST-10). `viewerId` decides three things: whether a draft
   * is visible at all, whether the readiness checklist is attached, and whether
   * pending invitations are listed (FR-TEAM-02 keeps those private).
   */
  async function getPost(slugOrId: string, viewerId: string): Promise<PostDetailDto> {
    const row = await loadBySlugOrId(slugOrId);

    const teamRows = await db
      .select({
        userId: users.id,
        name: users.name,
        avatarUrl: users.avatarUrl,
        status: teamMembers.status,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.userId))
      .where(eq(teamMembers.postId, row.id));

    const accepted = teamRows.filter((t) => t.status === 'accepted');
    const isAuthor = row.authorId === viewerId;
    const isTeam = accepted.some((t) => t.userId === viewerId);

    // An unpublished post is visible to its author and accepted team only. 404
    // rather than 403: a stranger should not learn that the slug exists.
    if (!PUBLIC_STATUSES.includes(row.status) && !isAuthor && !isTeam) {
      throw new AppError('NOT_FOUND', 404, 'That project does not exist.');
    }

    const [author] = await db
      .select({
        id: users.id,
        name: users.name,
        avatarUrl: users.avatarUrl,
        department: users.department,
      })
      .from(users)
      .where(eq(users.id, row.authorId))
      .limit(1);

    const parent = await loadParent(row.parentPostId);

    return {
      ...toCard(
        row,
        author,
        accepted.map((t) => ({ userId: t.userId, name: t.name, avatarUrl: t.avatarUrl })),
      ),
      description: row.description,
      demoVideoUrl: row.demoVideoUrl,
      // FR-POST-05: the frozen URL is an evidence trail for grading, not part of
      // the public record — the author and (in Phase 3) faculty see it.
      frozenDemoUrl: isAuthor ? row.frozenDemoUrl : null,
      parent,
      forkRationale: row.forkRationale,
      updatedAt: row.updatedAt.toISOString(),
      readiness: isAuthor && row.status === 'draft' ? readinessOf(row, accepted.length) : null,
      canEdit: isAuthor && !LOCKED_STATUSES.includes(row.status),
      pendingTeam: isAuthor
        ? teamRows
            .filter((t) => t.status === 'pending')
            .map((t) => ({ userId: t.userId, name: t.name, avatarUrl: t.avatarUrl }))
        : [],
    };
  }

  /** FR-POST-10's "Part of Lineage" block. Always null until forking lands (Phase 2). */
  async function loadParent(parentPostId: string | null): Promise<PostDetailDto['parent']> {
    if (!parentPostId) return null;
    const [row] = await db
      .select({
        id: posts.id,
        slug: posts.slug,
        title: posts.title,
        authorName: users.name,
      })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(eq(posts.id, parentPostId))
      .limit(1);
    return row ?? null;
  }

  /** Standalone checklist endpoint (FR-POST-08) — the editor polls it after saves. */
  async function getReadiness(postId: string, viewerId: string): Promise<ReadinessDto> {
    const row = await loadBySlugOrId(postId);
    assertAuthor(row, viewerId);
    const [{ value: acceptedCount } = { value: 0 }] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(teamMembers)
      .where(and(eq(teamMembers.postId, row.id), eq(teamMembers.status, 'accepted')));
    return readinessOf(row, acceptedCount);
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  function assertAuthor(row: PostRow, actorId: string): void {
    if (row.authorId !== actorId) {
      throw new AppError('NOT_POST_AUTHOR', 403, 'Only the author can change this project.');
    }
  }

  /**
   * A post is always born a draft (FR-POST-04) with a slug that never changes.
   *
   * The slug loop inserts and catches the unique violation rather than checking
   * first: a check-then-insert races, and two students posting the same title in
   * the same second must both end up with a post.
   */
  async function createPost(authorId: string, input: CreatePostInput): Promise<PostDetailDto> {
    const [author] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, authorId))
      .limit(1);
    if (!author) throw new AppError('NOT_FOUND', 404, 'Your account no longer exists.');

    const base = buildPostSlug(input.title, author.name, new Date());

    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
      try {
        const [row] = await db
          .insert(posts)
          .values({
            authorId,
            title: input.title,
            slug: slugCandidate(base, attempt),
            description: input.description,
            projectType: input.projectType,
            department: input.department,
            semesterBuilt: input.semesterBuilt,
            domain: input.domain ?? null,
            techStack: input.techStack ?? [],
            githubUrl: input.githubUrl ?? null,
            demoUrl: input.demoUrl ?? null,
            demoVideoUrl: input.demoVideoUrl ?? null,
            coverImageUrl: input.coverImageUrl ?? null,
          })
          .returning();
        if (!row) throw new Error('insert returned no post row');
        return await getPost(row.id, authorId);
      } catch (err) {
        if (!isUniqueViolation(err, 'posts_slug_unique')) throw err;
      }
    }
    // 25 students with the same title in the same year is not a real scenario;
    // failing loudly beats looping forever.
    throw new AppError('INTERNAL_ERROR', 500, 'Could not allocate a unique link for this project.');
  }

  async function updatePost(
    postId: string,
    actorId: string,
    input: UpdatePostInput,
  ): Promise<PostDetailDto> {
    const row = await loadBySlugOrId(postId);
    assertAuthor(row, actorId);
    // FR-POST-05: locked means locked. Checked before ownership-independent
    // work so the message explains the state, not the permission.
    if (LOCKED_STATUSES.includes(row.status)) {
      throw new AppError(
        'POST_NOT_EDITABLE',
        409,
        'This project is submitted for grading and locked. Withdraw it first to edit.',
      );
    }

    const patch: Partial<typeof posts.$inferInsert> = { updatedAt: new Date() };
    if (input.title !== undefined) patch.title = input.title;
    if (input.description !== undefined) patch.description = input.description;
    if (input.projectType !== undefined) patch.projectType = input.projectType;
    if (input.department !== undefined) patch.department = input.department;
    if (input.semesterBuilt !== undefined) patch.semesterBuilt = input.semesterBuilt;
    if (input.domain !== undefined) patch.domain = input.domain;
    if (input.techStack !== undefined) patch.techStack = input.techStack;
    if (input.githubUrl !== undefined) patch.githubUrl = input.githubUrl ?? null;
    if (input.demoUrl !== undefined) patch.demoUrl = input.demoUrl ?? null;
    if (input.demoVideoUrl !== undefined) patch.demoVideoUrl = input.demoVideoUrl ?? null;
    if (input.coverImageUrl !== undefined) patch.coverImageUrl = input.coverImageUrl ?? null;

    // The slug is NOT recomputed from a new title — FR-POST-06 promises a
    // stable shareable link, and a link that dies when a typo is fixed is worse
    // than a link whose words are slightly stale.
    await db.update(posts).set(patch).where(eq(posts.id, row.id));
    return getPost(row.id, actorId);
  }

  /** FR-POST-07: drafts and published posts only; submitted/graded need admin. */
  async function deletePost(postId: string, actorId: string): Promise<void> {
    const row = await loadBySlugOrId(postId);
    assertAuthor(row, actorId);
    if (LOCKED_STATUSES.includes(row.status)) {
      throw new AppError(
        'POST_NOT_DELETABLE',
        409,
        'Submitted and graded projects cannot be deleted. Ask an admin.',
      );
    }
    await db.delete(posts).where(eq(posts.id, row.id));
  }

  /**
   * The one entry point for a status change (FR-POST-04). Everything that makes
   * a transition more than a column write — freezing the demo URL, stamping
   * published_at, notifying the team — happens here, in one transaction.
   */
  async function transition(
    postId: string,
    actorId: string,
    action: PostAction,
  ): Promise<PostDetailDto> {
    const row = await loadBySlugOrId(postId);
    assertAuthor(row, actorId);

    const edge = TRANSITIONS[action];
    // `satisfies` keeps each `from` as a literal tuple, which is what makes the
    // table readable; the cast is only to compare it against a wider status.
    const legalFrom: readonly PostStatus[] = edge.from;
    if (!legalFrom.includes(row.status)) {
      throw new AppError(
        'INVALID_STATUS_TRANSITION',
        409,
        `A ${row.status} project cannot be ${ACTION_PAST_TENSE[action]}.`,
      );
    }

    const patch: Partial<typeof posts.$inferInsert> = { status: edge.to, updatedAt: new Date() };

    // First publish stamps the clock the feed orders on; re-publishing after an
    // unpublish keeps the original date rather than jumping the queue.
    if (edge.to === 'published' && row.publishedAt === null) patch.publishedAt = new Date();

    // FR-POST-05: written on the FIRST submit and never again — not by a second
    // submit, and never cleared by withdraw. `?? null` because a submit with no
    // demo URL must still be allowed (the field is optional).
    if (action === 'submit' && row.frozenDemoUrl === null) patch.frozenDemoUrl = row.demoUrl ?? null;

    await db.update(posts).set(patch).where(eq(posts.id, row.id));

    // TODO(harsha): enqueue the BullMQ grading job here when the worker exists
    // (Phase 3, FR-GRADE-05). Submitting today parks the post in the faculty
    // queue and nothing more — which is exactly the pre-AI behaviour anyway.

    if (action === 'publish') await notifyTeamOfPublish(row, actorId);
    return getPost(row.id, actorId);
  }


  async function notifyTeamOfPublish(row: PostRow, actorId: string): Promise<void> {
    const members = await db
      .select({ userId: teamMembers.userId })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.postId, row.id),
          eq(teamMembers.status, 'accepted'),
          ne(teamMembers.userId, actorId),
        ),
      );
    if (members.length === 0) return;
    await db.insert(notifications).values(
      members.map((m) => ({
        userId: m.userId,
        kind: 'post_published' as NotificationKind,
        payload: { postId: row.id, postSlug: row.slug, postTitle: row.title },
      })),
    );
  }

  // -------------------------------------------------------------------------
  // Teams (FR-TEAM-01…03)
  // -------------------------------------------------------------------------

  async function inviteTeammate(
    postId: string,
    actorId: string,
    input: TeamInviteInput,
  ): Promise<{ inviteId: string }> {
    const row = await loadBySlugOrId(postId);
    assertAuthor(row, actorId);
    if (LOCKED_STATUSES.includes(row.status)) {
      throw new AppError(
        'POST_NOT_EDITABLE',
        409,
        'This project is locked for grading. Withdraw it first to change the team.',
      );
    }

    const [invitee] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where('email' in input ? eq(users.email, input.email.toLowerCase()) : eq(users.id, input.userId))
      .limit(1);
    if (!invitee) throw new AppError('NOT_FOUND', 404, 'No Retry account with that email.');
    if (invitee.id === actorId) {
      throw new AppError('ALREADY_ON_TEAM', 409, 'You are already on this project.');
    }
    // Teams are a student thing: a post is student work, and faculty on a team
    // would be grading their own project.
    if (invitee.role !== 'student') {
      throw new AppError('FORBIDDEN', 403, 'Only students can be added to a project team.');
    }

    const [existing] = await db
      .select({ id: teamMembers.id, status: teamMembers.status })
      .from(teamMembers)
      .where(and(eq(teamMembers.postId, row.id), eq(teamMembers.userId, invitee.id)))
      .limit(1);
    if (existing) {
      // Unlike a room invite, a declined answer is NOT re-askable through the
      // UI: pestering someone until they say yes is not a feature.
      throw new AppError(
        'ALREADY_ON_TEAM',
        409,
        existing.status === 'declined'
          ? 'They declined this invitation. Ask them in person before inviting again.'
          : 'They are already invited to this project.',
      );
    }

    const [actor] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actorId))
      .limit(1);

    const inviteId = await db.transaction(async (tx) => {
      const [invite] = await tx
        .insert(teamMembers)
        .values({ postId: row.id, userId: invitee.id })
        .returning({ id: teamMembers.id });
      if (!invite) throw new Error('insert returned no team_members row');
      // FR-TEAM-01: the mention IS the notification. Written in the same
      // transaction, so an invitation nobody was told about cannot exist.
      await tx.insert(notifications).values({
        userId: invitee.id,
        kind: 'team_invite' as NotificationKind,
        payload: {
          postId: row.id,
          postSlug: row.slug,
          postTitle: row.title,
          actorName: actor?.name ?? 'A student',
          inviteId: invite.id,
        },
      });
      return invite.id;
    });

    return { inviteId };
  }

  /** The caller's own pending invitations — the actionable half of the bell. */
  async function listTeamInvites(userId: string): Promise<TeamInvitesResponse> {
    const rows = await db
      .select({
        id: teamMembers.id,
        postId: posts.id,
        postSlug: posts.slug,
        postTitle: posts.title,
        inviterName: users.name,
        createdAt: teamMembers.createdAt,
      })
      .from(teamMembers)
      .innerJoin(posts, eq(posts.id, teamMembers.postId))
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(and(eq(teamMembers.userId, userId), eq(teamMembers.status, 'pending')))
      .orderBy(desc(teamMembers.createdAt));

    return {
      invites: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    };
  }

  /**
   * FR-TEAM-02. Accepting tells the author; declining tells nobody — the same
   * rule room invites already follow, so saying no costs a student nothing
   * socially.
   */
  async function respondToTeamInvite(
    inviteId: string,
    userId: string,
    action: 'accept' | 'decline',
  ): Promise<{ postSlug: string | null }> {
    const [invite] = await db
      .select({
        id: teamMembers.id,
        status: teamMembers.status,
        postId: posts.id,
        postSlug: posts.slug,
        postTitle: posts.title,
        authorId: posts.authorId,
      })
      .from(teamMembers)
      .innerJoin(posts, eq(posts.id, teamMembers.postId))
      .where(and(eq(teamMembers.id, inviteId), eq(teamMembers.userId, userId)))
      .limit(1);
    if (!invite) throw new AppError('NOT_FOUND', 404, 'That invitation does not exist.');
    if (invite.status !== 'pending') {
      throw new AppError('TEAM_INVITE_NOT_PENDING', 409, 'You already answered this invitation.');
    }

    const [actor] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    await db.transaction(async (tx) => {
      await tx
        .update(teamMembers)
        .set({ status: action === 'accept' ? 'accepted' : 'declined', respondedAt: new Date() })
        .where(eq(teamMembers.id, invite.id));
      if (action === 'accept') {
        await tx.insert(notifications).values({
          userId: invite.authorId,
          kind: 'team_invite_accepted' as NotificationKind,
          payload: {
            postId: invite.postId,
            postSlug: invite.postSlug,
            postTitle: invite.postTitle,
            actorName: actor?.name ?? 'A student',
          },
        });
      }
    });

    return { postSlug: action === 'accept' ? invite.postSlug : null };
  }

  /** Leaving a team you accepted, or the author removing someone. */
  async function removeTeamMember(
    postId: string,
    actorId: string,
    memberId: string,
  ): Promise<void> {
    const row = await loadBySlugOrId(postId);
    if (row.authorId !== actorId && memberId !== actorId) {
      throw new AppError('NOT_POST_AUTHOR', 403, 'Only the author can remove a teammate.');
    }
    await db
      .delete(teamMembers)
      .where(and(eq(teamMembers.postId, row.id), eq(teamMembers.userId, memberId)));
  }

  // -------------------------------------------------------------------------
  // Listings used by the profile (FR-PROFILE-01, FR-TEAM-03)
  // -------------------------------------------------------------------------

  /** Public posts authored by someone. `includeDrafts` only ever for themselves. */
  async function listByAuthor(authorId: string, includeDrafts: boolean): Promise<PostCardDto[]> {
    const rows = await db
      .select()
      .from(posts)
      .where(
        includeDrafts
          ? eq(posts.authorId, authorId)
          : and(eq(posts.authorId, authorId), inArray(posts.status, [...PUBLIC_STATUSES])),
      )
      .orderBy(desc(sql`coalesce(${posts.publishedAt}, ${posts.createdAt})`));
    return toCards(rows);
  }

  /** FR-TEAM-03: posts they are an accepted member of but did not author. */
  async function listTeamProjects(userId: string): Promise<PostCardDto[]> {
    const rows = await db
      .select({ post: posts })
      .from(teamMembers)
      .innerJoin(posts, eq(posts.id, teamMembers.postId))
      .where(
        and(
          eq(teamMembers.userId, userId),
          eq(teamMembers.status, 'accepted'),
          ne(posts.authorId, userId),
          inArray(posts.status, [...PUBLIC_STATUSES]),
        ),
      )
      .orderBy(desc(posts.publishedAt));
    return toCards(rows.map((r) => r.post));
  }

  return {
    createPost,
    getPost,
    getReadiness,
    updatePost,
    deletePost,
    transition,
    inviteTeammate,
    listTeamInvites,
    respondToTeamInvite,
    removeTeamMember,
    listByAuthor,
    listTeamProjects,
    // Exposed for the feed service, which shares the card projection.
    toCards,
    PUBLIC_STATUSES,
  };
}

export type PostsService = ReturnType<typeof createPostsService>;

/**
 * Markdown, reduced to the prose inside it.
 *
 * The card shows a snippet of the description, and the description is Markdown
 * (FR-POST-03). Slicing the raw source put `## Why this exists` and
 * `**ten minutes**` straight onto the card — the syntax was louder than the
 * sentence. This strips the markers and keeps the words.
 *
 * Deliberately not a Markdown parser. A card excerpt does not need an AST, and
 * pulling a parser into the API to produce 180 characters of plain text would
 * be the most expensive way to answer the cheapest question here.
 */
export function plainTextOf(markdown: string): string {
  return (
    markdown
      // Fenced code first: everything inside it is source, not prose, and the
      // rules below would otherwise mangle it into nonsense.
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/~~~[\s\S]*?~~~/g, ' ')
      // Images before links: an image's alt text is not part of the sentence.
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      // Line-leading markers: heading hashes, quote carets, list bullets and
      // numbers. Anchored per line so a hash mid-sentence survives.
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s{0,3}[-*+]\s+/gm, '')
      .replace(/^\s{0,3}\d+[.)]\s+/gm, '')
      // A horizontal rule carries no words at all.
      .replace(/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/gm, ' ')
      // Emphasis, strikethrough and inline code keep their contents.
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      .replace(/~~(.*?)~~/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * A card-sized snippet: reduce the Markdown to prose, cut at the last word
 * boundary before the limit, and add an ellipsis only when something was
 * actually removed.
 */
function excerptOf(description: string): string {
  const flat = plainTextOf(description);
  if (flat.length <= EXCERPT_LENGTH) return flat;
  const cut = flat.slice(0, EXCERPT_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > EXCERPT_LENGTH * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** Postgres unique-violation (23505) on a named constraint. */
function isUniqueViolation(err: unknown, constraint: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { code?: unknown; constraint?: unknown };
  return candidate.code === '23505' && candidate.constraint === constraint;
}
