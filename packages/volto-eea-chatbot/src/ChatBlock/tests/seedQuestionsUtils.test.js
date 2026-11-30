import {
  extractQuestions,
  extractRelatedQuestions,
  buildSeedPrompt,
  buildQuestionsPrompt,
  loadCachedSeedQuestions,
  readCachedSeedQuestions,
  saveCachedSeedQuestions,
  dedupeQuestions,
  normalizeTopics,
  sanitizeQuestionText,
  stripCitations,
  DEFAULT_SEED_QUESTIONS_COUNT,
  DEFAULT_SEED_QUESTIONS_CACHE_MINUTES,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/seedQuestions';

describe('seedQuestions utilities', () => {
  describe('extractQuestions', () => {
    it('returns empty array when input is empty or null', () => {
      expect(extractQuestions('')).toEqual([]);
      expect(extractQuestions(null)).toEqual([]);
      expect(extractQuestions(undefined)).toEqual([]);
    });

    it('returns empty array when response indicates no response', () => {
      expect(extractQuestions('NO_RESPONSE')).toEqual([]);
      expect(extractQuestions('There is no_response available.')).toEqual([]);
    });

    it('extracts questions from JSON array of strings', () => {
      const input = JSON.stringify([
        'What is climate change?',
        'How does air pollution affect health?',
      ]);
      expect(extractQuestions(input)).toEqual([
        'What is climate change?',
        'How does air pollution affect health?',
      ]);
    });

    it('extracts questions from JSON array of objects', () => {
      const input = JSON.stringify([
        { question: 'What is Natura 2000?' },
        { question: 'How are wetlands protected?' },
      ]);
      expect(extractQuestions(input)).toEqual([
        'What is Natura 2000?',
        'How are wetlands protected?',
      ]);
    });

    it('extracts questions from JSON object with questions array', () => {
      const input = JSON.stringify({
        questions: ['Question A', 'Question B'],
      });
      expect(extractQuestions(input)).toEqual(['Question A', 'Question B']);
    });

    it('extracts questions from numbered list format', () => {
      const input = `
        1. What is the greenhouse gas emission trend?
        2. How is biodiversity monitored?
        3. Which species are protected?
      `;
      expect(extractQuestions(input)).toEqual([
        'What is the greenhouse gas emission trend?',
        'How is biodiversity monitored?',
        'Which species are protected?',
      ]);
    });

    it('extracts questions from bullet points and dashes', () => {
      const input = `
        - What is the EU Green Deal?
        * How does circular economy work?
        • What are renewable energy targets?
      `;
      expect(extractQuestions(input)).toEqual([
        'What is the EU Green Deal?',
        'How does circular economy work?',
        'What are renewable energy targets?',
      ]);
    });

    it('handles mixed lines and trims extra whitespace', () => {
      const input = [
        '  1.   First question?  ',
        '  ',
        '  2. Second question?  ',
      ].join('\n');
      expect(extractQuestions(input)).toEqual([
        'First question?',
        'Second question?',
      ]);
    });

    it('strips markdown citation links and URLs from extracted questions', () => {
      const input = [
        'What sectors contributed the largest share of EU greenhouse gas emissions in 2020? [[2]](https://www.eea.europa.eu/en/analysis/publications/zero-pollution)  ',
        'What percentage of European bathing waters met quality requirements in 2021? [[3]](https://www.eea.europa.eu/en/analysis/publications/zero-pollution/health/water-pollution-and-health)',
        'What proportion of EU water abstraction is allocated to water reuse? [[6]](https://www.eea.europa.eu/en/newsroom/editorial/water-for-people-nature-and-the-economy)',
      ].join('\n');

      expect(extractQuestions(input)).toEqual([
        'What sectors contributed the largest share of EU greenhouse gas emissions in 2020?',
        'What percentage of European bathing waters met quality requirements in 2021?',
        'What proportion of EU water abstraction is allocated to water reuse?',
      ]);
    });

    it('strips citations when a persona name is also provided', () => {
      const input = 'What is climate change? [[1]](https://example.org/a) [2]';
      expect(extractQuestions(input, 'EEA Assistant')).toEqual([
        'What is climate change?',
      ]);
    });
  });

  describe('stripCitations', () => {
    it('returns empty string for invalid input', () => {
      expect(stripCitations('')).toBe('');
      expect(stripCitations(null)).toBe('');
      expect(stripCitations(undefined)).toBe('');
    });

    it('removes markdown citation links entirely', () => {
      expect(
        stripCitations(
          'Which pollutant matters most? [[2]](https://www.eea.europa.eu/x)',
        ),
      ).toBe('Which pollutant matters most?');
    });

    it('removes bracketed reference numbers', () => {
      expect(stripCitations('How is air quality measured? [1]')).toBe(
        'How is air quality measured?',
      );
      expect(stripCitations('How is air quality measured? [[1]] [2]')).toBe(
        'How is air quality measured?',
      );
      expect(stripCitations('How is air quality measured? [1, 2]')).toBe(
        'How is air quality measured?',
      );
    });

    it('removes bare URLs', () => {
      expect(
        stripCitations(
          'What is the target? https://www.eea.europa.eu/en/analysis/target',
        ),
      ).toBe('What is the target?');
    });

    it('keeps the label of non-citation markdown links', () => {
      expect(
        stripCitations('What is the [EU Green Deal](https://example.org)?'),
      ).toBe('What is the EU Green Deal?');
    });

    it('leaves plain questions untouched', () => {
      expect(stripCitations('How are wetlands protected?')).toBe(
        'How are wetlands protected?',
      );
    });
  });

  describe('extractRelatedQuestions', () => {
    it('returns array of RelatedQuestion objects for compatibility', () => {
      const input = `
        1. What is climate change?
        2. What is biodiversity?
      `;
      expect(extractRelatedQuestions(input)).toEqual([
        { question: 'What is climate change?' },
        { question: 'What is biodiversity?' },
      ]);
    });
  });

  describe('buildSeedPrompt', () => {
    it('builds prompt with persona only using description and forbidding persona name', () => {
      const prompt = buildSeedPrompt({
        persona: { name: 'Freshwater', description: 'European water data' },
      });
      expect(prompt).toContain(
        'Generate up to 4 questions that a user might ask about European water data',
      );
      expect(prompt).toContain('Do not mention or reference "Freshwater"');
    });

    it('builds prompt with persona name without description', () => {
      const prompt = buildSeedPrompt({
        persona: { name: 'Freshwater' },
        count: 5,
      });
      expect(prompt).toContain(
        'Generate up to 5 questions that a user might ask about Freshwater',
      );
      expect(prompt).toContain('Do not mention or reference "Freshwater"');
    });

    it('builds prompt with topics distributing questions evenly across topics', () => {
      const prompt = buildSeedPrompt({
        topics: ['Biodiversity', 'Air pollution'],
        count: 4,
      });
      expect(prompt).toContain('Generate exactly 4 starter questions');
      expect(prompt).toContain(
        'even distribution across the following topics:',
      );
      expect(prompt).toContain('- Biodiversity: 2 question(s)');
      expect(prompt).toContain('- Air pollution: 2 question(s)');
    });

    it('handles topics as newline-separated string and handles remainder distribution', () => {
      const prompt = buildSeedPrompt({
        topics: 'Rivers\nLakes\nGroundwater',
        count: 4,
      });
      expect(prompt).toContain('Generate exactly 4 starter questions');
      expect(prompt).toContain('- Rivers: 2 question(s)');
      expect(prompt).toContain('- Lakes: 1 question(s)');
      expect(prompt).toContain('- Groundwater: 1 question(s)');
    });

    it('builds prompt with both persona and topics distributing questions evenly and forbidding agent name in questions', () => {
      const prompt = buildSeedPrompt({
        persona: { name: 'Climate-ADAPT', description: 'Adaptation platform' },
        topics: ['extreme heat', 'flooding'],
        count: 6,
      });
      expect(prompt).toContain(
        'Generate exactly 6 starter questions that a user might ask, with an even distribution across the following topics:',
      );
      expect(prompt).toContain('- extreme heat: 3 question(s)');
      expect(prompt).toContain('- flooding: 3 question(s)');
      expect(prompt).toContain('Do not mention or reference "Climate-ADAPT"');
    });

    it('builds generic prompt when neither persona nor topics are provided', () => {
      const prompt = buildSeedPrompt();
      expect(prompt).toContain(
        'Generate up to 4 questions that a user might ask, based on the retrieved documents.',
      );
    });
  });

  describe('sanitizeQuestionText', () => {
    it('removes "according to the [persona]" from the end of questions', () => {
      const q =
        'What are the latest trends in CO2 emissions across European regions according to the EEA Green Guru?';
      expect(sanitizeQuestionText(q, 'EEA Green Guru')).toBe(
        'What are the latest trends in CO2 emissions across European regions?',
      );
    });

    it('replaces "in the [persona] reports" with "in reports"', () => {
      const q =
        'Which pollutants are identified as the most significant health threats in the EEA Green Guru reports?';
      expect(sanitizeQuestionText(q, 'EEA Green Guru')).toBe(
        'Which pollutants are identified as the most significant health threats in reports?',
      );
    });

    it('replaces "does [persona] monitor" with "is monitored"', () => {
      const q =
        'How does the EEA Green Guru monitor changes in water quality across European river basins?';
      expect(sanitizeQuestionText(q, 'EEA Green Guru')).toBe(
        'How is monitored changes in water quality across European river basins?',
      );
    });
  });

  describe('normalizeTopics', () => {
    it('normalizes object_list array of { topic: string }', () => {
      const input = [{ topic: 'Biodiversity' }, { topic: 'Freshwater' }];
      expect(normalizeTopics(input)).toEqual(['Biodiversity', 'Freshwater']);
    });

    it('normalizes array of strings', () => {
      const input = ['Topic 1', ' Topic 2 '];
      expect(normalizeTopics(input)).toEqual(['Topic 1', 'Topic 2']);
    });

    it('normalizes newline-separated string', () => {
      const input = 'Topic A\n\nTopic B\n';
      expect(normalizeTopics(input)).toEqual(['Topic A', 'Topic B']);
    });

    it('returns empty array for empty, null, or undefined', () => {
      expect(normalizeTopics(null)).toEqual([]);
      expect(normalizeTopics(undefined)).toEqual([]);
      expect(normalizeTopics([])).toEqual([]);
      expect(normalizeTopics('')).toEqual([]);
    });
  });

  describe('single source of truth defaults', () => {
    it('defines default seed questions count and cache minutes', () => {
      expect(DEFAULT_SEED_QUESTIONS_COUNT).toBe(4);
      expect(DEFAULT_SEED_QUESTIONS_CACHE_MINUTES).toBe(10);
    });
  });

  describe('localStorage caching helpers', () => {
    let mockStorage = {};

    beforeEach(() => {
      mockStorage = {};
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: vi.fn((key) => mockStorage[key] || null),
          setItem: vi.fn((key, val) => {
            mockStorage[key] = val;
          }),
          removeItem: vi.fn((key) => {
            delete mockStorage[key];
          }),
        },
        writable: true,
      });
    });

    it('saves and loads cached seed questions within TTL', () => {
      const questions = ['Q1?', 'Q2?'];
      saveCachedSeedQuestions('test-key', questions);

      const loaded = loadCachedSeedQuestions('test-key', 60);
      expect(loaded).toEqual(questions);
    });

    it('returns null when cached entry has expired based on default cacheMinutes (10 mins)', () => {
      const questions = ['Q1?'];
      const expiredEntry = {
        timestamp: Date.now() - 11 * 60 * 1000, // 11 minutes ago (exceeds default 10)
        questions,
      };
      mockStorage['expired-key'] = JSON.stringify(expiredEntry);

      const loaded = loadCachedSeedQuestions('expired-key');
      expect(loaded).toBeNull();
    });

    it('returns cached questions when within default cacheMinutes (10 mins)', () => {
      const questions = ['Q1?'];
      const validEntry = {
        timestamp: Date.now() - 5 * 60 * 1000, // 5 minutes ago (within default 10)
        questions,
      };
      mockStorage['valid-key'] = JSON.stringify(validEntry);

      const loaded = loadCachedSeedQuestions('valid-key');
      expect(loaded).toEqual(questions);
    });

    it('returns null when cache entry is invalid JSON or empty', () => {
      mockStorage['bad-key'] = 'not-json';
      expect(loadCachedSeedQuestions('bad-key')).toBeNull();

      mockStorage['empty-key'] = JSON.stringify({ questions: [] });
      expect(loadCachedSeedQuestions('empty-key')).toBeNull();
    });

    it('dedupes questions when saving', () => {
      saveCachedSeedQuestions('dedupe-key', ['Q1?', 'Q1?', 'Q2?']);
      expect(loadCachedSeedQuestions('dedupe-key')).toEqual(['Q1?', 'Q2?']);
    });

    it('does not write when there is nothing to save', () => {
      saveCachedSeedQuestions('empty-save-key', []);
      expect(mockStorage['empty-save-key']).toBeUndefined();
    });
  });

  describe('readCachedSeedQuestions', () => {
    let mockStorage = {};

    beforeEach(() => {
      mockStorage = {};
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: vi.fn((key) => mockStorage[key] || null),
          setItem: vi.fn((key, val) => {
            mockStorage[key] = val;
          }),
          removeItem: vi.fn((key) => {
            delete mockStorage[key];
          }),
        },
        writable: true,
      });
    });

    it('returns null when there is no entry', () => {
      expect(readCachedSeedQuestions('missing-key')).toBeNull();
    });

    it('reports a fresh entry as not expired', () => {
      saveCachedSeedQuestions('fresh-key', ['Q1?']);
      const entry = readCachedSeedQuestions('fresh-key');
      expect(entry.questions).toEqual(['Q1?']);
      expect(entry.isExpired).toBe(false);
      expect(entry.ageMs).toBeGreaterThanOrEqual(0);
    });

    it('returns expired entries instead of discarding them', () => {
      mockStorage['stale-key'] = JSON.stringify({
        timestamp: Date.now() - 120 * 60 * 1000,
        questions: ['Stale Q?'],
      });

      const entry = readCachedSeedQuestions('stale-key', 60);
      expect(entry.questions).toEqual(['Stale Q?']);
      expect(entry.isExpired).toBe(true);
    });

    it('treats the TTL boundary as expired', () => {
      mockStorage['boundary-key'] = JSON.stringify({
        timestamp: Date.now() - 60 * 60 * 1000,
        questions: ['Boundary Q?'],
      });

      expect(readCachedSeedQuestions('boundary-key', 60).isExpired).toBe(true);
    });

    it('returns null when localStorage throws', () => {
      const previous = Object.getOwnPropertyDescriptor(window, 'localStorage');
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new Error('storage disabled');
        },
        configurable: true,
      });

      expect(readCachedSeedQuestions('throwing-key')).toBeNull();

      Object.defineProperty(window, 'localStorage', previous);
    });
  });

  describe('dedupeQuestions', () => {
    it('removes duplicates and non-string values', () => {
      expect(dedupeQuestions(['Q1?', 'Q1?', '', null, 'Q2?'])).toEqual([
        'Q1?',
        'Q2?',
      ]);
      expect(dedupeQuestions(null)).toEqual([]);
    });
  });

  describe('buildQuestionsPrompt', () => {
    it('builds follow-up prompt when query and answer are present', () => {
      const prompt = buildQuestionsPrompt({
        query: 'What is climate change?',
        answer: 'Climate change is long-term shifts in temperatures.',
      });
      expect(prompt).toBe(
        'Question: What is climate change?\nAnswer:\nClimate change is long-term shifts in temperatures.',
      );
    });

    it('delegates to buildSeedPrompt when query or answer is missing', () => {
      const prompt = buildQuestionsPrompt({
        topics: ['Circular economy'],
      });
      expect(prompt).toContain(
        'even distribution across the following topics:',
      );
      expect(prompt).toContain('- Circular economy: 4 question(s)');
    });
  });
});
