import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, Github, ImageOff, X } from 'lucide-react';
import {
  createPostSchema,
  DOMAIN_TAGS,
  MAX_TECH_STACK_TAGS,
  MAX_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
  TECH_STACK_SUGGESTIONS,
  type CreatePostInput,
} from '@retry/types';
import { Button } from '../../components/ui/button.js';
import { Markdown } from '../../components/ui/markdown.js';
import { ErrorState, RouteFallback } from '../../components/ui/states.js';
import { ApiError } from '../../lib/api.js';
import { useDocumentTitle } from '../../lib/title.js';
import { cn } from '../../lib/cn.js';
import { useAuth } from '../auth/AuthContext.js';
import { postsApi, postKeys } from './api.js';
import { ReadinessChecklist } from './ReadinessChecklist.js';
import { readinessOfDraft } from './readiness.js';
import { StatusPill } from './PostCard.js';
import { TeamSection } from './TeamSection.js';

/**
 * One form for `/posts/new` and `/posts/:id/edit`, resolved by the same Zod
 * schema the API validates with (CONVENTIONS.md §4) so a rule cannot be
 * enforced on one side and forgotten on the other.
 *
 * Three things the design gets right and the first version did not.
 *
 * **The title is the page heading**, not a labelled input. A project's title is
 * the one field that is also its identity, and typing it into a 36px box under
 * the word "Title" makes it feel like metadata.
 *
 * **Markdown is written beside its own preview.** The description is the whole
 * post; a textarea that renders as something else on publish is a trap, and a
 * preview behind a tab is a preview nobody opens.
 *
 * **Publish is in the editor.** The old build made you save, navigate to the
 * post and publish there, which is three screens for one intention.
 */

type Tab = 'write' | 'preview';

export default function PostEditorPage() {
  const { postId } = useParams();
  const isEditing = Boolean(postId);
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mobileTab, setMobileTab] = useState<Tab>('write');

  const existing = useQuery({
    queryKey: postKeys.detail(postId ?? ''),
    queryFn: () => postsApi.get(postId ?? ''),
    enabled: isEditing,
  });

  const form = useForm<CreatePostInput>({
    resolver: zodResolver(createPostSchema),
    defaultValues: {
      title: '',
      description: '',
      projectType: 'mini',
      department: user?.department ?? '',
      semesterBuilt: user?.semester ?? 1,
    },
  });
  const { register, handleSubmit, reset, formState, watch, setValue } = form;

  const [techStack, setTechStack] = useState<string[]>([]);
  const [techDraft, setTechDraft] = useState('');

  useDocumentTitle(isEditing ? 'Edit project' : 'New project');

  useEffect(() => {
    const post = existing.data?.post;
    if (!post) return;
    reset({
      title: post.title,
      description: post.description,
      projectType: post.projectType,
      department: post.department,
      semesterBuilt: post.semesterBuilt,
      domain: post.domain ?? undefined,
      githubUrl: post.githubUrl ?? undefined,
      demoUrl: post.demoUrl ?? undefined,
      demoVideoUrl: post.demoVideoUrl ?? undefined,
      coverImageUrl: post.coverImageUrl ?? undefined,
    });
    setTechStack(post.techStack);
  }, [existing.data?.post, reset]);

  const save = useMutation({
    mutationFn: async ({ values, publish }: { values: CreatePostInput; publish: boolean }) => {
      const payload = { ...values, techStack };
      const saved =
        isEditing && postId ? await postsApi.update(postId, payload) : await postsApi.create(payload);
      // Publish is a separate transition on purpose (FR-POST-04: the state
      // machine is the only thing that assigns status), so the button does two
      // calls rather than the route doing two jobs.
      return publish && saved.post.status === 'draft'
        ? postsApi.act(saved.post.id, 'publish')
        : saved;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(postKeys.detail(data.post.id), data);
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      navigate(`/posts/${data.post.slug}`);
    },
  });

  if (user && user.role !== 'student') {
    return (
      <ErrorState
        title="Only students post projects."
        detail="Faculty and alumni read the archive; the work in it is students'."
      />
    );
  }
  if (isEditing && existing.isPending) return <RouteFallback label="Loading the project…" />;
  if (isEditing && existing.isError) {
    return (
      <ErrorState
        title="Couldn't open that project."
        detail={
          existing.error instanceof ApiError ? existing.error.message : 'The server did not answer.'
        }
        onRetry={() => void existing.refetch()}
      />
    );
  }

  const post = existing.data?.post;
  // FR-POST-05: the API 409s an edit while submitted; saying so up front beats
  // letting someone retype a description and lose it to an error.
  if (post && !post.canEdit) {
    return (
      <ErrorState
        title="This project is locked."
        detail="It has been submitted for grading. Withdraw the submission to edit it again."
      />
    );
  }

  const title = watch('title') ?? '';
  const description = watch('description') ?? '';
  const coverImageUrl = watch('coverImageUrl') ?? '';
  const projectType = watch('projectType');

  const readiness = readinessOfDraft({
    title,
    description,
    techStack,
    githubUrl: watch('githubUrl'),
    demoUrl: watch('demoUrl'),
    teamCount: post?.team.length ?? 0,
  });

  const addTech = (value: string): void => {
    const tag = value.trim();
    if (tag && !techStack.includes(tag) && techStack.length < MAX_TECH_STACK_TAGS) {
      setTechStack([...techStack, tag]);
    }
    setTechDraft('');
  };

  const submit = (publish: boolean) =>
    handleSubmit((values) => save.mutate({ values, publish }))();

  return (
    <form
      className="flex flex-col gap-5 pb-24"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(false);
      }}
      noValidate
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={post ? `/posts/${post.slug}` : '/'}
          className="press inline-flex items-center gap-1.5 font-display text-[13.5px] font-medium text-ink-muted transition-colors hover:text-ink"
        >
          <ArrowLeft size={15} aria-hidden /> Back
        </Link>
        <div className="flex items-center gap-2">
          <h1 className="font-display text-[19px] font-bold tracking-tight text-ink">
            {isEditing ? 'Edit project' : 'New project'}
          </h1>
          <StatusPill status={post?.status ?? 'draft'} />
        </div>
        <span className="ml-auto" />
      </div>

      {/* The title is the heading. Borderless, display face, page-sized — what
          you type is what the post will look like. */}
      <div>
        <input
          {...register('title')}
          maxLength={MAX_TITLE_LENGTH}
          placeholder="Give your project a clear, specific title"
          aria-label="Project title"
          className={cn(
            'w-full border-b bg-transparent pb-2.5 font-display text-[24px] font-bold tracking-tight text-ink outline-none transition-colors sm:text-[28px]',
            'placeholder:text-ink-muted/45',
            formState.errors.title ? 'border-danger' : 'border-edge focus:border-accent/60',
          )}
        />
        <div className="mt-1.5 flex items-center justify-between gap-3">
          {formState.errors.title ? (
            <p className="font-mono text-[11px] text-danger">{formState.errors.title.message}</p>
          ) : (
            <span />
          )}
          <span className="font-mono text-[10.5px] text-ink-muted">
            {title.length}/{MAX_TITLE_LENGTH}
          </span>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {/* Source and preview, side by side above `lg` and tabbed below it —
              two 300px columns on a phone is two unusable columns. */}
          <div className="lg:hidden">
            <div className="inline-flex rounded-pill border border-edge p-0.5">
              {(['write', 'preview'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMobileTab(value)}
                  className={cn(
                    'press h-7 rounded-pill px-3.5 font-display text-[12.5px] font-semibold capitalize transition-colors',
                    mobileTab === value ? 'bg-accent text-accent-ink' : 'text-ink-muted',
                  )}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              label="Markdown"
              meta={`${description.length} chars`}
              className={cn(mobileTab === 'write' ? 'flex' : 'hidden', 'lg:flex')}
            >
              <textarea
                {...register('description')}
                rows={16}
                placeholder={
                  '## Why this exists\n\nWhat problem does it solve, and for whom?\n\n## How it is built\n\n- the interesting decision\n- the thing that was hard'
                }
                className="min-h-[22rem] w-full flex-1 resize-y bg-transparent p-3.5 font-mono text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-ink-muted/45"
              />
            </Panel>

            <Panel
              label="Preview"
              meta="live"
              className={cn(mobileTab === 'preview' ? 'flex' : 'hidden', 'lg:flex')}
            >
              <div className="min-h-[22rem] w-full flex-1 overflow-y-auto p-3.5">
                {description.trim() ? (
                  <Markdown>{description}</Markdown>
                ) : (
                  <p className="font-mono text-[12px] text-ink-muted">
                    Nothing to preview yet. Markdown renders here as you type.
                  </p>
                )}
              </div>
            </Panel>
          </div>

          {formState.errors.description && (
            <p className="font-mono text-[11px] text-danger">
              {formState.errors.description.message}
            </p>
          )}
          {!formState.errors.description && description.length < MIN_DESCRIPTION_LENGTH && (
            <p className="font-mono text-[11px] text-ink-muted">
              {MIN_DESCRIPTION_LENGTH - description.length} more characters needed before this can
              be saved.
            </p>
          )}

          <section className="flex flex-col gap-4 rounded-panel border border-edge bg-surface p-4 sm:p-5">
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-ink">
              Project details
            </h2>

            <Field label="Project type" error={formState.errors.projectType?.message} required>
              <div className="flex flex-wrap gap-2">
                {PROJECT_TYPES.map((type) => (
                  <label
                    key={type}
                    className={cn(
                      'press h-8 cursor-pointer rounded-pill border px-3.5 font-display text-[12.5px] font-semibold leading-8 transition-colors',
                      projectType === type
                        ? 'border-accent/60 bg-accent-tint text-accent'
                        : 'border-edge text-ink-muted hover:text-ink',
                    )}
                  >
                    <input
                      {...register('projectType')}
                      type="radio"
                      value={type}
                      className="sr-only"
                    />
                    {PROJECT_TYPE_LABELS[type]}
                  </label>
                ))}
              </div>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Department" error={formState.errors.department?.message} required>
                <input
                  {...register('department')}
                  placeholder="Computer Science"
                  className={inputClass}
                />
              </Field>
              <Field
                label="Semester built in"
                error={formState.errors.semesterBuilt?.message}
                required
              >
                <input
                  {...register('semesterBuilt', { valueAsNumber: true })}
                  type="number"
                  min={1}
                  max={8}
                  className={inputClass}
                />
              </Field>
            </div>

            <Field label="Tech stack" hint={`Type and press enter. Up to ${MAX_TECH_STACK_TAGS}.`}>
              <div
                className={cn(
                  'flex min-h-[2.5rem] flex-wrap items-center gap-1.5 rounded-control border border-edge bg-well px-2 py-1.5',
                  'focus-within:border-accent/60',
                )}
              >
                {techStack.map((tech) => (
                  <span
                    key={tech}
                    className="inline-flex h-[22px] items-center gap-1 rounded-pill bg-accent-tint px-2.5 font-mono text-[11px] text-accent"
                  >
                    {tech}
                    <button
                      type="button"
                      aria-label={`Remove ${tech}`}
                      onClick={() => setTechStack(techStack.filter((t) => t !== tech))}
                      className="press opacity-70 hover:opacity-100"
                    >
                      <X size={11} aria-hidden />
                    </button>
                  </span>
                ))}
                <input
                  value={techDraft}
                  onChange={(event) => setTechDraft(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter adds a tag; it must not submit the whole form.
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addTech(techDraft);
                    }
                    // Backspace on an empty box removes the last tag, which is
                    // what every token input people already use does.
                    if (event.key === 'Backspace' && techDraft === '' && techStack.length > 0) {
                      setTechStack(techStack.slice(0, -1));
                    }
                  }}
                  onBlur={() => techDraft.trim() && addTech(techDraft)}
                  list="tech-suggestions"
                  aria-label="Add a technology"
                  placeholder={techStack.length === 0 ? 'React, Postgres, ESP32…' : ''}
                  disabled={techStack.length >= MAX_TECH_STACK_TAGS}
                  className="min-w-[8rem] flex-1 bg-transparent px-1 text-[13.5px] text-ink outline-none placeholder:text-ink-muted/70"
                />
                <datalist id="tech-suggestions">
                  {TECH_STACK_SUGGESTIONS.map((tech) => (
                    <option key={tech} value={tech} />
                  ))}
                </datalist>
              </div>
            </Field>

            <Field label="Domain" hint="Optional — the same tag list rooms use.">
              <select {...register('domain')} className={inputClass} defaultValue="">
                <option value="">No domain</option>
                {DOMAIN_TAGS.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="GitHub repository"
                optional
                error={formState.errors.githubUrl?.message}
                icon={<Github size={13} aria-hidden />}
              >
                <input
                  {...register('githubUrl')}
                  placeholder="https://github.com/you/project"
                  className={cn(inputClass, 'pl-8')}
                />
              </Field>
              <Field
                label="Live demo URL"
                optional
                error={formState.errors.demoUrl?.message}
                icon={<ExternalLink size={13} aria-hidden />}
              >
                <input
                  {...register('demoUrl')}
                  placeholder="https://your-project.app"
                  className={cn(inputClass, 'pl-8')}
                />
              </Field>
              <Field label="Demo video" optional error={formState.errors.demoVideoUrl?.message}>
                <input
                  {...register('demoVideoUrl')}
                  placeholder="https://youtu.be/…"
                  className={inputClass}
                />
              </Field>
              {/* Uploading lands with the droplet (sharp re-encode, Nginx
                  served); today this is an external link, exactly like the
                  demo video. The preview below is what makes that workable —
                  a pasted URL you cannot see is a URL you cannot check. */}
              <Field label="Cover image URL" optional error={formState.errors.coverImageUrl?.message}>
                <input
                  {...register('coverImageUrl')}
                  placeholder="https://…/cover.png"
                  className={inputClass}
                />
              </Field>
            </div>

            <CoverPreview url={coverImageUrl} onClear={() => setValue('coverImageUrl', undefined)} />
          </section>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          <ReadinessChecklist readiness={readiness} />
          {post ? (
            <TeamSection post={post} slugKey={postId ?? ''} />
          ) : (
            <p className="rounded-panel border border-dashed border-edge p-4 font-mono text-[11px] leading-relaxed text-ink-muted">
              Save the draft first — team invitations open once the project exists.
            </p>
          )}
        </aside>
      </div>

      {/* Sticky action bar, as the design has it: the two things you can do
          with a draft stay reachable however long the form gets. */}
      <div className="fixed inset-x-0 bottom-0 z-header border-t border-edge bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          <p className="font-mono text-[11px] text-ink-muted">
            {readinessScoreLabel(readiness)}
          </p>
          {save.isError && (
            <p className="w-full font-mono text-[11px] text-danger sm:w-auto">
              {save.error instanceof ApiError ? save.error.message : 'Saving failed.'}
            </p>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button type="submit" variant="secondary" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : isEditing ? 'Save changes' : 'Save draft'}
            </Button>
            {(!post || post.status === 'draft') && (
              <Button
                type="button"
                disabled={save.isPending}
                onClick={() => void submit(true)}
              >
                Publish
              </Button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}

function readinessScoreLabel(readiness: Record<string, boolean>): string {
  const values = Object.values(readiness);
  const done = values.filter(Boolean).length;
  return `${done} / ${values.length} readiness items complete`;
}

/** A titled pane with the design's mono header strip. */
function Panel({
  label,
  meta,
  className,
  children,
}: {
  label: string;
  meta: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'min-w-0 flex-col overflow-hidden rounded-panel border border-edge bg-surface',
        className,
      )}
    >
      <div className="flex items-center justify-between border-b border-edge px-3.5 py-2">
        <span className="font-mono text-[10.5px] uppercase tracking-wide text-ink-muted">
          {label}
        </span>
        <span className="font-mono text-[10.5px] text-ink-muted">{meta}</span>
      </div>
      {children}
    </div>
  );
}

function CoverPreview({ url, onClear }: { url: string; onClear: () => void }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);

  if (!url.trim()) return null;
  return (
    <div className="relative overflow-hidden rounded-panel border border-edge bg-well">
      {broken ? (
        <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-ink-muted">
          <ImageOff size={22} strokeWidth={1.25} aria-hidden />
          <p className="font-mono text-[11px]">That image did not load.</p>
        </div>
      ) : (
        <img
          src={url}
          alt="Cover preview"
          onError={() => setBroken(true)}
          className="aspect-video w-full object-cover"
        />
      )}
      <button
        type="button"
        onClick={onClear}
        className="press absolute right-2 top-2 inline-flex items-center gap-1 rounded-pill bg-surface/90 px-2.5 py-1 font-mono text-[11px] text-ink-muted backdrop-blur hover:text-ink"
      >
        <X size={11} aria-hidden /> remove
      </button>
    </div>
  );
}

const inputClass =
  'h-9 w-full rounded-control border border-edge bg-well px-3 text-[13.5px] text-ink placeholder:text-ink-muted/60 focus:border-accent/60 focus:outline-none';

function Field({
  label,
  hint,
  error,
  required,
  optional,
  icon,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  optional?: boolean;
  /** Rendered inside the control, on the left. The input needs `pl-8`. */
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label className="font-display text-[12.5px] font-medium text-ink">
          {label}
          {required && <span className="text-accent"> *</span>}
        </label>
        {optional && <span className="font-mono text-[10.5px] text-ink-muted">optional</span>}
      </div>
      <div className="relative">
        {icon && (
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted">
            {icon}
          </span>
        )}
        {children}
      </div>
      {error ? (
        <p className="font-mono text-[11px] text-danger">{error}</p>
      ) : (
        hint && <p className="font-mono text-[10.5px] text-ink-muted">{hint}</p>
      )}
    </div>
  );
}
