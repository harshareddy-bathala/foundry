// FR-POST-06: every post gets a unique, URL-safe, shareable link built from its
// title and author — `/posts/smart-attendance-system-harsha-2025`.

const MAX_TITLE_WORDS_LENGTH = 60;

/** Lowercase, ASCII, hyphen-separated. Non-Latin titles fall back to `project`. */
export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    // Strip combining marks so "Attendance Sys­tem" and its accented variants
    // produce the same slug rather than two different ones.
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_TITLE_WORDS_LENGTH)
    .replace(/-+$/g, '');
  return slug.length > 0 ? slug : 'project';
}

/**
 * The base slug for a post: title + author's first name + year.
 *
 * The author and year are part of the slug rather than a disambiguating suffix
 * because they are what makes a link readable — "smart-attendance-system-2" is
 * a URL, "smart-attendance-system-harsha-2025" is a citation.
 */
export function buildPostSlug(title: string, authorName: string, when: Date): string {
  const firstName = slugify(authorName.trim().split(/\s+/)[0] ?? '');
  const parts = [slugify(title)];
  // An author whose name transliterates to nothing (or a single-character
  // handle) would otherwise contribute an empty segment and a double hyphen.
  if (firstName !== 'project') parts.push(firstName);
  parts.push(String(when.getUTCFullYear()));
  return parts.join('-');
}

/**
 * The nth candidate for a base slug: `base`, `base-2`, `base-3`, …
 *
 * Collisions are resolved by RETRYING an insert that hit the unique index, not
 * by checking first and then inserting: two students publishing "Smart
 * Attendance System" in the same second would both pass the check and one would
 * still fail. The suffix only ever grows.
 */
export function slugCandidate(base: string, attempt: number): string {
  return attempt === 0 ? base : `${base}-${attempt + 1}`;
}
