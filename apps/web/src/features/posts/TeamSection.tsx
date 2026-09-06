import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, X } from 'lucide-react';
import type { PostDetailDto } from '@retry/types';
import { Button } from '../../components/ui/button.js';
import { ApiError } from '../../lib/api.js';
import { postsApi, postKeys } from './api.js';
import { Avatar } from './PostCard.js';

/**
 * FR-TEAM-01/02, from the author's side.
 *
 * Invitations are addressed by college email. A name search exists behind
 * `/users/search`, but the address a student is sure of is the email — names
 * collide across 4000+ students, and inviting the wrong Priya is worse than
 * typing eight extra characters.
 */
export function TeamSection({ post, slugKey }: { post: PostDetailDto; slugKey: string }) {
  const [email, setEmail] = useState('');
  const queryClient = useQueryClient();

  const refresh = () => queryClient.invalidateQueries({ queryKey: postKeys.detail(slugKey) });

  const invite = useMutation({
    mutationFn: () => postsApi.invite(post.id, email.trim()),
    onSuccess: () => {
      setEmail('');
      void refresh();
    },
  });

  const remove = useMutation({
    mutationFn: (userId: string) => postsApi.removeMember(post.id, userId),
    onSuccess: () => void refresh(),
  });

  return (
    <section className="flex flex-col gap-3 rounded-panel border border-edge bg-well p-4">
      <h2 className="font-display text-sm font-semibold text-ink">Team</h2>

      {post.team.length === 0 && post.pendingTeam.length === 0 && (
        <p className="text-xs text-ink-muted">
          Working with someone? Invite them and the project appears on their profile too.
        </p>
      )}

      {post.team.map((member) => (
        <div key={member.userId} className="flex items-center gap-2 text-sm text-ink">
          <Avatar name={member.name} url={member.avatarUrl} />
          <span className="flex-1">{member.name}</span>
          <button
            type="button"
            aria-label={`Remove ${member.name}`}
            onClick={() => remove.mutate(member.userId)}
            className="text-ink-muted hover:text-danger"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}

      {/* Visible to the author alone (FR-TEAM-02) — a pending invitation is not
          a claim about who is on the team. */}
      {post.pendingTeam.map((member) => (
        <div key={member.userId} className="flex items-center gap-2 text-sm text-ink-muted">
          <Avatar name={member.name} url={member.avatarUrl} />
          <span className="flex-1">{member.name}</span>
          <span className="font-mono text-[11px]">invited</span>
          <button
            type="button"
            aria-label={`Cancel the invitation to ${member.name}`}
            onClick={() => remove.mutate(member.userId)}
            className="text-ink-muted hover:text-danger"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      ))}

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (email.trim()) invite.mutate();
        }}
      >
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="teammate@nttf.co.in"
          aria-label="Teammate's college email"
          className="min-w-0 flex-1 rounded-control border border-edge bg-well px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none"
        />
        <Button type="submit" size="sm" disabled={invite.isPending || email.trim().length === 0}>
          <UserPlus size={14} aria-hidden /> Invite
        </Button>
      </form>

      {invite.isError && (
        <p className="text-xs text-danger">
          {invite.error instanceof ApiError ? invite.error.message : 'That invitation failed.'}
        </p>
      )}
    </section>
  );
}
