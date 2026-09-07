import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LogOut, User } from 'lucide-react';
import { useAuth } from '../features/auth/AuthContext.js';
import { cn } from '../lib/cn.js';

/** Initials, the same way post cards derive them. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * The avatar menu from the prototype: who you are, your profile, and log out.
 *
 * The theme switch is NOT duplicated here. The prototype shows it in both
 * places, but two controls for one setting is two places to look when it does
 * not do what you expected — the header button is the one that is visible on
 * every page, so it is the one that stays.
 */
export function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent): void => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!user) return null;

  const itemClass =
    'flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-ink-muted hover:bg-well hover:text-ink';

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${user.name}`}
        className="press inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill bg-accent-tint font-display text-[11px] font-semibold text-accent ring-0 transition-shadow hover:ring-2 hover:ring-edge focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {initialsOf(user.name)}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-popover mt-2 w-56 overflow-hidden rounded-panel border border-edge bg-surface shadow-lift"
        >
          <div className="border-b border-edge px-4 py-3">
            <p className="font-display text-sm font-semibold text-ink">{user.name}</p>
            <p className="font-mono text-[11px] text-ink-muted">
              {user.department ? `${user.role} · ${user.department}` : user.role}
            </p>
          </div>

          <Link to={`/u/${user.id}`} role="menuitem" className={itemClass} onClick={() => setOpen(false)}>
            <User size={15} aria-hidden />
            Profile
          </Link>

          <button
            type="button"
            role="menuitem"
            onClick={() => void logout()}
            className={cn(itemClass, 'border-t border-edge hover:text-danger')}
          >
            <LogOut size={15} aria-hidden />
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
