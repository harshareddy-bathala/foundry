// The notification feed is shared by every domain — rooms wrote it first, posts
// and teams write to it now, grading and the Idea Hub will later. `kind` is
// text in the database precisely so a new one costs no migration; this union is
// the contract instead (DATABASE.md §2, notifications).

export const NOTIFICATION_KINDS = [
  // Rooms (R3)
  'room_invite',
  'room_invite_accepted',
  'room_member_removed',
  'room_deleted',
  'room_ownership_transferred',
  // Posts & teams (Phase 1)
  'team_invite',
  'team_invite_accepted',
  'post_published',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type NotificationDto = {
  id: string;
  kind: NotificationKind;
  /** Kind-specific. The bell reads whichever of these the kind sets. */
  payload: {
    roomId?: string;
    roomName?: string;
    actorName?: string;
    inviteId?: string;
    postId?: string;
    postSlug?: string;
    postTitle?: string;
  };
  readAt: string | null;
  createdAt: string;
};

export type NotificationsResponse = {
  notifications: NotificationDto[];
  unreadCount: number;
};
