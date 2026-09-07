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
      <h2 className="font-display text-[14px] font-semibold tracking-tight text-ink">Team</h2>

      {post.team.length === 0 && post.pendingTeam.length === 0 && (
        <p className="text-[12.5px] leading-relaxed text-ink-muted">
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

      {/* Not a <form>. This panel lives inside the editor's form, and a nested
          form is invalid HTML — the browser drops the inner one, so Enter here
          would submit the whole project instead of sending the invitation.
          Enter is wired to the input directly instead. */}
      <div className="flex flex-col gap-2">
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            if (email.trim()) invite.mutate();
          }}
          placeholder="teammate@nttf.co.in"
          aria-label="Teammate's college email"
          className="h-9 w-full min-w-0 rounded-control border border-edge bg-page px-3 text-[13.5px] text-ink placeholder:text-ink-muted/60 focus:border-accent/60 focus:outline-none"
        />
        <Button
          type="button"
          size="sm"
          className="self-start"
          disabled={invite.isPending || email.trim().length === 0}
          onClick={() => email.trim() && invite.mutate()}
        >
          <UserPlus size={14} aria-hidden /> {invite.isPending ? 'Inviting…' : 'Invite'}
        </Button>
      </div>

      {invite.isError && (
        <p className="text-xs text-danger">
          {invite.error instanceof ApiError ? invite.error.message : 'That invitation failed.'}
        </p>
      )}
    </section>
  );
}
