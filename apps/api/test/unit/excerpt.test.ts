import { describe, expect, it } from 'vitest';
import { plainTextOf } from '../../src/services/posts.service.js';

// The card shows a snippet of a Markdown body. Slicing the raw source put
// `## Why this exists` and `**ten minutes**` onto the card, where the syntax
// was louder than the sentence.

describe('plainTextOf', () => {
  it('drops heading markers and keeps the heading text', () => {
    expect(plainTextOf('## Why this exists\n\nBecause labs.')).toBe(
      'Why this exists Because labs.',
    );
  });

  it('unwraps bold, italic, strikethrough and inline code', () => {
    expect(plainTextOf('It costs **ten minutes**, _every_ ~~week~~ session in `lab-3`.')).toBe(
      'It costs ten minutes, every week session in lab-3.',
    );
  });

  it('keeps link text and drops the URL', () => {
    expect(plainTextOf('See [the repo](https://github.com/a/b) for details.')).toBe(
      'See the repo for details.',
    );
  });

  it('drops an image entirely, alt text included', () => {
    // An image's alt text describes a picture the card is not showing.
    expect(plainTextOf('![a wiring diagram](/x.png) The rig runs on 5V.')).toBe(
      'The rig runs on 5V.',
    );
  });

  it('removes fenced code without mangling what follows', () => {
    const md = 'Run it:\n\n```bash\npnpm dev --port 3000 # **not** bold\n```\n\nThen open it.';
    expect(plainTextOf(md)).toBe('Run it: Then open it.');
  });

  it('flattens bullet, numbered and quoted lines into prose', () => {
    const md = '- reads the room\n- matches faces\n\n1. first\n2. second\n\n> a note';
    expect(plainTextOf(md)).toBe('reads the room matches faces first second a note');
  });

  it('leaves a hash that is part of a sentence alone', () => {
    // Only line-leading hashes are headings; issue #42 is words.
    expect(plainTextOf('Fixes issue #42 in the roster.')).toBe('Fixes issue #42 in the roster.');
  });

  it('returns plain prose unchanged apart from whitespace', () => {
    expect(plainTextOf('  Two   spaces\nand a newline.  ')).toBe('Two spaces and a newline.');
  });
});
