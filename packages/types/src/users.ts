import { z } from 'zod';
import type { Role } from './roles.js';
import type { PostCardDto } from './posts.js';

// Profiles and people-search (FR-PROFILE-01, FR-TEAM-01).

// FR-PROFILE-01 is the profile's own fields; posts arrive alongside. Editing is
// limited to bio and avatar — name, department, batch and semester are set at
// onboarding and changing them would rewrite the attribution on past work.
export const updateProfileSchema = z
  .object({
    bio: z.string().trim().max(280).nullable().optional(),
    avatarUrl: z.string().trim().url().max(2048).or(z.literal('')).nullable().optional(),
  })
  .strict();
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const userSearchQuerySchema = z
  .object({ q: z.string().trim().min(2).max(80) })
  .strict();
export type UserSearchQuery = z.infer<typeof userSearchQuerySchema>;

/** Search hit for the teammate picker. Email is shown because names collide. */
export type UserSearchHitDto = {
  id: string;
  name: string;
  email: string;
  department: string | null;
  avatarUrl: string | null;
};

export type UserSearchResponse = { users: UserSearchHitDto[] };

export type ProfileDto = {
  id: string;
  name: string;
  role: Role;
  department: string | null;
  batchYear: string | null;
  semester: number | null;
  bio: string | null;
  avatarUrl: string | null;
  joinedAt: string;
};

export type ProfileResponse = {
  profile: ProfileDto;
  /** Published (and graded) posts this person authored — public to everyone. */
  posts: PostCardDto[];
  /** FR-TEAM-03: a distinct section for posts they are an accepted member of. */
  teamProjects: PostCardDto[];
  /**
   * Drafts and submissions, returned ONLY when the caller is the profile owner.
   * Empty for everyone else — an unpublished project is nobody else's business.
   */
  drafts: PostCardDto[];
};
