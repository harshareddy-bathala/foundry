import { Link, NavLink, Outlet } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useAuth } from '../features/auth/AuthContext.js';
import { cn } from '../lib/cn.js';
import { buttonClass } from './ui.js';
import { NotificationBell } from './NotificationBell.js';
import { UserMenu } from './UserMenu.js';

/**
 * Top nav per the prototype: wordmark, pill nav, the New-post action, alerts,
 * avatar menu.
 *
 * Rooms is NOT in the prototype's nav, which lists only Feed and Idea Hub. It
 * stays here anyway: Collaboration Rooms are built, tested and shipped, and
 * dropping the only link to them would strand a whole feature on the strength
 * of a prototype that simply did not cover it. Faculty and alumni never see it
 * — the rooms API rejects them (SRS §3.2), so a link would be a dead end.
 */
const NAV_ITEMS = [
  { to: '/', label: 'Feed', enabled: true, studentOnly: false },
  { to: '/ideas', label: 'Idea Hub', enabled: false, studentOnly: false },
  { to: '/rooms', label: 'Rooms', enabled: true, studentOnly: true },
];

export function AppShell() {
  const { user } = useAuth();
  const isStudent = user?.role === 'student';

  return (
    <div className="min-h-screen bg-page">
      <header className="sticky top-0 z-header border-b border-edge bg-surface">
        {/* min-w-0 + a scrollable nav: at 375px a fixed row pushes the whole
            document wider than the viewport, and the feed then scrolls
            sideways (NFR-USE-02 asks for feed and detail at 375px). */}
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-2 px-4 sm:gap-4">
          <Link
            to="/"
            className="font-display text-[18px] font-bold tracking-tight text-ink hover:text-accent"
          >
            Retry
          </Link>

          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pr-1">
            {NAV_ITEMS.filter((item) => !item.studentOnly || isStudent).map((item) =>
              item.enabled ? (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'h-9 shrink-0 rounded-pill px-3 font-display text-[14px] leading-9 tracking-tight transition-colors',
                      isActive
                        ? 'font-semibold text-accent'
                        : 'font-medium text-ink-muted hover:text-ink',
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ) : (
                // A "coming soon" label is decoration, and on a phone it was
                // costing 80px that the real destinations needed — Rooms ended
                // up scrolled under the New-post button.
                <span
                  key={item.to}
                  title="coming soon"
                  className="hidden h-9 shrink-0 cursor-default rounded-pill px-3 font-display text-[14px] font-medium leading-9 tracking-tight text-ink-muted/50 sm:block"
                >
                  {item.label}
                </span>
              ),
            )}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {isStudent && (
              <Link to="/posts/new" className={buttonClass('primary', 'md')}>
                <Plus size={15} aria-hidden />
                {/* The label is the first thing to go on a phone; the icon
                    alone still reads as "add", and the button keeps its
                    accessible name. */}
                <span className="hidden sm:inline">New post</span>
                <span className="sr-only sm:hidden">New post</span>
              </Link>
            )}
            <NotificationBell />
            <UserMenu />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8">
        <Outlet />
      </main>

      <footer className="mx-auto max-w-5xl px-4 pb-8">
        <p className="font-mono text-[11px] text-ink-muted">
          Retry — where student projects get a second author
        </p>
      </footer>
    </div>
  );
}
