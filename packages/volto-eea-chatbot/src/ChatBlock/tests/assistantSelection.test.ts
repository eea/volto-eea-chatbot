import {
  getAvailableAssistantIds,
  getOtherAssistantIds,
  parseAssistantQuery,
  resolveInitialAssistantId,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/assistantSelection';

describe('ChatBlock/utils/assistantSelection', () => {
  describe('getAvailableAssistantIds', () => {
    it.each([
      ['default only', { assistant: 1 }, ['1']],
      [
        'default plus extras in editor order',
        { assistant: '1', additionalAssistants: ['3', '2'] },
        ['1', '3', '2'],
      ],
      [
        'drops duplicate, default, and invalid ids',
        {
          assistant: 5,
          additionalAssistants: ['5', '3', 2, '3', '', 'abc', null, -1, ' 4 '],
        },
        ['5', '3', '2', '4'],
      ],
      ['no default yields empty array', { additionalAssistants: ['2'] }, []],
      ['invalid default yields empty array', { assistant: 'abc' }, []],
      ['empty data yields empty array', {}, []],
      ['null data yields empty array', null, []],
    ])('%s', (_label, data, expected) => {
      expect(getAvailableAssistantIds(data)).toEqual(expected);
    });
  });

  describe('getOtherAssistantIds', () => {
    it.each([
      ['no extras', { assistant: 1 }, []],
      [
        'extras in editor order, without the default',
        { assistant: '1', additionalAssistants: ['3', '2'] },
        ['3', '2'],
      ],
      [
        'drops the default, duplicates and invalid ids',
        {
          assistant: 5,
          additionalAssistants: ['5', '3', 2, '3', '', 'abc', null, -1, ' 4 '],
        },
        ['3', '2', '4'],
      ],
      [
        'no configured default still returns usable extras',
        { additionalAssistants: ['2'] },
        ['2'],
      ],
    ])('%s', (_label, data, expected) => {
      expect(getOtherAssistantIds(data)).toEqual(expected);
    });
  });

  describe('parseAssistantQuery', () => {
    it.each([
      ['parses ?assistant= with leading question mark', '?assistant=5', '5'],
      ['parses assistant= without leading question mark', 'assistant=5', '5'],
      [
        'reads assistant alongside extra parameters',
        '?query=hello&assistant=12&chat=abc',
        '12',
      ],
      [
        'takes first usable value for repeated parameters',
        '?assistant=7&assistant=8',
        '7',
      ],
      [
        'takes first usable value for bracketed array parameters',
        '?assistant[]=9&assistant[]=10',
        '9',
      ],
      ['returns null when absent', '?query=hello', null],
      ['returns null for empty string', '', null],
      ['returns null for non-numeric assistant', '?assistant=climate', null],
      ['returns null for undefined search', undefined, null],
    ])('%s', (_label, search, expected) => {
      expect(parseAssistantQuery(search)).toBe(expected);
    });
  });

  describe('resolveInitialAssistantId', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it.each([
      [
        'default only with no query returns default',
        { data: { assistant: '1' }, search: '', isEditMode: false },
        '1',
      ],
      [
        'honours ?assistant= when offered',
        {
          data: { assistant: '1', additionalAssistants: ['2', '3'] },
          search: '?assistant=3',
          isEditMode: false,
        },
        '3',
      ],
      [
        'ignores ?assistant= when not offered',
        {
          data: { assistant: '1', additionalAssistants: ['2'] },
          search: '?assistant=99',
          isEditMode: false,
        },
        '1',
      ],
      [
        'ignores ?assistant= when only default is configured and query names another id',
        {
          data: { assistant: '1' },
          search: '?assistant=2',
          isEditMode: false,
        },
        '1',
      ],
      [
        'returns default when ?assistant= names the default',
        {
          data: { assistant: '1' },
          search: '?assistant=1',
          isEditMode: false,
        },
        '1',
      ],
      [
        'edit mode ignores ?assistant= even when offered',
        {
          data: { assistant: '1', additionalAssistants: ['2', '3'] },
          search: '?assistant=2',
          isEditMode: true,
        },
        '1',
      ],
      [
        'no default yields null even when ?assistant= and additionalAssistants exist',
        {
          data: { additionalAssistants: ['2'] },
          search: '?assistant=2',
          isEditMode: false,
        },
        null,
      ],
    ])('%s', (_label, input, expected) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(resolveInitialAssistantId(input)).toBe(expected);
    });
  });
});
