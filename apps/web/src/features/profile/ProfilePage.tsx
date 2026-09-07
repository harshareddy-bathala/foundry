import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarDays, FolderOpen, Plus } from 'lucide-react';
import { buttonClass } from '../../components/ui.js';
import { Button } from '../../components/ui/button.js';
import { EmptyState, ErrorState, RouteFallback, SkeletonCards } from '../../components/ui/states.js';
import { Tabs, type TabItem } from '../../components/ui/tabs.js';
import { ApiError } from '../../lib/api.js';
import { useDocumentTitle } from '../../lib/title.js';
import { formatWhen } from '../../lib/when.js';
import { useAuth } from '../auth/AuthContext.js';
import { postKeys, profileApi, socialApi } from '../posts/api.js';
import { Avatar, PostCard, Tag } from '../posts/PostCard.js';

/**
 * FR-PROFILE-01 plus FR-TEAM-03.
 *
 * The design's stat strip and skills panel are both here, and both are computed
 * from posts rather than stored. Followers and forks are Phase 2 columns that
 * would read zero for everyone, so the strip carries the three numbers that are
 * real today; a row of five zeroes says "nobody uses this" about a product on
 * its first day, which is a lie the design cannot have intended.
 */

type ProfileTab = 'posts' | 'team' | 'drafts' | 'saved';

export default function ProfilePage() {
  const { userId = '' } = useParams();
  const { user } = useAuth();
  const isSelf = user?.id === userId;
  const [tab, setTab] = useState<ProfileTab>('posts');

  const query = useQuery({
    queryKey: postKeys.profile(userId),
    queryFn: () => profileApi.get(userId),
    enabled: userId.length > 0,
  });

  useDocumentTitle(query.data?.profile.name ?? (query.isError ? 'Profile not found' : null));

  /**
   * FR-SOCIAL-05's Saved tab. A save is private, so this is only ever your own
   * list — there is no `/users/:id/saved` to ask for someone else's, and the
   * query does not run at all on another person's profile.
   */
  const saved = useQuery({
    queryKey: postKeys.saved(),
    queryFn: () => socialApi.saved().then((r) => r.posts),
    enabled: isSelf,
  });

  // Hooks before the early returns: an empty profile still has to obey the
  // rules of hooks.
  const skills = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of [
      ...(query.data?.posts ?? []),
      ...(query.data?.teamProjects ?? []),
      ...(query.data?.drafts ?? []),
    ]) {
      for (const tech of post.techStack) counts.set(tech, (counts.get(tech) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tech]) => tech);
  }, [query.data]);

  if (query.isPending) return <RouteFallback label="Loading the profile…" />;
  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <ErrorState
          title={notFound ? 'No such person.' : "Couldn't load the profile."}
          detail={notFound ? 'That account does not exist.' : 'The server did not answer.'}
          onRetry={notFound ? undefined : () => void query.refetch()}
        />
      </div>
    );
  }

  const { profile, posts, teamProjects, drafts } = query.data;
  const meta = [
    profile.department,
    profile.batchYear ? `Batch of ${profile.batchYear}` : null,
    profile.semester ? `S${profile.semester}` : null,
  ].filter(Boolean);

  const tabs: TabItem<ProfileTab>[] = [
    { value: 'posts', label: 'Projects', badge: posts.length },
    { value: 'team', label: 'Team Projects', badge: teamProjects.length },
    // Drafts exist only for the owner; the API returns an empty list to anyone
    // else, so the tab simply is not there rather than being there and empty.
    ...(isSelf
      ? [
          { value: 'drafts' as const, label: 'Drafts', badge: drafts.length },
          { value: 'saved' as const, label: 'Saved', badge: saved.data?.length },
        ]
      : []),
  ];

  const shown =
    tab === 'posts'
      ? posts
      : tab === 'team'
        ? teamProjects
        : tab === 'drafts'
          ? drafts
          : (saved.data ?? []);

  return (
    <div className="flex flex-col gap-6">
      <BackLink />

      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start gap-4">
          <Avatar
            name={profile.name}
            url={profile.avatarUrl}
            id={profile.id}
            size={76}
            className="shadow-lift"
          />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight text-ink">
              {profile.name}
            </h1>
            <p className="mt-0.5 font-mono text-[11.5px] text-ink-muted">
              {meta.length > 0 ? meta.join(' · ') : 'No department set yet'}
            </p>
            {profile.bio && (
              <p className="mt-2.5 max-w-prose text-[14px] leading-relaxed text-ink">
                {profile.bio}
              </p>
            )}
            <p className="mt-2.5 inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
              <CalendarDays size={12} aria-hidden />
              {profile.role} · joined {formatWhen(profile.joinedAt)}
            </p>
          </div>
          {isSelf && <EditBio userId={userId} bio={profile.bio} />}
        </div>

        <dl className="grid grid-cols-3 gap-3">
          <StatTile label="Projects" value={posts.length} />
          <StatTile label="Team projects" value={teamProjects.length} />
          {isSelf ? (
            <StatTile label="Drafts" value={drafts.length} />
          ) : (
            <StatTile label="Tech tags" value={skills.length} />
          )}
        </dl>

        {skills.length > 0 && (
          <section className="rounded-panel border border-edge bg-surface p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-[14px] font-semibold tracking-tight text-ink">
                Skills
              </h2>
              <span className="font-mono text-[10.5px] text-ink-muted">derived from posts</span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {skills.map((tech) => (
                <Tag key={tech}>{tech}</Tag>
              ))}
            </div>
            {/* Said out loud because a "Skills" list that looks self-entered is
                a list readers discount. These are evidence, not claims. */}
            <p className="mt-2.5 font-mono text-[10.5px] leading-relaxed text-ink-muted">
              not self-entered — pulled from the tech stack of this student&apos;s projects
            </p>
          </section>
        )}
      </header>

      <div className="flex flex-col gap-4">
        <Tabs items={tabs} value={tab} onChange={setTab} label="Profile sections" />

        {tab === 'saved' && saved.isPending ? (
          <SkeletonCards count={2} />
        ) : shown.length === 0 ? (
          <EmptyState
            title={emptyTitle(tab, isSelf)}
            icon={<FolderOpen size={22} strokeWidth={1.25} aria-hidden />}
            action={
              isSelf && tab !== 'team' && tab !== 'saved' ? (
                <Link to="/posts/new" className={buttonClass('primary', 'md')}>
                  <Plus size={15} aria-hidden /> New project
                </Link>
              ) : undefined
            }
          >
            {tab === 'drafts' && isSelf
              ? 'A draft is only ever visible to you and your teammates.'
              : tab === 'saved'
                ? 'Save a project from the feed and it waits for you here. Nobody is told.'
                : undefined}
          </EmptyState>
        ) : (
          <div className="gap-4 md:columns-2 [&>*]:mb-4 [&>*]:break-inside-avoid">
            {shown.map((post) => (
              <PostCard key={post.id} post={post} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function emptyTitle(tab: ProfileTab, isSelf: boolean): string {
  if (tab === 'team') return isSelf ? 'You are not on anyone else’s team yet.' : 'No team projects.';
  if (tab === 'drafts') return 'No drafts in progress.';
  if (tab === 'saved') return 'Nothing saved yet.';
  return isSelf ? 'You have not published anything yet.' : 'Nothing published yet.';
}

function BackLink() {
  return (
    <Link
      to="/"
      className="press inline-flex w-fit items-center gap-1.5 font-display text-[13.5px] font-medium text-ink-muted transition-colors hover:text-ink"
    >
      <ArrowLeft size={15} aria-hidden /> Back
    </Link>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-panel border border-edge bg-surface px-4 py-3">
      <dd className="font-display text-[22px] font-semibold leading-none tracking-tight text-ink">
        {value}
      </dd>
      <dt className="mt-1.5 font-mono text-[10.5px] uppercase tracking-wide text-ink-muted">
        {label}
      </dt>
    </div>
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
    <div className="flex w-full flex-col gap-2 sm:w-72">
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={3}
        maxLength={280}
        aria-label="Your bio"
        className="w-full rounded-control border border-edge bg-well px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none"
      />
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
        <span className="ml-auto font-mono text-[10.5px] text-ink-muted">{draft.length}/280</span>
      </div>
    </div>
  );
}
