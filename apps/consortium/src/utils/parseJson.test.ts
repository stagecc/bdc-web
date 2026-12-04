import { describe, expect, it } from 'vitest';
import { parseNestedMarkdownTabs } from './parseJson';

function parseRuns(...contents: string[]) {
  return parseNestedMarkdownTabs({
    title: 'Example',
    body: {
      content: [
        {
          paragraph: {
            elements: contents.map((content) => ({ textRun: { content } })),
          },
        },
      ],
    },
  })[0].content;
}

describe('Google Docs text normalization', () => {
  it('removes unsupported control characters while preserving tabs and Unicode', () => {
    expect(
      parseRuns('A\u0000\u0008\u000c\u000e\u001f\u007f\tB café 🧬\n'),
    ).toBe('A\tB café 🧬');
  });

  it('preserves internal soft breaks and normalizes carriage returns', () => {
    expect(parseRuns('first\u000bsecond\r\nthird\n')).toBe(
      'first\nsecond\nthird',
    );
  });

  it('preserves trailing soft breaks between text runs as Markdown hard breaks', () => {
    expect(parseRuns('first\u000b\u000b', 'second\n')).toBe(
      'first  \n  \nsecond',
    );
  });

  it('rejects responses that are not document objects', () => {
    for (const input of [null, undefined, 'unavailable', []]) {
      expect(() => parseNestedMarkdownTabs(input)).toThrow(
        'Invalid Google Docs response',
      );
    }
  });
});
