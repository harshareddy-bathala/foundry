import { describe, expect, it } from 'vitest';
import { buildPostSlug, slugCandidate, slugify } from '../../src/lib/slug.js';

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Smart Attendance System')).toBe('smart-attendance-system');
  });

  it('collapses punctuation runs rather than leaving empty segments', () => {
    expect(slugify('IoT-based   Water!! Monitor')).toBe('iot-based-water-monitor');
  });

  it('strips accents so one title cannot produce two links', () => {
    expect(slugify('Café Manager')).toBe(slugify('Cafe Manager'));
  });

  it('never returns an empty slug', () => {
    // A title in a non-Latin script transliterates to nothing here; the post
    // still needs a URL, and the author + year segments keep it unique enough.
    expect(slugify('日本語')).toBe('project');
  });

  it('never ends in a hyphen after truncation', () => {
    expect(slugify('a'.repeat(58) + ' word')).not.toMatch(/-$/);
  });
});

describe('buildPostSlug', () => {
  const when = new Date('2025-03-04T00:00:00.000Z');

  it('reads as a citation: title, first name, year (FR-POST-06)', () => {
    expect(buildPostSlug('Smart Attendance System', 'Harsha Reddy', when)).toBe(
      'smart-attendance-system-harsha-2025',
    );
  });

  it('uses only the first name, so a long full name cannot bloat the URL', () => {
    expect(buildPostSlug('Grid', 'Anita Rao Venkataraman', when)).toBe('grid-anita-2025');
  });

  it('omits an unusable name instead of emitting a double hyphen', () => {
    expect(buildPostSlug('Grid', '日本語', when)).toBe('grid-2025');
  });
});

describe('slugCandidate', () => {
  it('leaves the first attempt clean and numbers the rest from 2', () => {
    expect(slugCandidate('grid-anita-2025', 0)).toBe('grid-anita-2025');
    expect(slugCandidate('grid-anita-2025', 1)).toBe('grid-anita-2025-2');
    expect(slugCandidate('grid-anita-2025', 2)).toBe('grid-anita-2025-3');
  });
});
