import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../features/auth/AuthContext.js';
import { cn } from '../lib/cn.js';
import { NotificationBell } from './NotificationBell.js';

// Top nav per the Figma feed frames: wordmark, primary nav, user block.
// Sections beyond Feed arrive with their phases — links stay disabled until then.
const NAV_ITEMS = [
  { to: '/', label: 'Feed', enabled: true },
  { to: '/ideas', label: 'Idea Hub', enabled: false },
  { to: '/rooms', label: 'Rooms', enabled: true },
  { to: '/notifications', label: 'Notifications', enabled: false },
];

export function AppShell() {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen bg-page">
      <header className="sticky top-0 z-header border-b border-edge bg-surface">
        {/* min-w-0 + a scrollable nav: at 375px the fixed row used to push the
            whole document wider than the viewport, so the feed scrolled
            sideways (NFR-USE-02 asks for the feed and post detail at 375px). */}
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4 sm:gap-6">
          <span className="font-display text-lg font-bold tracking-tight text-ink">Retry</span>
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {NAV_ITEMS.map((item) =>
              item.enabled ? (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cn(
                      'shrink-0 rounded-card px-3 py-1.5 font-display text-sm',
                      isActive ? 'bg-accent-tint text-accent' : 'text-ink-muted hover:text-ink',
                    )
                  }
                >
                  {item.label}
                </NavLink>
              ) : (
                <span
                  key={item.to}
                  title="coming soon"
                  className="shrink-0 cursor-default rounded-card px-3 py-1.5 font-display text-sm text-ink-muted/50"
                >
                  {item.label}
                </span>
              ),
            )}
          </nav>
          {user && (
            <div className="flex shrink-0 items-center gap-3">
              <NotificationBell />
              {/* The name block is the one piece of header that is decoration
                  rather than a control, so it is what goes on a phone. Log out
                  stays: hiding it would leave a phone with no way to sign out. */}
              <div className="hidden text-right sm:block">
                <p className="font-display text-sm text-ink">{user.name}</p>
                <p className="font-mono text-[11px] uppercase text-ink-muted">{user.role}</p>
              </div>
              <button
                type="button"
                onClick={() => void logout()}
                className="shrink-0 rounded-card border border-edge px-3 py-1.5 text-sm text-ink-muted hover:text-ink"
              >
                Log out
              </button>
            </div>
          )}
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
