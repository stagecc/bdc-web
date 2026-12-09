import { describe, expect, it } from 'vitest';
import {
  estimateReadingTimeFromMarkdown,
  formatReadingTime,
} from './reading-time-from-markdown';

describe('estimateReadingTimeFromMarkdown', () => {
  it('returns a minimum of 1 minute for empty content', () => {
    expect(estimateReadingTimeFromMarkdown()).toBe(1);
    expect(estimateReadingTimeFromMarkdown('')).toBe(1);
  });

  it('rounds up based on a 200 word per minute reading speed', () => {
    const markdown = Array.from(
      { length: 201 },
      (_, index) => `word${index}`,
    ).join(' ');

    expect(estimateReadingTimeFromMarkdown(markdown)).toBe(2);
  });

  it('counts readable markdown text and ignores images and code blocks', () => {
    const markdown = `
# Update headline

Read the [release notes](https://example.org) for more details.

![Decorative image](https://example.org/image.png)

> New **features** are now available.



\`\`\`ts
const hidden = 'this should not count';
console.log(hidden);
\`\`\`
`;

    expect(estimateReadingTimeFromMarkdown(markdown)).toBe(1);
  });
});

describe('formatReadingTime', () => {
  it('formats reading time for display', () => {
    expect(formatReadingTime(1)).toBe('1 min read');
    expect(formatReadingTime(3)).toBe('3 min read');
  });
});
