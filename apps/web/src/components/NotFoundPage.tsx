import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { buttonClass } from './ui.js';
import { EmptyState } from './ui/states.js';
import { useDocumentTitle } from '../lib/title.js';

/**
 * A mistyped or dead URL used to render nothing at all — React Router's own
 * error screen, which says "Unexpected Application Error" and offers no way
 * back. A student following a stale link to a deleted project deserves a
 * sentence and a door, not a stack trace.
 */
export function NotFoundPage() {
  useDocumentTitle('Page not found');

  return (
    <EmptyState
      title="There is nothing at this address."
      icon={<Compass size={24} strokeWidth={1.25} aria-hidden />}
      action={
        <Link to="/" className={buttonClass('primary', 'md')}>
          Back to the feed
        </Link>
      }
    >
      The link may be mistyped, or the project it pointed at may have been
      deleted or turned back into a draft.
    </EmptyState>
  );
}
