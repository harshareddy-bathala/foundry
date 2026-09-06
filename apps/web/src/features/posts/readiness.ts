import type { ReadinessDto } from '@retry/types';

// FR-POST-08. The rules are named and ordered here so the panel and its test
// agree about what the checklist says, and in what order.

export type ReadinessItem = {
  key: keyof ReadinessDto;
  label: string;
  /** What to do about it, shown only while the item is unchecked. */
  hint: string;
};

export const READINESS_ITEMS: readonly ReadinessItem[] = [
  { key: 'hasTitle', label: 'Title set', hint: 'Give the project a name.' },
  {
    key: 'hasDescription',
    label: 'Description is long enough',
    hint: 'At least 100 characters — what it does and why.',
  },
  { key: 'hasTechStack', label: 'Tech stack tagged', hint: 'Add at least one technology.' },
  { key: 'hasGithubUrl', label: 'GitHub repository linked', hint: 'Paste the repo URL.' },
  { key: 'hasDemoUrl', label: 'Demo URL added', hint: 'Link wherever it is deployed.' },
  { key: 'hasTeamMember', label: 'A teammate accepted', hint: 'Solo projects can skip this.' },
];

/** How many of the checks pass. Informational — nothing here blocks publishing. */
export function readinessScore(readiness: ReadinessDto): { done: number; total: number } {
  const values = READINESS_ITEMS.map((item) => readiness[item.key]);
  return { done: values.filter(Boolean).length, total: values.length };
}
