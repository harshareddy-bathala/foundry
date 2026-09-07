import { and, eq, ilike, ne, or, sql } from 'drizzle-orm';
import { users, type Db } from '@retry/db';
import type {
  ProfileResponse,
  UpdateProfileInput,
  UserSearchResponse,
} from '@retry/types';
import { AppError } from '../lib/errors.js';
import type { PostsService } from './posts.service.js';

const SEARCH_LIMIT = 10;

export type UsersServiceDeps = { db: Db; postsService: PostsService };

export function createUsersService({ db, postsService }: UsersServiceDeps) {
  /**
   * FR-PROFILE-01. Three lists, and which of them is populated depends entirely
   * on who is asking: `drafts` is the profile owner's alone, because an
   * unpublished project is not yet part of the archive.
   */
  async function getProfile(userId: string, viewerId: string): Promise<ProfileResponse> {
    const [row] = await db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        department: users.department,
        batchYear: users.batchYear,
        semester: users.semester,
        bio: users.bio,
        avatarUrl: users.avatarUrl,
        createdAt: users.createdAt,
        isSuspended: users.isSuspended,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!row || row.isSuspended) {
      throw new AppError('NOT_FOUND', 404, 'That profile does not exist.');
    }

    const isSelf = viewerId === userId;
    const [posts, teamProjects, drafts] = await Promise.all([
      postsService.listByAuthor(userId, false, viewerId),
      postsService.listTeamProjects(userId, viewerId),
      isSelf ? postsService.listByAuthor(userId, true, viewerId) : Promise.resolve([]),
    ]);

    return {
      profile: {
        id: row.id,
        name: row.name,
        role: row.role,
        department: row.department,
        batchYear: row.batchYear,
        semester: row.semester,
        bio: row.bio,
        avatarUrl: row.avatarUrl,
        joinedAt: row.createdAt.toISOString(),
      },
      posts,
      teamProjects,
      // Only the unpublished ones — the published list already carries the rest.
      drafts: drafts.filter((p) => p.status === 'draft'),
    };
  }

  async function updateProfile(userId: string, input: UpdateProfileInput): Promise<void> {
    const patch: { bio?: string | null; avatarUrl?: string | null; updatedAt: Date } = {
      updatedAt: new Date(),
    };
    if (input.bio !== undefined) patch.bio = input.bio;
    // An empty string from a cleared form field means "remove it", not "set to ''".
    if (input.avatarUrl !== undefined) patch.avatarUrl = input.avatarUrl || null;
    await db.update(users).set(patch).where(eq(users.id, userId));
  }

  /**
   * People search for the teammate picker (FR-TEAM-01). Students only: they are
   * the only accounts that can be on a team, and a search that returns faculty
   * only to reject them at invite time wastes the student's time.
   */
  async function searchUsers(query: string, actorId: string): Promise<UserSearchResponse> {
    const pattern = `%${query.replace(/[%_]/g, (m) => `\\${m}`)}%`;
    const rows = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        department: users.department,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(
        and(
          eq(users.role, 'student'),
          eq(users.isSuspended, false),
          ne(users.id, actorId),
          or(ilike(users.name, pattern), ilike(users.email, pattern)),
        ),
      )
      // Exact-ish matches first: someone typing a full email wants that person
      // at the top, not alphabetically wherever they land.
      .orderBy(sql`length(${users.name})`, users.name)
      .limit(SEARCH_LIMIT);
    return { users: rows };
  }

  return { getProfile, updateProfile, searchUsers };
}

export type UsersService = ReturnType<typeof createUsersService>;
