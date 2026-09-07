import type {
  CommentDeleteResponse,
  CommentResponse,
  CommentsResponse,
  CreateCommentInput,
  CreatePostInput,
  FeedFacetsDto,
  FeedFilters,
  FeedMode,
  FeedResponse,
  ForkPostInput,
  LineageResponse,
  PostCardDto,
  PostDetailDto,
  ProfileResponse,
  SaveToggleResponse,
  TeamInvitesResponse,
  UpdatePostInput,
  UpvoteToggleResponse,
  UserSearchResponse,
} from '@retry/types';
import { api } from '../../lib/api.js';

// One place per domain for the calls, so query keys and URLs cannot drift apart
// across the pages that use them (CONVENTIONS.md §4).

export type PostAction = 'publish' | 'unpublish' | 'submit' | 'withdraw';

export const postsApi = {
  get: (slugOrId: string) =>
    api.get<{ post: PostDetailDto }>(`/posts/${encodeURIComponent(slugOrId)}`),
  create: (input: CreatePostInput) => api.post<{ post: PostDetailDto }>('/posts', input),
  update: (id: string, input: UpdatePostInput) =>
    api.patch<{ post: PostDetailDto }>(`/posts/${id}`, input),
  remove: (id: string) => api.del(`/posts/${id}`),
  act: (id: string, action: PostAction) =>
    api.post<{ post: PostDetailDto }>(`/posts/${id}/${action}`),
  invite: (id: string, email: string) => api.post<{ inviteId: string }>(`/posts/${id}/team`, { email }),
  removeMember: (id: string, userId: string) => api.del(`/posts/${id}/team/${userId}`),
  searchUsers: (q: string) => api.get<UserSearchResponse>(`/users/search?q=${encodeURIComponent(q)}`),
  fork: (id: string, input: ForkPostInput) =>
    api.post<{ post: PostDetailDto }>(`/posts/${id}/fork`, input),
  lineage: (slugOrId: string) =>
    api.get<LineageResponse>(`/posts/${encodeURIComponent(slugOrId)}/lineage`),
};

/**
 * Social actions (FR-SOCIAL-01…05).
 *
 * Set rather than toggle, mirroring the API: the client asks for the state it
 * wants, so a retried request cannot undo the thing it was retrying.
 */
export const socialApi = {
  setUpvote: (id: string, upvoted: boolean) =>
    upvoted
      ? api.post<UpvoteToggleResponse>(`/posts/${id}/upvote`)
      : api.del<UpvoteToggleResponse>(`/posts/${id}/upvote`),
  setSave: (id: string, saved: boolean) =>
    saved
      ? api.post<SaveToggleResponse>(`/posts/${id}/save`)
      : api.del<SaveToggleResponse>(`/posts/${id}/save`),
  comments: (slugOrId: string) =>
    api.get<CommentsResponse>(`/posts/${encodeURIComponent(slugOrId)}/comments`),
  comment: (id: string, input: CreateCommentInput) =>
    api.post<CommentResponse>(`/posts/${id}/comments`, input),
  deleteComment: (commentId: string) =>
    api.del<CommentDeleteResponse>(`/comments/${commentId}`),
  saved: () => api.get<{ posts: PostCardDto[] }>('/users/me/saved'),
};

/**
 * Filters go on the wire as a query string, and an unset filter is *absent*
 * rather than empty: `?department=` is a request for posts whose department is
 * the empty string, which is a different question and one with no answer.
 */
export function feedQueryString(mode: FeedMode, filters: FeedFilters, cursor?: string | null): string {
  const params = new URLSearchParams({ mode });
  if (filters.department) params.set('department', filters.department);
  if (filters.projectType) params.set('projectType', filters.projectType);
  if (filters.domain) params.set('domain', filters.domain);
  if (filters.semester !== undefined) params.set('semester', String(filters.semester));
  if (filters.q) params.set('q', filters.q);
  // Repeated rather than comma-joined: a tech tag may legitimately contain a
  // comma, and ?tech=A&tech=B is what the schema accepts.
  for (const tech of filters.tech ?? []) params.append('tech', tech);
  if (cursor) params.set('cursor', cursor);
  return params.toString();
}

export const feedApi = {
  page: (mode: FeedMode, filters: FeedFilters, cursor: string | null) =>
    api.get<FeedResponse>(`/feed?${feedQueryString(mode, filters, cursor)}`),
  facets: () => api.get<{ facets: FeedFacetsDto }>('/feed/facets'),
};

export const profileApi = {
  get: (userId: string) => api.get<ProfileResponse>(`/users/${userId}`),
  updateMe: (input: { bio?: string | null; avatarUrl?: string | null }) =>
    api.patch<void>('/users/me', input),
};

export const teamInvitesApi = {
  list: () => api.get<TeamInvitesResponse>('/team-invites'),
  respond: (id: string, action: 'accept' | 'decline') =>
    api.post<{ postSlug: string | null }>(`/team-invites/${id}/respond`, { action }),
};

/** Query keys, namespaced by domain and shared so invalidation cannot miss. */
export const postKeys = {
  detail: (slugOrId: string) => ['posts', slugOrId] as const,
  // Filters are part of the key: two different filter sets are two different
  // lists, and sharing a cache entry between them shows the wrong one first.
  feed: (mode: FeedMode, filters: FeedFilters) => ['feed', mode, filters] as const,
  facets: () => ['feed', 'facets'] as const,
  profile: (userId: string) => ['profile', userId] as const,
  teamInvites: () => ['team-invites'] as const,
  comments: (slugOrId: string) => ['posts', slugOrId, 'comments'] as const,
  lineage: (slugOrId: string) => ['posts', slugOrId, 'lineage'] as const,
  saved: () => ['saved'] as const,
};
