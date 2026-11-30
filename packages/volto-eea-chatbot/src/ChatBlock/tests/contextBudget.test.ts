import {
  CONTEXT_BUDGET_FALLBACK_CHARS,
  getConfiguredContextBudget,
  isUsableBudgetChars,
  parseBudgetChars,
  resolveContextBudgetChars,
} from '@eeacms/volto-eea-chatbot/ChatBlock/services/contextBudget';

describe('ChatBlock/services/contextBudget', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('parseBudgetChars / isUsableBudgetChars', () => {
    it('accepts positive integers and digit strings and rejects invalid values', () => {
      expect(parseBudgetChars(80000)).toBe(80000);
      expect(parseBudgetChars(' 90000 ')).toBe(90000);
      expect(isUsableBudgetChars(80000)).toBe(true);
      expect(isUsableBudgetChars(' 90000 ')).toBe(true);

      for (const invalid of [
        0,
        -10,
        '',
        '   ',
        'abc',
        '100px',
        null,
        undefined,
      ]) {
        expect(parseBudgetChars(invalid)).toBeNull();
        expect(isUsableBudgetChars(invalid)).toBe(false);
      }
    });
  });

  describe('resolveContextBudgetChars', () => {
    it.each([
      ['block numeric value wins over configured', 80000, 200000, 80000],
      ['block string of digits wins over configured', ' 90000 ', 200000, 90000],
      ['invalid block value falls through to configured', 0, 250000, 250000],
      [
        'negative block value falls through to configured',
        -100,
        '300000',
        300000,
      ],
      [
        'empty or whitespace block value falls through to configured',
        '   ',
        180000,
        180000,
      ],
      [
        'NaN block value falls through to configured',
        Number.NaN,
        220000,
        220000,
      ],
      [
        'non-digit string block value falls through to configured',
        '100px',
        210000,
        210000,
      ],
      [
        'undefined block and invalid configured fall back to 150000',
        undefined,
        0,
        150000,
      ],
      ['negative configured falls back to 150000', undefined, -50, 150000],
      ['empty configured falls back to 150000', '', '', 150000],
      ['both undefined fall back to 150000', undefined, undefined, 150000],
    ])('%s', (_label, blockValue, configuredValue, expected) => {
      expect(resolveContextBudgetChars(blockValue, configuredValue)).toBe(
        expected,
      );
    });
  });

  describe('getConfiguredContextBudget', () => {
    it('reads process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS at call time', () => {
      expect(CONTEXT_BUDGET_FALLBACK_CHARS).toBe(150000);
      expect(getConfiguredContextBudget()).toBeUndefined();

      process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS = ' 240000 ';
      expect(getConfiguredContextBudget()).toBe(' 240000 ');
      expect(
        resolveContextBudgetChars(undefined, getConfiguredContextBudget()),
      ).toBe(240000);

      delete process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS;
      expect(getConfiguredContextBudget()).toBeUndefined();
      expect(
        resolveContextBudgetChars(undefined, getConfiguredContextBudget()),
      ).toBe(150000);
    });
  });
});
