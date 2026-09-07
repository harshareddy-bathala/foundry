import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  notifications,
  posts,
  saves,
  teamMembers,
  upvotes,
  users,
  selectAncestors,
  selectDescendants,
  type Db,
  type LineageRow,
  type PostRow,
  type NotificationKind,
} from '@retry/db';
import type {
  CreatePostInput,
  ForkPostInput,
  LineageDto,
  LineageNodeDto,
  PostCardDto,
  PostDetailDto,
  PostStatus,
  PostTeamMemberDto,
  ReadinessDto,
  TeamInviteInput,
  TeamInvitesResponse,
  UpdatePostInput,
} from '@retry/types';
import { EXCERPT_LENGTH, FORK_TITLE_SUFFIX, MAX_TITLE_LENGTH, MIN_DESCRIPTION_LENGTH } from '@retry/types';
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

  /** Which of these posts the viewer has upvoted and saved — two queries per page, not per card. */
  type ViewerState = { upvoted: ReadonlySet<string>; saved: ReadonlySet<string> };
  const NO_VIEWER_STATE: ViewerState = { upvoted: new Set(), saved: new Set() };

  async function viewerStateOf(postIds: string[], viewerId: string): Promise<ViewerState> {
    if (postIds.length === 0) return NO_VIEWER_STATE;
    const [upvoted, saved] = await Promise.all([
      db
        .select({ postId: upvotes.postId })
        .from(upvotes)
        .where(and(eq(upvotes.userId, viewerId), inArray(upvotes.postId, postIds))),
      db
        .select({ postId: saves.postId })
        .from(saves)
        .where(and(eq(saves.userId, viewerId), inArray(saves.postId, postIds))),
    ]);
    return {
      upvoted: new Set(upvoted.map((r) => r.postId)),
      saved: new Set(saved.map((r) => r.postId)),
    };
  }

  /**
   * Rows → card DTOs, with authors, accepted team members and the viewer's own
   * upvote/save state fetched once for the whole page rather than once per
   * post. The feed renders 20 cards; the N+1 version is 81 round trips.
   */
  async function toCards(rows: PostRow[], viewerId: string): Promise<PostCardDto[]> {
    if (rows.length === 0) return [];
    const authorIds = [...new Set(rows.map((r) => r.authorId))];
    const postIds = rows.map((r) => r.id);

    const [authorRows, teamRows, viewer] = await Promise.all([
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
      viewerStateOf(postIds, viewerId),
    ]);

    const authorsById = new Map<string, AuthorRow>(authorRows.map((a) => [a.id, a]));
    const teamByPost = new Map<string, PostTeamMemberDto[]>();
    for (const row of teamRows) {
      const list = teamByPost.get(row.postId) ?? [];
      list.push({ userId: row.userId, name: row.name, avatarUrl: row.avatarUrl });
      teamByPost.set(row.postId, list);
    }

    return rows.map((row) =>
      toCard(row, authorsById.get(row.authorId), teamByPost.get(row.id), viewer),
    );
  }

  function toCard(
    row: PostRow,
    author: AuthorRow | undefined,
    team: PostTeamMemberDto[] | undefined,
    viewer: ViewerState,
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
      viewerHasUpvoted: viewer.upvoted.has(row.id),
      viewerHasSaved: viewer.saved.has(row.id),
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
   * The one visibility rule, in one place: a post that has never been published
   * belongs to its author and its accepted team. **404, not 403** — a stranger
   * should not learn that the slug exists.
   *
   * Everything that reads a post through another door (comments, upvotes,
   * saves, lineage) calls this rather than restating the rule, because a second
   * copy of "who may see this" is a second copy that can drift.
   */
  async function loadVisiblePost(slugOrId: string, viewerId: string): Promise<PostRow> {
    const row = await loadBySlugOrId(slugOrId);
    if (PUBLIC_STATUSES.includes(row.status) || row.authorId === viewerId) return row;
    const [member] = await db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.postId, row.id),
          eq(teamMembers.userId, viewerId),
          eq(teamMembers.status, 'accepted'),
        ),
      )
      .limit(1);
    if (!member) throw new AppError('NOT_FOUND', 404, 'That project does not exist.');
    return row;
  }

  /**
   * Detail view (FR-POST-10). `viewerId` decides three things: whether a draft
   * is visible at all, whether the readiness checklist is attached, and whether
   * pending invitations are listed (FR-TEAM-02 keeps those private).
   */
  async function getPost(slugOrId: string, viewerId: string): Promise<PostDetailDto> {
    const row = await loadVisiblePost(slugOrId, viewerId);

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

    const [parent, viewer] = await Promise.all([
      loadParent(row.parentPostId),
      viewerStateOf([row.id], viewerId),
    ]);

    return {
      ...toCard(
        row,
        author,
        accepted.map((t) => ({ userId: t.userId, name: t.name, avatarUrl: t.avatarUrl })),
        viewer,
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

  /** FR-POST-10's "Part of Lineage" block, and FR-LINEAGE-07's attribution link. */
  async function loadParent(parentPostId: string | null): Promise<PostDetailDto['parent']> {
    if (!parentPostId) return null;
    const [row] = await db
      .select({
        id: posts.id,
        slug: posts.slug,
        title: posts.title,
        authorName: users.name,
        department: posts.department,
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
    // A deleted fork stops counting. Same transaction, because a counter that
    // survives the row it counted is a number nobody can explain later.
    await db.transaction(async (tx) => {
      await tx.delete(posts).where(eq(posts.id, row.id));
      if (row.parentPostId && PUBLIC_STATUSES.includes(row.status)) {
        await adjustForkCount(tx, row.parentPostId, -1);
      }
    });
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

    // FR-LINEAGE-07's counter counts *visible* forks. A fork nobody can open
    // yet is not a fork of record, so the count follows the post in and out of
    // the public statuses rather than being stamped once at creation — publish
    // adds, unpublish and withdraw remove, submit changes nothing.
    const wasVisible = PUBLIC_STATUSES.includes(row.status);
    const isVisible = PUBLIC_STATUSES.includes(edge.to);

    await db.transaction(async (tx) => {
      await tx.update(posts).set(patch).where(eq(posts.id, row.id));
      if (row.parentPostId && wasVisible !== isVisible) {
        await adjustForkCount(tx, row.parentPostId, isVisible ? 1 : -1);
      }
    });

    // TODO(harsha): enqueue the BullMQ grading job here when the worker exists
    // (Phase 3, FR-GRADE-05). Submitting today parks the post in the faculty
    // queue and nothing more — which is exactly the pre-AI behaviour anyway.

    if (action === 'publish') await notifyTeamOfPublish(row, actorId);
    return getPost(row.id, actorId);
  }


  /**
   * The parent's visible-fork counter, moved inside whatever transaction the
   * caller is already in. Written as an expression rather than read-then-write:
   * two students forking the same project at the same moment both count.
   */
  type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

  async function adjustForkCount(tx: Tx, parentPostId: string, delta: number): Promise<void> {
    await tx
      .update(posts)
      .set({ forkCount: sql`greatest(${posts.forkCount} + ${delta}, 0)` })
      .where(eq(posts.id, parentPostId));
  }

  // -------------------------------------------------------------------------
  // Lineage (FR-LINEAGE-01…07)
  // -------------------------------------------------------------------------

  /**
   * FR-LINEAGE-01/02. A fork is a new draft with a parent, a rationale, and
   * nothing borrowed that would be a lie in someone else's name.
   *
   * Inherited: title (suffixed), project type, tech stack, domain — the things
   * FR-LINEAGE-02 lists as "so they do not retype it", all still editable.
   *
   * NOT inherited: the GitHub and demo links, which point at the parent's work,
   * and the cover image, which is the parent's picture. A new post carrying
   * someone else's repository link is a mis-attribution the student never made.
   *
   * NOT inherited either: the department, which FR-LINEAGE-02 does name.
   * Prefilling the parent's department would make a Mechanical student's fork
   * appear in the Computer Science filter, and would make FR-LINEAGE-06 —
   * cross-department forks, surfaced in interdepartmental discovery —
   * unreachable, because no fork would ever cross a department. The forker's
   * own department is the default, and the field stays editable.
   */
  async function forkPost(
    parentSlugOrId: string,
    actorId: string,
    input: ForkPostInput,
  ): Promise<PostDetailDto> {
    // Visibility first, then forkability. The other order tells a stranger
    // that an unpublished post exists by answering 409 instead of 404.
    const parent = await loadVisiblePost(parentSlugOrId, actorId);

    // "Any published project post" (FR-LINEAGE-01). Having passed the check
    // above, this only ever fires for someone who can already see the draft —
    // its author or its team — who is told why rather than shown a 404.
    if (!PUBLIC_STATUSES.includes(parent.status)) {
      throw new AppError(
        'POST_NOT_FORKABLE',
        409,
        'Only a published project can be forked.',
      );
    }

    const [forker] = await db
      .select({ name: users.name, department: users.department, semester: users.semester })
      .from(users)
      .where(eq(users.id, actorId))
      .limit(1);
    if (!forker) throw new AppError('NOT_FOUND', 404, 'Your account no longer exists.');

    const [parentAuthor] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, parent.authorId))
      .limit(1);

    const title = forkTitle(parent.title);
    const base = buildPostSlug(title, forker.name, new Date());
    const description = forkDescription(
      parent.title,
      parentAuthor?.name ?? 'another student',
      input.rationale,
    );

    for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
      try {
        const created = await db.transaction(async (tx) => {
          const [row] = await tx
            .insert(posts)
            .values({
              authorId: actorId,
              title,
              slug: slugCandidate(base, attempt),
              description,
              projectType: parent.projectType,
              // The forker's own, falling back to the parent's only when the
              // account never finished onboarding.
              department: forker.department ?? parent.department,
              semesterBuilt: forker.semester ?? parent.semesterBuilt,
              domain: parent.domain,
              techStack: parent.techStack,
              parentPostId: parent.id,
              forkRationale: input.rationale,
            })
            .returning();
          if (!row) throw new Error('insert returned no post row');

          // The parent's author hears about it now, not when the fork is
          // published: the interesting news is that someone picked the work up
          // (FR-NOTIF-01). Same transaction — a fork nobody was told about is
          // the thing this notification exists to prevent.
          if (parent.authorId !== actorId) {
            await tx.insert(notifications).values({
              userId: parent.authorId,
              kind: 'post_forked' satisfies NotificationKind,
              payload: {
                postId: parent.id,
                postSlug: parent.slug,
                postTitle: parent.title,
                actorName: forker.name,
                forkId: row.id,
              },
            });
          }
          return row;
        });
        return await getPost(created.id, actorId);
      } catch (err) {
        if (!isUniqueViolation(err, 'posts_slug_unique')) throw err;
      }
    }
    throw new AppError('INTERNAL_ERROR', 500, 'Could not allocate a unique link for this fork.');
  }

  /**
   * FR-LINEAGE-04. Ancestors up, descendants down, both with depth.
   *
   * Unpublished relatives are dropped unless the viewer wrote them: an
   * abandoned draft fork of your project is not part of the public record, and
   * its title alone can say more than its author meant to publish. A gap in the
   * depth numbers is the honest way to show that something is there.
   */
  async function getLineage(slugOrId: string, viewerId: string): Promise<LineageDto> {
    const row = await loadVisiblePost(slugOrId, viewerId);

    const [ancestors, descendants] = await Promise.all([
      selectAncestors(db, row.id),
      selectDescendants(db, row.id),
    ]);

    const visible = (node: LineageRow): boolean =>
      PUBLIC_STATUSES.includes(node.status) || node.author_id === viewerId;

    const [self] = await db
      .select({
        id: posts.id,
        slug: posts.slug,
        title: posts.title,
        authorId: posts.authorId,
        authorName: users.name,
        department: posts.department,
        projectType: posts.projectType,
        status: posts.status,
        parentPostId: posts.parentPostId,
        forkCount: posts.forkCount,
        upvoteCount: posts.upvoteCount,
        publishedAt: posts.publishedAt,
      })
      .from(posts)
      .innerJoin(users, eq(users.id, posts.authorId))
      .where(eq(posts.id, row.id))
      .limit(1);
    if (!self) throw new AppError('NOT_FOUND', 404, 'That project does not exist.');

    const visibleAncestors = ancestors.filter(visible).map(toLineageNode);
    const visibleDescendants = descendants.filter(visible).map(toLineageNode);

    return {
      self: { ...self, depth: 0, publishedAt: self.publishedAt?.toISOString() ?? null },
      ancestors: visibleAncestors,
      descendants: visibleDescendants,
      relativeCount: visibleAncestors.length + visibleDescendants.length,
    };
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
  async function listByAuthor(
    authorId: string,
    includeDrafts: boolean,
    viewerId: string,
  ): Promise<PostCardDto[]> {
    const rows = await db
      .select()
      .from(posts)
      .where(
        includeDrafts
          ? eq(posts.authorId, authorId)
          : and(eq(posts.authorId, authorId), inArray(posts.status, [...PUBLIC_STATUSES])),
      )
      .orderBy(desc(sql`coalesce(${posts.publishedAt}, ${posts.createdAt})`));
    return toCards(rows, viewerId);
  }

  /** FR-TEAM-03: posts they are an accepted member of but did not author. */
  async function listTeamProjects(userId: string, viewerId: string): Promise<PostCardDto[]> {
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
    return toCards(rows.map((r) => r.post), viewerId);
  }

  return {
    createPost,
    getPost,
    getReadiness,
    updatePost,
    deletePost,
    transition,
    forkPost,
    getLineage,
    inviteTeammate,
    listTeamInvites,
    respondToTeamInvite,
    removeTeamMember,
    listByAuthor,
    listTeamProjects,
    // Exposed for the feed and social services, which share the card
    // projection and the visibility rule rather than copying either.
    toCards,
    loadVisiblePost,
    PUBLIC_STATUSES,
  };
}

export type PostsService = ReturnType<typeof createPostsService>;

/**
 * FR-LINEAGE-02's " — fork" suffix, kept inside the 80-character title limit
 * the editor enforces. A title that arrives one character over its own maximum
 * greets the student with a validation error on a form they have not touched.
 */
export function forkTitle(parentTitle: string): string {
  const suffixed = `${parentTitle}${FORK_TITLE_SUFFIX}`;
  if (suffixed.length <= MAX_TITLE_LENGTH) return suffixed;
  const room = MAX_TITLE_LENGTH - FORK_TITLE_SUFFIX.length;
  return `${parentTitle.slice(0, room).trimEnd()}${FORK_TITLE_SUFFIX}`;
}

/**
 * The starting description of a fork.
 *
 * Not the parent's description. Copying someone else's writeup into a new post
 * under a new name is the exact thing an archive with lineage exists to stop —
 * and a student who never edits it has published a plagiarised page by
 * accident. What goes in instead is the student's own stated intent (already
 * at least fifty characters, FR-LINEAGE-01) plus an attribution line, which
 * clears the 100-character floor honestly and leaves the page half-written on
 * purpose.
 */
export function forkDescription(
  parentTitle: string,
  parentAuthor: string,
  rationale: string,
): string {
  return [
    `> Forked from **${parentTitle}** by ${parentAuthor}.`,
    '',
    // The rationale as a plain paragraph, with no heading above it. The card's
    // excerpt strips Markdown, and a heading there becomes a stray fragment
    // welded to the next sentence: "Why I forked it I want to replace…".
    rationale,
    '',
    '## What I changed',
    '',
    '_Write this as you go._',
    '',
  ].join('\n');
}

/** A raw lineage row (snake_case, straight from the CTE) as the wire DTO. */
function toLineageNode(row: LineageRow): LineageNodeDto {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    authorId: row.author_id,
    authorName: row.author_name,
    department: row.department,
    projectType: row.project_type,
    status: row.status,
    parentPostId: row.parent_post_id,
    depth: Number(row.depth),
    forkCount: Number(row.fork_count),
    upvoteCount: Number(row.upvote_count),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
  };
}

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
