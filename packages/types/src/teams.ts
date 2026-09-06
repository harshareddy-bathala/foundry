import { z } from 'zod';
import type { PostCardDto } from './posts.js';

// FR-TEAM-01…03. A team belongs to a post rather than existing on its own, so
// these shapes live beside the post ones and the service does too.

export const TEAM_STATUSES = ['pending', 'accepted', 'declined'] as const;
export type TeamStatus = (typeof TEAM_STATUSES)[number];

/**
 * Invite by college email or by user id from the picker — the same two
 * addressing modes as room invites (createInviteSchema), and for the same
 * reason: names are ambiguous across 4000+ students, so a name is a search
 * term, never an address.
 */
export const teamInviteSchema = z
  .union([
    z.object({ email: z.string().trim().email().max(200) }).strict(),
    z.object({ userId: z.string().uuid() }).strict(),
  ])
  .describe('team invite target');
export type TeamInviteInput = z.infer<typeof teamInviteSchema>;

export const teamRespondSchema = z.object({ action: z.enum(['accept', 'decline']) }).strict();
export type TeamRespondInput = z.infer<typeof teamRespondSchema>;

/** One row in the caller's own pending-invitation list. */
export type TeamInviteDto = {
  id: string;
  postId: string;
  postSlug: string;
  postTitle: string;
  inviterName: string;
  createdAt: string;
};

export type TeamInvitesResponse = { invites: TeamInviteDto[] };

/** FR-TEAM-03: posts where the caller is an accepted member but not the author. */
export type TeamProjectsResponse = { items: PostCardDto[] };
