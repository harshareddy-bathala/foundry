import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../../lib/cn.js';

/**
 * FR-POST-03. The design renders project descriptions as Markdown — headings,
 * lists, fenced code, blockquotes — and the editor shows a live preview beside
 * the source, so a plain-text renderer would make both screens wrong.
 *
 * `react-markdown` rather than a parser plus a sanitiser: it builds React
 * elements and never produces an HTML string, so there is no
 * `dangerouslySetInnerHTML` anywhere in this app and nothing to sanitise. Raw
 * HTML in the source is passed through as text, which is the behaviour we want
 * from student-authored content on a shared feed.
 *
 * Every element is styled here rather than through a typography plugin,
 * because the design's rhythm is its own — 15px root, Space Grotesk headings,
 * Plex Mono code — and a generic prose stylesheet fights all three.
 */

const COMPONENTS: Components = {
  h1: ({ children }) => (
    <h2 className="mt-6 font-display text-[19px] font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h2>
  ),
  // A description's "h1" is already the post title, so every level shifts down
  // one: the page must not contain two competing top-level headings.
  h2: ({ children }) => (
    <h3 className="mt-6 font-display text-[17px] font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-5 font-display text-[15px] font-semibold tracking-tight text-ink first:mt-0">
      {children}
    </h4>
  ),
  h4: ({ children }) => (
    <h5 className="mt-4 font-display text-[14px] font-semibold text-ink first:mt-0">{children}</h5>
  ),
  p: ({ children }) => <p className="mt-3 leading-relaxed first:mt-0">{children}</p>,
  ul: ({ children }) => <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="mt-3 flex list-decimal flex-col gap-1.5 pl-5">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed marker:text-ink-muted">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  blockquote: ({ children }) => (
    <blockquote className="mt-4 border-l-2 border-accent/60 pl-4 italic text-ink-muted">
      {children}
    </blockquote>
  ),
  a: ({ children, href }) => (
    <a
      href={href}
      target="_blank"
      // noreferrer as well as noopener: a student's project link should not
      // carry the reader's location on the archive to a third-party host.
      rel="noreferrer noopener nofollow"
      className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent"
    >
      {children}
    </a>
  ),
  hr: () => <hr className="mt-6 border-edge" />,
  img: ({ src, alt }) => (
    <img src={src} alt={alt ?? ''} className="mt-4 rounded-panel border border-edge" />
  ),
  table: ({ children }) => (
    // Its own scroller: a wide table must not make the page scroll sideways.
    <div className="mt-4 overflow-x-auto rounded-panel border border-edge">
      <table className="w-full border-collapse text-left text-[13px]">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-edge bg-well px-3 py-2 font-display text-[12px] font-semibold text-ink">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="border-b border-edge px-3 py-2 last:border-b-0">{children}</td>,
  code: ({ className: lang, children }) => {
    // react-markdown gives fenced blocks a language class and inline code none,
    // which is the only reliable way to tell them apart here.
    const fenced = typeof lang === 'string' && lang.startsWith('language-');
    if (fenced) return <code className="font-mono text-[12.5px] leading-relaxed">{children}</code>;
    return (
      <code className="rounded-[6px] bg-well px-1.5 py-0.5 font-mono text-[12.5px] text-ink">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="mt-4 overflow-x-auto rounded-panel border border-edge bg-well p-4">
      {children}
    </pre>
  ),
};

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn('text-[14.5px] text-ink-muted', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
