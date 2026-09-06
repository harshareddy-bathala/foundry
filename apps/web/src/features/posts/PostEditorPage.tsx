import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import {
  createPostSchema,
  DOMAIN_TAGS,
  MAX_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  PROJECT_TYPES,
  PROJECT_TYPE_LABELS,
  TECH_STACK_SUGGESTIONS,
  type CreatePostInput,
} from '@retry/types';
import { Button } from '../../components/ui/button.js';
import { ErrorState, RouteFallback } from '../../components/ui/states.js';
import { ApiError } from '../../lib/api.js';
import { cn } from '../../lib/cn.js';
import { useAuth } from '../auth/AuthContext.js';
import { postsApi, postKeys } from './api.js';
import { ReadinessChecklist } from './ReadinessChecklist.js';
import { TeamSection } from './TeamSection.js';

// One form for both /posts/new and /posts/:id/edit. The same Zod schema the API
// validates with resolves this form (CONVENTIONS.md §4), so a rule cannot be
// enforced on one side and forgotten on the other.

export default function PostEditorPage() {
  const { postId } = useParams();
  const isEditing = Boolean(postId);
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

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
  const { register, handleSubmit, reset, formState, watch } = form;

  const [techStack, setTechStack] = useState<string[]>([]);
  const [techDraft, setTechDraft] = useState('');

  // Fill the form once the post arrives. Keyed on the id so switching posts
  // without unmounting still refills.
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
    mutationFn: (values: CreatePostInput) => {
      const payload = { ...values, techStack };
      return isEditing && postId
        ? postsApi.update(postId, payload)
        : postsApi.create(payload);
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

  const description = watch('description') ?? '';

  const addTech = (value: string) => {
    const tag = value.trim();
    if (tag && !techStack.includes(tag) && techStack.length < 10) setTechStack([...techStack, tag]);
    setTechDraft('');
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
      <form
        className="flex flex-col gap-5"
        onSubmit={handleSubmit((values) => save.mutate(values))}
        noValidate
      >
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-xl font-semibold text-ink">
            {isEditing ? 'Edit project' : 'New project'}
          </h1>
          {post && (
            <Link to={`/posts/${post.slug}`} className="text-sm text-ink-muted hover:text-ink">
              Cancel
            </Link>
          )}
        </div>

        <Field label="Title" error={formState.errors.title?.message} required>
          <input
            {...register('title')}
            maxLength={MAX_TITLE_LENGTH}
            placeholder="Smart Attendance System"
            className={inputClass}
          />
        </Field>

        <Field
          label="Description"
          error={formState.errors.description?.message}
          required
          hint={`${description.length} / ${MIN_DESCRIPTION_LENGTH} characters minimum`}
        >
          <textarea
            {...register('description')}
            rows={10}
            placeholder="What does it do, who is it for, and what was hard about building it?"
            className={cn(inputClass, 'resize-y font-sans leading-relaxed')}
          />
        </Field>

        <Field label="Project type" error={formState.errors.projectType?.message} required>
          <div className="flex flex-wrap gap-2">
            {PROJECT_TYPES.map((type) => (
              <label
                key={type}
                className={cn(
                  'press cursor-pointer rounded-pill border px-3 py-1.5 text-sm',
                  watch('projectType') === type
                    ? 'border-accent bg-accent-tint text-accent'
                    : 'border-edge text-ink-muted hover:text-ink',
                )}
              >
                <input {...register('projectType')} type="radio" value={type} className="sr-only" />
                {PROJECT_TYPE_LABELS[type]}
              </label>
            ))}
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Department" error={formState.errors.department?.message} required>
            <input {...register('department')} placeholder="Computer Science" className={inputClass} />
          </Field>
          <Field label="Semester built in" error={formState.errors.semesterBuilt?.message} required>
            <input
              {...register('semesterBuilt', { valueAsNumber: true })}
              type="number"
              min={1}
              max={8}
              className={inputClass}
            />
          </Field>
        </div>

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

        <Field label="Tech stack" hint="Pick from the list or type your own. Up to 10.">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5">
              {techStack.map((tech) => (
                <span
                  key={tech}
                  className="inline-flex items-center gap-1 rounded-pill bg-accent-tint px-2.5 py-0.5 font-mono text-[11px] text-accent"
                >
                  {tech}
                  <button
                    type="button"
                    aria-label={`Remove ${tech}`}
                    onClick={() => setTechStack(techStack.filter((t) => t !== tech))}
                  >
                    <X size={11} aria-hidden />
                  </button>
                </span>
              ))}
            </div>
            <input
              value={techDraft}
              onChange={(event) => setTechDraft(event.target.value)}
              onKeyDown={(event) => {
                // Enter adds a tag; it must not submit the whole form.
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addTech(techDraft);
                }
              }}
              list="tech-suggestions"
              placeholder="React, Postgres, ESP32…"
              className={inputClass}
            />
            <datalist id="tech-suggestions">
              {TECH_STACK_SUGGESTIONS.map((tech) => (
                <option key={tech} value={tech} />
              ))}
            </datalist>
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="GitHub repository" error={formState.errors.githubUrl?.message}>
            <input {...register('githubUrl')} placeholder="https://github.com/…" className={inputClass} />
          </Field>
          <Field label="Live demo URL" error={formState.errors.demoUrl?.message}>
            <input {...register('demoUrl')} placeholder="https://…" className={inputClass} />
          </Field>
          <Field label="Demo video" error={formState.errors.demoVideoUrl?.message}>
            <input {...register('demoVideoUrl')} placeholder="https://youtu.be/…" className={inputClass} />
          </Field>
          {/* Uploading lands with the droplet (sharp re-encode, Nginx-served);
              today this is an external link, exactly like the demo video. */}
          <Field label="Cover image URL" error={formState.errors.coverImageUrl?.message}>
            <input {...register('coverImageUrl')} placeholder="https://…" className={inputClass} />
          </Field>
        </div>

        {save.isError && (
          <p className="text-sm text-danger">
            {save.error instanceof ApiError ? save.error.message : 'Saving failed.'}
          </p>
        )}

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {isEditing ? 'Save changes' : 'Create draft'}
          </Button>
          <p className="font-mono text-[11px] text-ink-muted">
            {isEditing ? 'Publishing happens from the project page.' : 'Saved as a draft first.'}
          </p>
        </div>
      </form>

      <aside className="flex flex-col gap-4">
        {/* Both panels need a saved post: a checklist about a project that does
            not exist yet has nothing to check. */}
        {post?.readiness && <ReadinessChecklist readiness={post.readiness} />}
        {post && <TeamSection post={post} slugKey={postId ?? ''} />}
        {!post && (
          <p className="rounded-panel border border-dashed border-edge p-4 text-xs text-ink-muted">
            Create the draft first — the readiness checklist and team invitations open once it
            exists.
          </p>
        )}
      </aside>
    </div>
  );
}

// Same chrome as the auth fields, so a control does not change shape between
// signing up and posting a project.
const inputClass =
  'w-full rounded-control border border-edge bg-well px-3 py-2 text-sm text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none';

function Field({
  label,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="font-display text-[13px] font-medium text-ink">
        {label}
        {required && <span className="text-accent"> *</span>}
      </label>
      {children}
      {error ? (
        <p className="font-mono text-[11px] text-danger">{error}</p>
      ) : (
        hint && <p className="font-mono text-[11px] text-ink-muted">{hint}</p>
      )}
    </div>
  );
}
