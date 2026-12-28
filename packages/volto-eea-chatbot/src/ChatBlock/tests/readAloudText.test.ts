import {
  markdownToPlainText,
  markdownToSentences,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudText';

describe('readAloudText', () => {
  it('returns empty output for empty or whitespace-only markdown', () => {
    expect(markdownToSentences('')).toEqual([]);
    expect(markdownToSentences('   \n\n  ')).toEqual([]);
    expect(markdownToPlainText('')).toBe('');
  });

  it('splits prose into individual sentences', () => {
    const md =
      'Air quality in Europe has improved. Particulate matter remains a concern! What can cities do?';
    expect(markdownToSentences(md)).toEqual([
      'Air quality in Europe has improved.',
      'Particulate matter remains a concern!',
      'What can cities do?',
    ]);
  });

  it('drops bracketed citation markers [1], [[2]](url), [3, 4], and {{5}}, while keeping bare numeric link labels like [2022](url)', () => {
    const md =
      'Emissions fell by 30% [1]. Further cuts are planned [[2]](https://example.org/doc) and verified [3, 4]{{5}}! In [2022](https://eea.europa.eu/report) levels dropped.';
    expect(markdownToSentences(md)).toEqual([
      'Emissions fell by 30%.',
      'Further cuts are planned and verified!',
      'In 2022 levels dropped.',
    ]);
  });

  it('reads link labels and drops link URLs and bare URLs', () => {
    const md =
      'Read the [European Environment Agency](https://www.eea.europa.eu) report. Visit https://example.com/path?a=1 for data, or <https://other.example.org>, or www.eea.europa.eu/news.';
    const sentences = markdownToSentences(md);
    expect(sentences).toEqual([
      'Read the European Environment Agency report.',
      'Visit for data, or, or.',
    ]);
    expect(sentences.join(' ')).not.toMatch(/https?:\/\/|www\./);
  });

  it('drops links whose label is itself a URL', () => {
    const md =
      'Details at [https://eea.europa.eu/report](https://eea.europa.eu/report). Clean sentence.';
    expect(markdownToSentences(md)).toEqual(['Details at.', 'Clean sentence.']);
  });

  it('drops fenced and indented code blocks, images, and raw HTML', () => {
    const md = [
      'Before code.',
      '',
      '```python',
      'print("do not read this")',
      '```',
      '',
      '    indented_code_block()',
      '',
      '![Air quality chart](https://example.com/chart.png)',
      '',
      '<div class="note">Raw html block</div>',
      '',
      'After <span>inline html</span> code.',
    ].join('\n');

    const sentences = markdownToSentences(md);
    expect(sentences).toEqual(['Before code.', 'After inline html code.']);
  });

  it('reads headings, bold/italic formatting, blockquotes, and list items', () => {
    const md = [
      '## Key findings',
      '',
      'Concentrations of **PM2.5** fell *significantly*.',
      '',
      '- Transport emissions declined',
      '- Energy efficiency improved',
      '  - Especially in buildings',
      '',
      '> Clean air saves lives.',
    ].join('\n');

    expect(markdownToSentences(md)).toEqual([
      'Key findings',
      'Concentrations of PM2.5 fell significantly.',
      'Transport emissions declined',
      'Energy efficiency improved',
      'Especially in buildings',
      'Clean air saves lives.',
    ]);
  });

  it('reads table cells row by row without table syntax', () => {
    const md = [
      '| Country | Reduction |',
      '| --- | ---: |',
      '| Denmark | 40% |',
      '| Sweden | 45% |',
    ].join('\n');

    const sentences = markdownToSentences(md);
    expect(sentences).toEqual([
      'Country, Reduction',
      'Denmark, 40%',
      'Sweden, 45%',
    ]);
    expect(sentences.join(' ')).not.toContain('|');
    expect(sentences.join(' ')).not.toContain('---');
  });

  it('cleans empty brackets, stray spaces before closing brackets, and skips punctuation-only lines after stripping URLs and citations', () => {
    const md = [
      'EEA (https://eea.europa.eu) says air is cleaner (see [1]).',
      '',
      'https://eea.europa.eu.',
      '',
      '[2]',
    ].join('\n');

    expect(markdownToSentences(md)).toEqual(['EEA says air is cleaner (see).']);
  });

  it('falls back to punctuation splitting when Intl.Segmenter is unavailable without splitting decimals', () => {
    const originalSegmenter = Intl.Segmenter;
    Object.defineProperty(Intl, 'Segmenter', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const md = 'PM2.5 fell by 3.4%. First sentence? Second sentence! Third.';
      expect(markdownToSentences(md)).toEqual([
        'PM2.5 fell by 3.4%.',
        'First sentence?',
        'Second sentence!',
        'Third.',
      ]);
    } finally {
      Object.defineProperty(Intl, 'Segmenter', {
        value: originalSegmenter,
        configurable: true,
        writable: true,
      });
    }
  });

  it('handles Firefox Android and malformed locale tags safely in Intl.Segmenter', () => {
    expect(
      markdownToSentences('First sentence. Second sentence.', {
        locale: 'eng-US-f000',
      }),
    ).toEqual(['First sentence.', 'Second sentence.']);

    expect(
      markdownToSentences('First sentence. Second sentence.', {
        locale: '!!!invalid!!!',
      }),
    ).toEqual(['First sentence.', 'Second sentence.']);
  });

  it('caps very long sentences at a comma or word boundary', () => {
    const longWithComma =
      'Air pollution affects human health across European cities, ' +
      'causing respiratory illness and cardiovascular disease in vulnerable populations, ' +
      'while also damaging ecosystems and reducing crop yields across agricultural regions.';

    const parts = markdownToSentences(longWithComma, { maxLength: 100 });
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(100);
    }
    expect(parts[0]).toMatch(/,$/);

    const longNoComma = 'word '.repeat(35).trim() + '.';
    const wordParts = markdownToSentences(longNoComma, { maxLength: 60 });
    expect(wordParts.length).toBeGreaterThan(2);
    for (const part of wordParts) {
      expect(part.length).toBeLessThanOrEqual(60);
      expect(part).not.toMatch(/^\s|\s$/);
    }
    expect(wordParts.join(' ')).toBe(longNoComma);
  });

  it('produces clean plain text for language detection', () => {
    const md =
      '# Bericht\n\nDie Luftqualität in Europa hat sich verbessert [1].\n\n```js\nconst x = 1;\n```';
    expect(markdownToPlainText(md)).toBe(
      'Bericht\nDie Luftqualität in Europa hat sich verbessert.',
    );
  });

  it('decodes valid numeric entities and drops out-of-range numeric entities without throwing', () => {
    const md =
      'Valid &#65;&#x2014;B. Invalid &#9999999; and &#x110000; and &#55296; stay safe.';
    expect(() => markdownToPlainText(md)).not.toThrow();
    expect(markdownToSentences(md)).toEqual([
      'Valid A—B.',
      'Invalid and and stay safe.',
    ]);
  });
});
