# Raw SQL exceptions

Hard Rule 7: the **only** two files allowed to contain raw SQL live here.

- `lineage.ts` — recursive CTE for ancestor/descendant traversal (**built**, Phase 2, FR-LINEAGE-04)
- `similarity.ts` — pgvector cosine similarity scoped to ancestor IDs (lands in Phase 5, FR-GRADE-09)

Parameter placeholders only — never string interpolation (CI greps for `${` in SQL templates here).

That grep is why these files use `db.$client.query(text, values)` with numbered `$1` placeholders
rather than Drizzle's `sql` template. The template parameterises properly, but its placeholders are
written with the same syntax as a spliced string, and a tripwire that cannot tell the two apart is
worth more than the convenience. It also means a shared column-list constant is not available here:
using one would be interpolation. The duplication is deliberate.
