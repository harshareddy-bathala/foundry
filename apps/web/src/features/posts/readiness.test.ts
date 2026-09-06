import { describe, expect, it } from 'vitest';
import type { ReadinessDto } from '@retry/types';
import { READINESS_ITEMS, readinessScore } from './readiness.js';

const EMPTY: ReadinessDto = {
  hasTitle: false,
  hasDescription: false,
  hasTechStack: false,
  hasGithubUrl: false,
  hasDemoUrl: false,
  hasTeamMember: false,
};

describe('readiness checklist (FR-POST-08)', () => {
  it('names all six rules the requirement lists', () => {
    expect(READINESS_ITEMS).toHaveLength(6);
    expect(READINESS_ITEMS.map((i) => i.key)).toEqual(Object.keys(EMPTY));
  });

  it('counts nothing as done on an empty draft', () => {
    expect(readinessScore(EMPTY)).toEqual({ done: 0, total: 6 });
  });

  it('counts each passing rule', () => {
    expect(readinessScore({ ...EMPTY, hasTitle: true, hasDemoUrl: true })).toEqual({
      done: 2,
      total: 6,
    });
  });

  it('gives every unchecked rule something to act on', () => {
    // A checklist that says "incomplete" without saying what to do is a scold.
    for (const item of READINESS_ITEMS) expect(item.hint.length).toBeGreaterThan(0);
  });
});
