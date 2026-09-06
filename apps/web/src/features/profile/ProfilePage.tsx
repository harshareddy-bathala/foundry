import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PostCardDto } from '@retry/types';
import { Button } from '../../components/ui/button.js';
import { EmptyState, ErrorState, RouteFallback } from '../../components/ui/states.js';
import { ApiError } from '../../lib/api.js';
import { formatWhen } from '../../lib/when.js';
import { useAuth } from '../auth/AuthContext.js';
import { postKeys, profileApi } from '../posts/api.js';
import { Avatar, PostCard } from '../posts/PostCard.js';

// FR-PROFILE-01: name, department, semester, batch year, bio, picture, and a
// grid of published posts — plus FR-TEAM-03's separate Team Projects section.
// Drafts appear only on your own profile; the API returns none for anyone else.

export default function ProfilePage() {
  const { userId = '' } = useParams();
  const { user } = useAuth();
  const isSelf = user?.id === userId;

  const query = useQuery({
    queryKey: postKeys.profile(userId),
    queryFn: () => profileApi.get(userId),
    enabled: userId.length > 0,
  });

  if (query.isPending) return <RouteFallback label="Loading the profile…" />;
  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <ErrorState
        title={notFound ? 'No such person.' : "Couldn't load the profile."}
        detail={notFound ? 'That account does not exist.' : 'The server did not answer.'}
        onRetry={notFound ? undefined : () => void query.refetch()}
      />
    );
  }

  const { profile, posts, teamProjects, drafts } = query.data;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col items-start gap-4 rounded-panel border border-edge bg-surface p-4 sm:flex-row sm:p-5">
        <Avatar name={profile.name} url={profile.avatarUrl} size={64} />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-xl font-semibold text-ink">{profile.name}</h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            {[
              profile.department,
              profile.semester ? `Semester ${profile.semester}` : null,
              profile.batchYear,
            ]
              .filter(Boolean)
              .join(' · ') || 'No department set yet'}
          </p>
          {profile.bio && <p className="mt-2 text-sm text-ink">{profile.bio}</p>}
          <p className="mt-2 font-mono text-[11px] text-ink-muted">
            {profile.role} · joined {formatWhen(profile.joinedAt)}
          </p>
        </div>
        {isSelf && <EditBio userId={userId} bio={profile.bio} />}
      </header>

      <PostSection
        title="Projects"
        posts={posts}
        empty={isSelf ? 'You have not published anything yet.' : 'Nothing published yet.'}
      />

      {/* FR-TEAM-03: distinct from their own posts — they did not author these. */}
      {teamProjects.length > 0 && <PostSection title="Team projects" posts={teamProjects} />}

      {isSelf && drafts.length > 0 && (
        <PostSection title="Your drafts" posts={drafts} note="Only you can see these." />
      )}
    </div>
  );
}

function PostSection({
  title,
  posts,
  empty,
  note,
}: {
  title: string;
  posts: PostCardDto[];
  empty?: string;
  note?: string;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 className="font-mono text-[11px] uppercase text-ink-muted">{title}</h2>
        {note && <span className="font-mono text-[11px] text-ink-muted">— {note}</span>}
      </div>
      {posts.length === 0 && empty ? (
        <EmptyState title={empty} />
      ) : (
        <div className="flex flex-col gap-4">
          {posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Bio is editable in place; name and department are onboarding facts. */
function EditBio({ userId, bio }: { userId: string; bio: string | null }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(bio ?? '');
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: () => profileApi.updateMe({ bio: draft.trim() || null }),
    onSuccess: () => {
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: postKeys.profile(userId) });
    },
  });

  if (!editing) {
    return (
      <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
        Edit bio
      </Button>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2 sm:w-64">
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={3}
        maxLength={280}
        aria-label="Your bio"
        className="w-full rounded-card border border-edge bg-well px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
