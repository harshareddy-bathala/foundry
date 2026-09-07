import { useEffect } from 'react';

/**
 * The document title, per route.
 *
 * Every page in the app was called "Retry". That is fine until someone has four
 * tabs open, or scrolls their history, or shares a link into a chat that reads
 * the title — at which point four different projects are four identical
 * entries. The pattern is `<page> · Retry`, with the middle dot the design
 * already uses in every meta line.
 *
 * Set in an effect rather than in a <head> library: one useEffect and a
 * restore-on-unmount is the whole requirement, and a helmet dependency for it
 * would be the most expensive way to write `document.title =`.
 */
export const SITE_NAME = 'Retry';

export function useDocumentTitle(title: string | null | undefined): void {
  useEffect(() => {
    // null means "not loaded yet" — leave whatever is there rather than
    // flashing the site name between two real titles.
    if (title === null || title === undefined) return;
    const previous = document.title;
    document.title = title ? `${title} · ${SITE_NAME}` : SITE_NAME;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
