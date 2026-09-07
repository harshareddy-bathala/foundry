import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { forwardRef } from 'react';
import { cn } from '../lib/cn.js';
import { Button as BaseButton, type ButtonProps as BaseButtonProps } from './ui/button.js';

export { buttonClass } from './ui/button.js';
export { IconButton } from './ui/icon-button.js';
export { Dialog } from './ui/dialog.js';
export { Tooltip, TooltipProvider } from './ui/tooltip.js';

// Primitives matching the auth frames: an 18px card floating on the page, 14px
// inputs over the sunken surface, a full-width copper pill for the one action,
// Space Grotesk labels and mono helper text.

export function AuthPanel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'w-full max-w-[400px] rounded-panel border border-edge bg-surface p-7',
        className,
      )}
    >
      {children}
    </div>
  );
}

// The auth forms want a full-width control; everything else does not. One
// implementation either way — the variants and the contrast rule live in
// ui/button.tsx.
/**
 * The auth forms have exactly one action each, so it spans the panel. Taller
 * than a normal pill (44px) because it is the only tap target on the screen
 * and is often the first thing a student touches on a phone.
 */
export function Button({ className, ...props }: BaseButtonProps) {
  return <BaseButton {...props} className={cn('h-11 w-full text-[14px]', className)} />;
}

/**
 * One definition of a control's chrome. `--input-background` is the SUNKEN
 * surface, so a field reads as carved into the panel rather than stacked on
 * top of it — which is what tells you it is editable before you click it.
 */
export const fieldClass = cn(
  'w-full rounded-control border border-edge bg-well px-3.5 py-2.5 text-sm text-ink',
  'placeholder:text-ink-muted/70 focus:border-accent focus:outline-none',
);

type FieldChrome = {
  label: string;
  hint?: string;
  error?: string;
};

/** Label, control, then whichever of error/hint applies — never both. */
function FieldShell({
  label,
  hint,
  error,
  htmlFor,
  children,
}: FieldChrome & { htmlFor?: string; children: ReactNode }) {
  return (
    <div className="flex w-full flex-col gap-1.5">
      <label htmlFor={htmlFor} className="font-display text-[13px] font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p className="font-mono text-[11px] text-danger">{error}</p>
      ) : hint ? (
        <p className="font-mono text-[11px] text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & FieldChrome;

export const TextField = forwardRef<HTMLInputElement, InputProps>(function TextField(
  { label, hint, error, id, className, ...props },
  ref,
) {
  const inputId = id ?? props.name;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={inputId}>
      <input
        ref={ref}
        id={inputId}
        {...props}
        className={cn(fieldClass, error && 'border-danger', className)}
      />
    </FieldShell>
  );
});

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & FieldChrome;

/** Onboarding's department and semester pickers. */
export const SelectField = forwardRef<HTMLSelectElement, SelectProps>(function SelectField(
  { label, hint, error, id, className, children, ...props },
  ref,
) {
  const selectId = id ?? props.name;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={selectId}>
      <select
        ref={ref}
        id={selectId}
        {...props}
        className={cn(fieldClass, error && 'border-danger', className)}
      >
        {children}
      </select>
    </FieldShell>
  );
});

type TextAreaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & FieldChrome;

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextAreaField(
  { label, hint, error, id, className, ...props },
  ref,
) {
  const areaId = id ?? props.name;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={areaId}>
      <textarea
        ref={ref}
        id={areaId}
        {...props}
        className={cn(fieldClass, 'resize-y', error && 'border-danger', className)}
      />
    </FieldShell>
  );
});

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="w-full rounded-control bg-danger-tint px-3.5 py-2.5 text-sm text-danger"
    >
      {message}
    </p>
  );
}

/**
 * Centred single-panel layout with the wordmark above and an optional line of
 * mono fine print below, per the signup / verify / onboarding frames.
 */
export function AuthLayout({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-7 bg-page px-4 py-9">
      <h1 className="font-display text-[26px] font-bold tracking-tight text-ink">Retry</h1>
      {children}
      {/* A div, not a <p>: the verify screen's footer is a button, and a
          block-level escape hatch inside a paragraph is a shape the browser
          is entitled to reflow. */}
      {footer && (
        <div className="max-w-[400px] text-center font-mono text-[11px] text-ink-muted">
          {footer}
        </div>
      )}
    </main>
  );
}
