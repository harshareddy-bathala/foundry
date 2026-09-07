import { Link, NavLink, Outlet } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { useAuth } from '../features/auth/AuthContext.js';
import { cn } from '../lib/cn.js';
import { buttonClass } from './ui.js';
import { NotificationBell } from './NotificationBell.js';
import { ThemeToggle } from './ThemeToggle.js';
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
    <div className="flex min-h-screen flex-col bg-page">
      <header className="sticky top-0 z-header border-b border-edge bg-surface/95 backdrop-blur">
        {/* Three tracks above `sm`, not a flex row: the wordmark and the
            actions have very different widths, and only a grid keeps the nav
            optically centred the way the design has it.
            Below `sm` it stays a plain flex row in source order — wordmark,
            nav, actions — because centring two links between a wordmark and
            four controls at 375px centres nothing, and reordering them put the
            nav to the RIGHT of the avatar, which read as a different app. */}
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-2 px-4 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-3">
          <Link
            to="/"
            className="shrink-0 font-display text-[19px] font-bold tracking-tight text-ink transition-colors hover:text-accent"
          >
            Retry
          </Link>

          <nav className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] sm:flex-none sm:justify-center sm:gap-1 sm:overflow-visible [&::-webkit-scrollbar]:hidden">
            {NAV_ITEMS.filter((item) => !item.studentOnly || isStudent).map((item) =>
              item.enabled ? (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'h-9 shrink-0 rounded-pill px-2.5 font-display text-[13.5px] leading-9 tracking-tight transition-colors sm:px-3 sm:text-[14px]',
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

          <div className="flex shrink-0 items-center gap-1.5 sm:justify-end">
            {isStudent && (
              <Link to="/posts/new" className={buttonClass('primary', 'md')}>
                <Pencil size={14} aria-hidden />
                {/* The label is the first thing to go on a phone; the icon
                    alone still reads as "write", and the button keeps its
                    accessible name. */}
                <span className="hidden sm:inline">New post</span>
                <span className="sr-only sm:hidden">New post</span>
              </Link>
            )}
            <ThemeToggle />
            <NotificationBell />
            <UserMenu />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-7">
        <Outlet />
      </main>

      <footer className="mx-auto w-full max-w-5xl px-4 pb-8 pt-4">
        <p className="font-mono text-[11px] text-ink-muted">
          Retry — where student projects get a second author
        </p>
      </footer>
    </div>
  );
}
