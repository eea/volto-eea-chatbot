import { decodeHtmlEntities } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/htmlEntities';

describe('decodeHtmlEntities', () => {
  it('returns empty string for empty input', () => {
    expect(decodeHtmlEntities('')).toBe('');
  });

  it('decodes named and numeric entities', () => {
    expect(
      decodeHtmlEntities(
        '&quot;A&quot; &apos;B&#39; &lt;C&gt; &nbsp; &#65;&#x2014; &amp; Z',
      ),
    ).toBe('"A" \'B\' <C>   A— & Z');
  });

  it('decodes &amp; last so double-encoded entities are not decoded twice', () => {
    expect(decodeHtmlEntities('&amp;#39;')).toBe('&#39;');
    expect(decodeHtmlEntities('&amp;quot;')).toBe('&quot;');
    expect(decodeHtmlEntities('&amp;amp;')).toBe('&amp;');
  });

  it('drops invalid, out-of-range, and surrogate numeric entities without throwing', () => {
    expect(
      decodeHtmlEntities('A&#99999999;B&#x110000;C&#55296;D&#xDFFF;E'),
    ).toBe('ABCDE');
  });
});
