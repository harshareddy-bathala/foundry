import type {
  CreatePostInput,
  FeedResponse,
  PostDetailDto,
  ProfileResponse,
  TeamInvitesResponse,
  UpdatePostInput,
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
};

export const feedApi = {
  latest: (cursor: string | null) =>
    api.get<FeedResponse>(`/feed?mode=latest${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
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
  feed: () => ['feed', 'latest'] as const,
  profile: (userId: string) => ['profile', userId] as const,
  teamInvites: () => ['team-invites'] as const,
};
