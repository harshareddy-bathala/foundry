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
  // Social & lineage (Phase 2, FR-NOTIF-01)
  'post_forked',
  'post_comment',
  'post_comment_reply',
  'post_upvote_milestone',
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
    /** The fork a `post_forked` notification is about — its own page to open. */
    forkId?: string;
    /** Deep-links a comment notification to the thread it belongs to. */
    commentId?: string;
    /** Which rung of 10 / 50 / 100 a `post_upvote_milestone` announces. */
    milestone?: number;
  };
  readAt: string | null;
  createdAt: string;
};

export type NotificationsResponse = {
  notifications: NotificationDto[];
  unreadCount: number;
};
