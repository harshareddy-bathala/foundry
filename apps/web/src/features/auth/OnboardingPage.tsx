import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router-dom';
import { onboardingSchema, type AuthUser, type OnboardingInput } from '@retry/types';
import {
  AuthLayout,
  AuthPanel,
  Button,
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from '../../components/ui.js';
import { api, ApiError } from '../../lib/api.js';
import { useAuth } from './AuthContext.js';

const DEPARTMENTS = ['CSE', 'ECE', 'EEE', 'ME', 'TDM', 'MC'];
const SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8];

// FR-AUTH-04: first-login profile form (onboarding frame — name/department/batch/semester/bio)
export function OnboardingPage() {
  const { user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<OnboardingInput>({
    resolver: zodResolver(onboardingSchema),
    defaultValues: { name: user?.name ?? '', semester: undefined },
  });

  const onSubmit = handleSubmit(async (input) => {
    setFormError(null);
    try {
      const { user: updated } = await api.post<{ user: AuthUser }>('/auth/onboarding', input);
      refreshUser(updated);
      navigate('/', { replace: true });
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    }
  });

  return (
    <AuthLayout>
      <AuthPanel className="max-w-[420px]">
        <h2 className="font-display text-[19px] font-semibold text-ink">Set up your profile</h2>
        <p className="mt-1 text-sm text-ink-muted">
          This is what other students and faculty will see on your posts.
        </p>
        <form onSubmit={(e) => void onSubmit(e)} className="mt-5 flex flex-col gap-4" noValidate>
          <TextField label="Full name" autoComplete="name" error={errors.name?.message} {...register('name')} />
          {/* Stacks below 420px: two selects side by side at 375px leaves each
              about 150px wide, which truncates every department label. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label="Department"
              defaultValue=""
              error={errors.department?.message}
              {...register('department')}
            >
              <option value="" disabled>
                Select…
              </option>
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Batch year"
              placeholder="2023-2026"
              error={errors.batchYear?.message}
              {...register('batchYear')}
            />
          </div>
          <SelectField
            label="Current semester"
            defaultValue=""
            error={errors.semester?.message}
            {...register('semester', { valueAsNumber: true })}
          >
            <option value="" disabled>
              Select…
            </option>
            {SEMESTERS.map((n) => (
              <option key={n} value={n}>
                Semester {n}
              </option>
            ))}
          </SelectField>
          <TextAreaField
            label="Short bio"
            rows={3}
            placeholder="building small tools for lab work · interested in embedded + ML"
            hint="one line — what you build or what you're into"
            error={errors.bio?.message}
            {...register('bio')}
          />
          <FormError message={formError} />
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : 'Finish setup'}
          </Button>
        </form>
      </AuthPanel>
    </AuthLayout>
  );
}
