import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowBigUp,
  Bell,
  Crown,
  DoorOpen,
  GitFork,
  LogOut,
  MessageSquare,
  Reply,
  Send,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InvitesResponse,
  NotificationDto,
  NotificationsResponse,
  TeamInvitesResponse,
} from '@retry/types';
import { api } from '../lib/api.js';
import { formatWhen } from '../lib/when.js';
import { SkeletonList } from './ui/states.js';

// Notification bell (FR-ROOM-04). Two lists in one panel: invites you can act
// on, and things that have already happened. Polling at a minute is plenty —
// an invite is not a real-time event, and 4000 students on a WebSocket for
// this would be an absurd trade.
const POLL_MS = 60_000;

const NOTIFICATION_TEXT: Record<NotificationDto['kind'], (n: NotificationDto) => string> = {
  room_invite: (n) => `${n.payload.actorName ?? 'Someone'} invited you to ${n.payload.roomName ?? 'a room'}`,
  room_invite_accepted: (n) =>
    `${n.payload.actorName ?? 'Someone'} joined ${n.payload.roomName ?? 'your room'}`,
  room_member_removed: (n) => `You were removed from ${n.payload.roomName ?? 'a room'}`,
  room_deleted: (n) => `${n.payload.roomName ?? 'A room'} was deleted`,
  room_ownership_transferred: (n) => `You now own ${n.payload.roomName ?? 'a room'}`,
  team_invite: (n) =>
    `${n.payload.actorName ?? 'Someone'} added you to ${n.payload.postTitle ?? 'a project'}`,
  team_invite_accepted: (n) =>
    `${n.payload.actorName ?? 'Someone'} joined ${n.payload.postTitle ?? 'your project'}`,
  post_published: (n) => `${n.payload.postTitle ?? 'A project'} you are on was published`,
  post_forked: (n) =>
    `${n.payload.actorName ?? 'Someone'} forked ${n.payload.postTitle ?? 'your project'}`,
  post_comment: (n) =>
    `${n.payload.actorName ?? 'Someone'} commented on ${n.payload.postTitle ?? 'your project'}`,
  post_comment_reply: (n) =>
    `${n.payload.actorName ?? 'Someone'} replied to your comment on ${n.payload.postTitle ?? 'a project'}`,
  // The number is the news here, so it leads.
  post_upvote_milestone: (n) =>
    `${n.payload.postTitle ?? 'Your project'} reached ${n.payload.milestone ?? 'a milestone'} upvotes`,
};

/**
 * An icon per kind, in a tinted circle — the design's anatomy, and it earns its
 * pixels: a column of identical sentences is a column you read one line at a
 * time, whereas "someone joined" and "something was deleted" are two shapes you
 * can tell apart before reading either.
 */
const NOTIFICATION_ICON: Record<
  NotificationDto['kind'],
  { icon: ReactNode; tone: 'accent' | 'success' | 'danger' }
> = {
  room_invite: { icon: <DoorOpen size={14} aria-hidden />, tone: 'accent' },
  room_invite_accepted: { icon: <Users size={14} aria-hidden />, tone: 'success' },
  room_member_removed: { icon: <LogOut size={14} aria-hidden />, tone: 'danger' },
  room_deleted: { icon: <Trash2 size={14} aria-hidden />, tone: 'danger' },
  // Crown, not the fork glyph it used to borrow: a fork is now a real thing
  // that happens to a post, and two kinds sharing an icon undoes the point.
  room_ownership_transferred: { icon: <Crown size={14} aria-hidden />, tone: 'accent' },
  team_invite: { icon: <UserPlus size={14} aria-hidden />, tone: 'accent' },
  team_invite_accepted: { icon: <Users size={14} aria-hidden />, tone: 'success' },
  post_published: { icon: <Send size={14} aria-hidden />, tone: 'success' },
  post_forked: { icon: <GitFork size={14} aria-hidden />, tone: 'accent' },
  post_comment: { icon: <MessageSquare size={14} aria-hidden />, tone: 'accent' },
  post_comment_reply: { icon: <Reply size={14} aria-hidden />, tone: 'accent' },
  post_upvote_milestone: { icon: <ArrowBigUp size={14} aria-hidden />, tone: 'success' },
};

/**
 * Where a notification takes you.
 *
 * Every kind here is *about* something with a page, and a line of news you
 * cannot follow is a line that makes the reader go and find it themselves.
 * `null` means the thing is gone — a deleted room has no page left — and that
 * row stays plain text rather than becoming a link to a 404.
 */
function hrefFor(n: NotificationDto): string | null {
  switch (n.kind) {
    case 'room_invite':
    case 'room_invite_accepted':
    case 'room_ownership_transferred':
      return n.payload.roomId ? `/rooms/${n.payload.roomId}` : null;
    case 'room_member_removed':
    case 'room_deleted':
      return null;
    // The interesting thing about being forked is the fork, not your own post.
    // The detail route resolves an id as happily as a slug.
    case 'post_forked':
      return n.payload.forkId ? `/posts/${n.payload.forkId}` : null;
    case 'post_comment':
    case 'post_comment_reply':
      return n.payload.postSlug ? `/posts/${n.payload.postSlug}#comments` : null;
    default:
      return n.payload.postSlug ? `/posts/${n.payload.postSlug}` : null;
  }
}

const ICON_TONE = {
  accent: 'bg-accent-tint text-accent',
  success: 'bg-success-tint text-success',
  danger: 'bg-danger-tint text-danger',
} as const;

function KindIcon({ kind }: { kind: NotificationDto['kind'] }) {
  const spec = NOTIFICATION_ICON[kind];
  return (
    <span
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-pill ${ICON_TONE[spec.tone]}`}
    >
      {spec.icon}
    </span>
  );
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const invites = useQuery({
    queryKey: ['invites'],
    queryFn: () => api.get<InvitesResponse>('/invites'),
    refetchInterval: POLL_MS,
  });
  const feed = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<NotificationsResponse>('/notifications'),
    refetchInterval: POLL_MS,
  });
  // Team invitations are actionable in exactly the way room invitations are, so
  // they sit in the same half of the panel rather than in a second widget.
  const teamInvites = useQuery({
    queryKey: ['team-invites'],
    queryFn: () => api.get<TeamInvitesResponse>('/team-invites'),
    refetchInterval: POLL_MS,
  });

  // Click-away close: a dropdown that traps you is worse than no dropdown.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (!panelRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open]);

  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['invites'] });
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    void queryClient.invalidateQueries({ queryKey: ['rooms'] });
    void queryClient.invalidateQueries({ queryKey: ['team-invites'] });
  };

  const respond = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'decline' }) =>
      api.post<{ roomId?: string }>(`/invites/${id}/${action}`),
    onSuccess: (data, variables) => {
      refresh();
      // Accepting should land you in the room you just joined.
      if (variables.action === 'accept' && data?.roomId) {
        setOpen(false);
        navigate(`/rooms/${data.roomId}`);
      }
    },
  });

  const respondTeam = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'decline' }) =>
      api.post<{ postSlug: string | null }>(`/team-invites/${id}/respond`, { action }),
    onSuccess: (data) => {
      refresh();
      if (data?.postSlug) {
        setOpen(false);
        navigate(`/posts/${data.postSlug}`);
      }
    },
  });

  const markRead = useMutation({
    mutationFn: () => api.post('/notifications/read'),
    onSuccess: refresh,
  });

  const pending = invites.data?.invites ?? [];
  const pendingTeam = teamInvites.data?.invites ?? [];

  // An invitation is written to BOTH the actionable list and the notification
  // feed, so an unanswered one renders twice — once with Accept/Decline and
  // once as a sentence saying the same thing. API.md's rule is that a pending
  // invite is read from the invites endpoint "not from this feed", so the
  // passive copy is suppressed while it is still actionable and reappears as
  // history once it has been answered.
  const actionableIds = new Set(
    [...pending, ...pendingTeam].map((invite) => invite.id),
  );
  const notifications = (feed.data?.notifications ?? []).filter(
    (n) =>
      !(
        (n.kind === 'room_invite' || n.kind === 'team_invite') &&
        n.payload.inviteId !== undefined &&
        actionableIds.has(n.payload.inviteId)
      ),
  );
  // Invites are the actionable half, so they always count as wanting attention.
  const unread = notifications.filter((n) => n.readAt === null).length;
  const badge = pending.length + pendingTeam.length + unread;

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={badge > 0 ? `Notifications (${badge} new)` : 'Notifications'}
        className="press relative inline-flex h-9 w-9 items-center justify-center rounded-pill text-ink-muted transition-colors hover:bg-well hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Bell size={17} aria-hidden />
        {badge > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[1.125rem] rounded-pill bg-accent px-1 text-center font-mono text-[10px] leading-[1.125rem] text-accent-ink">
            {badge > 9 ? '9+' : badge}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-popover mt-2 w-[min(23rem,calc(100vw-2rem))] overflow-hidden rounded-panel border border-edge bg-surface shadow-lift">
          {/* Header, as the design has it: the count and the bulk action live
              at the TOP. At the bottom "mark all read" is below whatever you
              have just scrolled past, which is the one place you are not. */}
          <div className="flex items-center gap-2 border-b border-edge px-4 py-2.5">
            <h2 className="font-display text-[13.5px] font-semibold tracking-tight text-ink">
              Notifications
            </h2>
            {unread > 0 && (
              <span className="font-mono text-[10.5px] text-ink-muted">{unread} unread</span>
            )}
            {(feed.data?.unreadCount ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => markRead.mutate()}
                disabled={markRead.isPending}
                className="press ml-auto font-display text-[12px] font-medium text-accent hover:underline disabled:opacity-60"
              >
                Mark all as read
              </button>
            )}
          </div>

          <div className="max-h-[26rem] overflow-y-auto">
            {(invites.isPending || feed.isPending) && pending.length === 0 && notifications.length === 0 ? (
              <div className="px-4 py-6">
                <SkeletonList rows={3} />
              </div>
            ) : feed.isError ? (
              <p className="px-4 py-6 text-center text-[13px] text-ink-muted">
                Notifications didn&apos;t load.
              </p>
            ) : (
              <>
                {pending.map((invite) => (
                  <ActionableRow
                    key={invite.id}
                    icon={<KindIcon kind="room_invite" />}
                    when={invite.createdAt}
                    pending={respond.isPending}
                    onAccept={() => respond.mutate({ id: invite.id, action: 'accept' })}
                    onDecline={() => respond.mutate({ id: invite.id, action: 'decline' })}
                  >
                    <span className="font-medium text-ink">{invite.inviterName}</span> invited you
                    to <span className="font-medium text-ink">{invite.roomName}</span>
                  </ActionableRow>
                ))}

                {pendingTeam.map((invite) => (
                  <ActionableRow
                    key={invite.id}
                    icon={<KindIcon kind="team_invite" />}
                    when={invite.createdAt}
                    pending={respondTeam.isPending}
                    onAccept={() => respondTeam.mutate({ id: invite.id, action: 'accept' })}
                    onDecline={() => respondTeam.mutate({ id: invite.id, action: 'decline' })}
                  >
                    <span className="font-medium text-ink">{invite.inviterName}</span> added you to{' '}
                    <span className="font-medium text-ink">{invite.postTitle}</span>
                  </ActionableRow>
                ))}

                {notifications.map((item) => {
                  const href = hrefFor(item);
                  const body = (
                    <>
                      <KindIcon kind={item.kind} />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] leading-snug text-ink-muted">
                          {NOTIFICATION_TEXT[item.kind](item)}
                        </p>
                        <p className="mt-0.5 font-mono text-[10.5px] text-ink-muted">
                          {formatWhen(item.createdAt)}
                        </p>
                      </div>
                      {/* A dot, not a tinted row: a filled background on half
                          the list makes the list itself look like the alert. */}
                      {item.readAt === null && (
                        <span
                          aria-label="unread"
                          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-pill bg-accent"
                        />
                      )}
                    </>
                  );
                  const shared =
                    'flex items-start gap-2.5 border-b border-edge px-4 py-2.5 last:border-b-0';
                  return href ? (
                    <Link
                      key={item.id}
                      to={href}
                      onClick={() => setOpen(false)}
                      className={`${shared} transition-colors hover:bg-well`}
                    >
                      {body}
                    </Link>
                  ) : (
                    <div key={item.id} className={shared}>
                      {body}
                    </div>
                  );
                })}

                {notifications.length === 0 && pending.length === 0 && pendingTeam.length === 0 && (
                  <p className="px-4 py-8 text-center text-[13px] text-ink-muted">
                    Nothing new. Invitations and project news land here.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * An invitation: a sentence, when it arrived, and the two answers.
 *
 * Accept and Decline are full controls rather than links, because this is the
 * one place in the panel where a click changes something for somebody else.
 */
function ActionableRow({
  icon,
  when,
  pending,
  onAccept,
  onDecline,
  children,
}: {
  icon: ReactNode;
  when: string;
  pending: boolean;
  onAccept: () => void;
  onDecline: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5 border-b border-edge px-4 py-3">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-snug text-ink-muted">{children}</p>
        <p className="mt-0.5 font-mono text-[10.5px] text-ink-muted">{formatWhen(when)}</p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={onAccept}
            className="press h-7 rounded-pill bg-accent px-3 font-display text-[12px] font-semibold text-accent-ink disabled:opacity-60"
          >
            Accept
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onDecline}
            className="press h-7 rounded-pill border border-edge px-3 font-display text-[12px] font-medium text-ink-muted hover:text-ink disabled:opacity-60"
          >
            Decline
          </button>
        </div>
      </div>
    </div>
  );
}
