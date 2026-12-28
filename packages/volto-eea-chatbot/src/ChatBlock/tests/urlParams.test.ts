import {
  removeSearchParams,
  urlWithoutParams,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/urlParams';

describe('ChatBlock/utils/urlParams', () => {
  it.each([
    ['no search', '', ['query'], ''],
    ['only the removed param', '?query=hello', ['query'], ''],
    [
      'keeps other params in order',
      '?query=hi&assistant=7&deepResearch=true',
      ['query'],
      '?assistant=7&deepResearch=true',
    ],
    [
      'removes several params',
      '?chat=uuid&session=uuid&assistant=7',
      ['chat', 'session'],
      '?assistant=7',
    ],
    [
      'repeated params survive untouched',
      '?tag=a&tag=b&query=x',
      ['query'],
      '?tag=a&tag=b',
    ],
    ['valueless flags survive untouched', '?flag&query=x', ['query'], '?flag='],
    [
      'accepts a search without the leading question mark',
      'query=x&assistant=7',
      ['query'],
      '?assistant=7',
    ],
    [
      'ignores params that are not present',
      '?assistant=7',
      ['chat'],
      '?assistant=7',
    ],
  ])('%s', (_label, search, names, expected) => {
    expect(removeSearchParams(search, names)).toBe(expected);
  });

  it('builds a full url from a location object', () => {
    expect(
      urlWithoutParams(
        { pathname: '/en/ask-ai', search: '?chat=uuid&assistant=7' },
        ['chat'],
      ),
    ).toBe('/en/ask-ai?assistant=7');
  });

  it('returns the bare pathname when nothing remains, with no trailing question mark', () => {
    expect(
      urlWithoutParams({ pathname: '/en/ask-ai', search: '?query=x' }, [
        'query',
      ]),
    ).toBe('/en/ask-ai');
  });
});
