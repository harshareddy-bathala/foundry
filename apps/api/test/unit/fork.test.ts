import { describe, expect, it } from 'vitest';
import { MAX_TITLE_LENGTH } from '@retry/types';
import { forkDescription, forkTitle, plainTextOf } from '../../src/services/posts.service.js';

// FR-LINEAGE-02's two prefilled fields, which are the only part of forking that
// is pure enough to test without a database — and the part most likely to hand
// a student a form that is already invalid.

describe('forkTitle', () => {
  it('appends the suffix', () => {
    expect(forkTitle('Smart Attendance')).toBe('Smart Attendance — fork');
  });

  it('stays inside the title limit the editor enforces', () => {
    const long = 'A'.repeat(MAX_TITLE_LENGTH);
    const forked = forkTitle(long);
    // Otherwise the fork opens with a validation error on a field nobody typed in.
    expect(forked.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(forked.endsWith(' — fork')).toBe(true);
  });

  it('does not leave a dangling space before the suffix', () => {
    const long = `${'word '.repeat(20)}end`;
    expect(forkTitle(long)).not.toContain('  — fork');
  });
});

describe('forkDescription', () => {
  const rationale =
    'I want to replace the polling loop with a websocket and add offline support.';
  const body = forkDescription('Bus Route Live Tracker', 'Priya Nair', rationale);

  it('attributes the parent and carries the rationale', () => {
    expect(body).toContain('Bus Route Live Tracker');
    expect(body).toContain('Priya Nair');
    expect(body).toContain(rationale);
  });

  it('clears the description floor on its own', () => {
    // A fork whose starting body is too short to save is a fork that cannot be
    // published without the student first deleting the scaffolding.
    expect(body.trim().length).toBeGreaterThanOrEqual(100);
  });

  it('reads as prose once the card strips the markdown', () => {
    // The excerpt is plain text, so a heading directly above the rationale
    // becomes a fragment welded onto the next sentence.
    const plain = plainTextOf(body);
    expect(plain.startsWith('Forked from Bus Route Live Tracker by Priya Nair.')).toBe(true);
    expect(plain).toContain(`Priya Nair. ${rationale.slice(0, 20)}`);
  });
});
