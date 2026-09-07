# API.md — Retry REST API

> Every route lives in `apps/api/src/routes/<domain>.routes.ts`, validates input with Zod, and enforces roles via `requireRole()` middleware. This document is the endpoint contract. Adding/changing a route = updating this file in the same PR.

---

## 1. Conventions

- Base path: `/api`. JSON in/out. Auth via `Authorization: Bearer <access-token>`.
- IDs are UUIDs. Lists paginate with `?cursor=<id>&limit=20` (cursor-based; feed uses its own ranking cursor).
- **Success envelope:** resource or `{ items, nextCursor }` for lists. HTTP 200/201/204.
- **Error envelope (always):**
```json
{ "error": { "code": "POST_NOT_EDITABLE", "message": "Submitted posts are locked. Withdraw first." } }
```
  Codes are SCREAMING_SNAKE, defined in `packages/types/src/errors.ts`. Raw DB/stack errors never reach the client (Hard Rule 5); unexpected errors → Sentry + generic `INTERNAL_ERROR` 500.
- Standard status usage: 400 validation, 401 unauthenticated, 403 role/ownership, 404 missing, 409 state conflict (e.g. illegal status transition, duplicate claim), 429 rate-limited.
- Roles column: S=student, F=faculty, AL=alumni, AD=admin, ✱=any authenticated.

## 2. Auth — `auth.routes.ts`

| Method + Path | Roles | Purpose |
|---|---|---|
| POST `/auth/register` | public | College-email signup (`@nttf.co.in` enforced); sends verification email |
| GET `/auth/verify-email?token=` | public | Activates account |
| POST `/auth/login` | public | → `{ accessToken, refreshToken, user }` |
| POST `/auth/refresh` | public | Rotate refresh token |
| POST `/auth/logout` | ✱ | Revoke refresh token |
| POST `/auth/forgot-password` / `/auth/reset-password` | public | Time-limited email link |
| POST `/auth/onboarding` | S | Name, department, batch year, semester, bio (FR-AUTH-04) |
| GET `/auth/me` | ✱ | Current user |

## 3. Users & Profiles — `users.routes.ts`

| Method + Path | Roles | Status | Purpose |
|---|---|---|---|
| GET `/users/:id` | ✱ | built | `{ profile, posts, teamProjects, drafts }` (FR-PROFILE-01 / FR-TEAM-03). `drafts` is a separate list and is **empty unless you are looking at your own profile**. Lineage stats and derived skills wait for Phase 2 |
| PATCH `/users/me` | S, F, AL | built | Bio and avatar only. Admins are excluded — an admin account is an operational identity with no profile to keep |
| GET `/users/search?q=` | ✱ | built | Prefix search over name and email for the team-invite picker. **Students only in the results** (nobody else can be on a team), ≤10 rows, `%` and `_` escaped so a query cannot become a wildcard |
| POST / DELETE `/users/:id/follow` | S | not built | Phase 7 (P2) |
| GET `/users/me/saved` | ✱ | not built | Needs `saves` — Phase 2 |

## 4. Posts — `posts.routes.ts`

Writes are `student`-only at the middleware: faculty and alumni never author posts (SRS §3.2).
Reads are open to any authenticated account. Authorship is a per-row fact the service checks —
it is never a role check (Hard Rule 6).

| Method + Path | Roles | Status | Purpose |
|---|---|---|---|
| POST `/posts` | S | built | Create draft. Slug is generated here and **frozen** (FR-POST-06) |
| GET `/posts/:slugOrId` | ✱ | built | Detail incl. accepted team, `canEdit`, and a `parent` block that is always null until Phase 2. An unpublished post is visible to its author and accepted team only — **404, not 403**, so a stranger cannot learn the slug exists. `frozenDemoUrl` and `pendingTeam` are author-only fields |
| PATCH `/posts/:id` | S (author) | built | Edit — 409 `POST_NOT_EDITABLE` if `submitted`/`graded`. `parentPostId` and `slug` are not accepted |
| DELETE `/posts/:id` | S (author) | built | 409 `POST_NOT_DELETABLE` if submitted/graded. The admin override in the original spec is **not built** — admins do account management only |
| POST `/posts/:id/publish` / `/posts/:id/unpublish` | S (author) | built | Draft ↔ Published. First publish stamps `published_at` and notifies the accepted team |
| POST `/posts/:id/submit` | S (author) | built | Published → Submitted; copies `demo_url` → `frozen_demo_url` **only if it is still null**; locks editing. The grading enqueue is Phase 3 (TODO in the service) |
| POST `/posts/:id/withdraw` | S (author) | built | Submitted → Draft; `frozen_demo_url` kept |
| GET `/posts/:id/readiness` | S (author) | built | Checklist state (draft only, informational, never blocking — FR-POST-08) |
| POST `/posts/:id/team` | S (author) | built | Invite a teammate by `{ email }` or `{ userId }` → `{ inviteId }`. 409 `ALREADY_ON_TEAM`, 409 if the post is locked |
| DELETE `/posts/:id/team/:userId` | S (author, or self) | built | Remove a teammate or withdraw a pending invite; removing yourself is "leave the team" |
| GET `/team-invites` | S | built | The caller's own pending team invites, with post and inviter names |
| POST `/team-invites/:id/respond` | S (invitee) | built | `{ action: 'accept' \| 'decline' }` → `{ postSlug }`. Accepting notifies the author; **declining notifies nobody** |
| POST `/posts/:id/submit` → grading queue | S | not built | Phase 3 |
| POST `/posts/:id/fork` | S | not built | Phase 2 — the columns exist, the endpoint does not |
| POST / DELETE `/posts/:id/upvote` · `/save` | ✱ | not built | Phase 2. `upvote_count` / `comment_count` are already on the card DTO and read 0 |
| GET / POST `/posts/:id/comments` · DELETE `/comments/:id` | ✱ | not built | Phase 2 |

An illegal edge (say `draft → submitted`) is 409 `INVALID_STATUS_TRANSITION`; a non-author acting on
a post is 403 `NOT_POST_AUTHOR`. The transition table in `posts.service.ts` is the only place
`status` is assigned.

## 5. Lineage — `lineage.routes.ts`

| Method + Path | Roles | Purpose |
|---|---|---|
| GET `/lineage/:postId` | ✱ | Full tree: ancestors + descendants with depth (recursive CTE) — powers visualiser & faculty viewer |

## 6. Feed — `feed.routes.ts`

| Method + Path | Roles | Status | Purpose |
|---|---|---|---|
| GET `/feed?mode=latest&cursor=&limit=` | ✱ | built | Publicly visible posts — `published`, `submitted` and `graded`, because submitting for grading must not make a project vanish from the archive — `ORDER BY published_at DESC, id DESC`, 20/page (FR-FEED-04) |
| GET `/feed?mode=for-you\|department\|discover\|trending` | ✱ | not built | 409 `FEED_MODE_UNAVAILABLE` — the enum accepts all five modes so Phase 2 widens a value, not a shape |
| Filters: `department, projectType, domain, semester, tech, q` | ✱ | built | Compose with the cursor rather than replacing it, so a narrowed feed still pages by keyset. `tech` is repeatable (`?tech=React&tech=Python`) and matches by **overlap**, which is what a reader means by picking two. `q` is a substring match over title and description with `%`/`_` escaped — not semantic search, and it does not pretend to be |
| GET `/feed/facets` | ✱ | built | The filter bar's vocabulary, counted off the archive rather than read off the enums: `{ departments, projectTypes, domains, semesters, tech, total }`. Offering a filter that returns nothing is a filter that can only disappoint, so a value with no posts behind it is never listed. Domain groups a null bucket in SQL; that bucket is dropped rather than offered |
| `batchYear` filter · GET `/feed/seniors` | S | not built | FR-FEED-05 needs batch-year ranking — Phase 2 |

**The cursor is keyset, not OFFSET.** It is a base64url `publishedAt|id` pair, and the query asks for
`published_at < c.publishedAt OR (published_at = c.publishedAt AND id < c.id)`. OFFSET paging over a
feed that grows while you scroll silently repeats and skips rows at every page boundary; there is a
test that seeds 25 posts and asserts neither happens. Drafts are never in the feed at all — they
reach their author through the profile.

## 7. Grading & Faculty — `grading.routes.ts`, `faculty.routes.ts`

| Method + Path | Roles | Purpose |
|---|---|---|
| GET `/faculty/queue` | F | Submitted posts awaiting review, oldest first, queue stats |
| GET `/faculty/posts` | F | Post browser with filters incl. grading status |
| GET `/grades/:postId` | F; author+team after release | Pending grades are faculty-only (FR-GRADE-12) |
| POST `/grades/:id/approve` | F | Release as-is |
| POST `/grades/:id/modify` | F | Criterion changes; reason required per change |
| POST `/grades/:id/override` | F | Full manual grade |
| POST `/grades/:postId/retry` | F | Re-enqueue failed grading job |
| GET/POST `/rubrics` · PATCH/DELETE `/rubrics/:id` · POST `/rubrics/:id/clone` | F | Rubric management |
| GET/POST `/assignments` · PATCH `/assignments/:id` | F | Assignment manager; students see banner via GET `/assignments/mine` (S) |
| GET `/faculty/export/grades.csv?batch=&department=&assignment=` | F | CSV export |

## 8. Idea Hub — `ideas.routes.ts`

| Method + Path | Roles | Purpose |
|---|---|---|
| GET `/ideas?type=open_idea\|feature_request&status=&difficulty=&techStack=` | ✱ | Ranked by upvotes |
| POST `/ideas` | S, F, AL | Open Idea (AL allowed) or FR on a post |
| POST / DELETE `/ideas/:id/upvote` | ✱ | Toggle |
| POST `/ideas/:id/claim` | S | Links/creates draft post; 409 if already claimed |
| POST `/ideas/:id/unclaim` | S (claimer) | Back to open |
| POST `/ideas/:id/accept` | S (target post author) | FR accept → pre-filled fork prompt (FR-IDEA-11) |
| POST `/ideas/:id/dismiss` | S (target post author) | AI-suggested FRs only; never reappears |

## 9. Rooms — `rooms.routes.ts` (REST part; realtime in `WEBSOCKET_EVENTS.md`)

| Method + Path | Roles | Status | Purpose |
|---|---|---|---|
| GET `/rooms` | S | built | `{ mine, discover }`, newest activity first, each room carrying `memberCount`, `lastActivityAt` and `presentMembers` (who is in the live space right now) |
| POST `/rooms` | S | built | Create; public rooms claim the lowest free Commons door slot, private rooms get none |
| GET `/rooms/:id` | S (member; public rooms visible to all) | built | Room summary for the Workspace header, incl. `projectStage` and `domainTag`. The live Workspace payload — blueprint, journey, presence — arrives over the **WebSocket** in reply to `watch`, not here: one read path, and it stays live (R4) |
| PATCH `/rooms/:id` | S (owner) | built | Rename / description / visibility. Flipping to public claims a door slot (409 `NO_FREE_DOOR_SLOT`), to private releases it and forces `invite_only` |
| DELETE `/rooms/:id` | S (owner) | built | Permanent cascade — chat, board and whiteboard go too (FR-ROOM-36) |
| POST `/rooms/:id/invites` | S (owner) | built | `{ email }` or `{ userId }` → `{ inviteId }`. 404 unknown, 403 non-student, 409 already a member / already invited |
| GET `/invites` | S | built | The caller's own pending invites, with room and inviter names |
| POST `/invites/:id/accept` · `/invites/:id/decline` | S (invitee) | built | Accept joins the room; **decline notifies nobody** |
| DELETE `/rooms/:id/members/:userId` | S (owner, or self) | built | Owner removes anyone; removing yourself is "leave". A leaving owner promotes the longest-standing member; a sole owner gets 409 `SOLE_OWNER` and is told to delete instead |
| POST `/rooms/:id/transfer` | S (owner) | built | Hand the room to a member; the old owner stays as a member |
| GET `/rooms/:id/members` | S (member) | built | Roster with role, join date, and live `present` flag |
| GET `/rooms/:id/messages?before=` | S (member) | built | Chat history, 50/page, scroll-up cursor |
| POST `/rooms/:id/ws-ticket` | S (member) | not built | Not needed: the WS authenticates with the access token itself |
| Room origin (new/fork), tag-overlap notice (FR-ROOM-16) | S | not built | Depends on posts/lineage — deferred with build-plan Phase 7 |

Faculty have **no** room routes — rooms are private to members (SRS §3.2).

**LiveKit tokens are not a REST route.** They are minted by the room server and pushed over the
WebSocket as `avToken` on map entry (ADR-012); the LiveKit secret never enters `apps/api`.

### Internal (room server, not public)

`apps/api` reaches the live world over a private HTTP channel guarded by `INTERNAL_API_SECRET`.
Never routed through Nginx, never JWT-authenticated — no user is acting.

| Method + Path | Purpose |
|---|---|
| POST `/internal/evict` | `{ roomId, reason, userIds? , except? }` — walk users out of a room's map to the Commons. Called on member removal, room deletion, and a room turning private |
| POST `/internal/doors-changed` | Rebuild and push the Commons door plaques after a visibility change |

Both are best-effort: the database change has already committed, so a room server that is down
costs a few seconds of stale world, never a wrong outcome.

## 10. Notifications — `notifications.routes.ts`

| Method + Path | Roles | Status | Purpose |
|---|---|---|---|
| GET `/notifications` | ✱ | built | Newest 30 + unread count. `kind` is text, not an enum, so posts and grading can add kinds without a migration |
| POST `/notifications/read` | ✱ | built | Marks all of the caller's unread notifications read |

Kinds so far: `room_invite`, `room_invite_accepted`, `room_member_removed`, `room_deleted`,
`room_ownership_transferred`, `team_invite`, `team_invite_accepted`, `post_published`. Pending
invites are actionable and are read from `GET /invites` and `GET /team-invites`, not from this feed —
the bell renders both, and suppresses the passive copy of an invitation while it is still answerable
so it does not appear twice.

## 11. Admin — `admin.routes.ts`

| Method + Path | Roles | Purpose |
|---|---|---|
| GET `/admin/users` · PATCH `/admin/users/:id` | AD | Activate, suspend, reset password, edit role |
| POST `/admin/faculty` | AD | Create faculty accounts (FR-AUTH-05) |
| POST `/admin/graduate-batch` | AD | Migrate a batch's students → alumni (FR-AUTH-06) |
| GET/PATCH `/admin/config` | AD | Departments, tag list, proximity threshold, similarity threshold |
| GET `/admin/health` | AD | Queue depth, Daily.co usage, DB/Redis status |
