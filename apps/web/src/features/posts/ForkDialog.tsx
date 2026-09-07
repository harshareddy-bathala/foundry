import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { GitFork } from 'lucide-react';
import type { PostDetailDto } from '@retry/types';
import { MIN_FORK_RATIONALE_LENGTH } from '@retry/types';
import { Button } from '../../components/ui/button.js';
import { Dialog } from '../../components/ui/dialog.js';
import { ApiError } from '../../lib/api.js';
import { postKeys, postsApi } from './api.js';

/**
 * FR-LINEAGE-01 — forking, and the sentence it requires.
 *
 * The rationale is a gate on purpose. A fork with no stated intent is a copy,
 * and the fifty-character floor is roughly one honest sentence: enough to make
 * someone say what they are actually going to change, short enough that it is
 * not an essay standing between a student and starting work.
 *
 * The counter counts up to the floor and then stops nagging. A field that keeps
 * scoring you after you have cleared the bar is a field that reads as an exam.
 */
export function ForkDialog({
  post,
  open,
  onOpenChange,
}: {
  post: PostDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [rationale, setRationale] = useState('');
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const fork = useMutation({
    mutationFn: () => postsApi.fork(post.id, { rationale: rationale.trim() }),
    onSuccess: (data) => {
      queryClient.setQueryData(postKeys.detail(data.post.slug), data);
      void queryClient.invalidateQueries({ queryKey: postKeys.detail(post.slug) });
      onOpenChange(false);
      setRationale('');
      // Straight into the editor: the fork is a draft with a half-written
      // description, and the next thing to do with it is obvious only there.
      navigate(`/posts/${data.post.id}/edit`);
    },
  });

  const trimmed = rationale.trim();
  const remaining = MIN_FORK_RATIONALE_LENGTH - trimmed.length;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Fork ${post.title}`}
      description="Forking creates your own draft, linked to this project. Say what you intend to change."
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (remaining <= 0) fork.mutate();
        }}
      >
        <label htmlFor="fork-rationale" className="font-display text-[13.5px] font-semibold text-ink">
          What will you change, improve, or add?
        </label>
        <textarea
          id="fork-rationale"
          value={rationale}
          autoFocus
          rows={4}
          onChange={(event) => setRationale(event.target.value)}
          placeholder="I want to replace the polling loop with a websocket and add offline support."
          className="w-full resize-y rounded-panel border border-edge bg-page px-3 py-2 text-[13.5px] leading-relaxed text-ink placeholder:text-ink-muted/60 focus:border-accent/60 focus:outline-none"
        />

        <p className="font-mono text-[11px] text-ink-muted">
          {remaining > 0
            ? `${remaining} more character${remaining === 1 ? '' : 's'}`
            : 'This becomes the opening of your draft, and stays on the fork forever.'}
        </p>

        {fork.isError && (
          <p className="text-[12.5px] text-danger">
            {fork.error instanceof ApiError ? fork.error.message : 'That fork did not go through.'}
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" type="submit" disabled={remaining > 0 || fork.isPending}>
            <GitFork size={14} aria-hidden />
            {fork.isPending ? 'Forking…' : 'Fork this project'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
