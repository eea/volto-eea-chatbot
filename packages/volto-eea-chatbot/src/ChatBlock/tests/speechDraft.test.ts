import {
  appendCommitted,
  composeSpeechDraft,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/speechDraft';

describe('ChatBlock/utils/speechDraft', () => {
  it('returns an empty draft when there is nothing to compose', () => {
    expect(composeSpeechDraft({})).toBe('');
    expect(composeSpeechDraft({ base: '', committed: '', interim: '' })).toBe(
      '',
    );
  });

  it('keeps text that was in the composer before dictation started', () => {
    expect(composeSpeechDraft({ base: 'Summarise the report' })).toBe(
      'Summarise the report',
    );
  });

  it('appends finalised dictation after the base text', () => {
    expect(
      composeSpeechDraft({
        base: 'Summarise the report',
        committed: 'in one paragraph',
      }),
    ).toBe('Summarise the report in one paragraph');
  });

  it('previews the interim transcript after the finalised text', () => {
    expect(
      composeSpeechDraft({
        base: 'Summarise',
        committed: 'the report',
        interim: 'in one',
      }),
    ).toBe('Summarise the report in one');
  });

  it('replaces the interim tail instead of appending to it', () => {
    const parts = { base: 'Summarise', committed: 'the report' };
    const first = composeSpeechDraft({ ...parts, interim: 'in' });
    const second = composeSpeechDraft({
      ...parts,
      interim: 'in one paragraph',
    });
    expect(first).toBe('Summarise the report in');
    expect(second).toBe('Summarise the report in one paragraph');
  });

  it('joins the parts with a single space whatever whitespace they carry', () => {
    expect(
      composeSpeechDraft({
        base: '  Summarise  ',
        committed: '  the report ',
        interim: ' in one ',
      }),
    ).toBe('Summarise the report in one');
  });

  it('finalises a dictated chunk into the committed part, leaving base alone', () => {
    expect(
      appendCommitted({ base: 'Ask', committed: '' }, 'about floods'),
    ).toEqual({
      base: 'Ask',
      committed: 'about floods',
    });
    expect(
      appendCommitted({ base: 'Ask', committed: 'about floods' }, 'in Europe'),
    ).toEqual({
      base: 'Ask',
      committed: 'about floods in Europe',
    });
  });

  it('keeps the provisional tail when a blank chunk arrives', () => {
    expect(
      appendCommitted(
        { base: 'Ask', committed: 'about floods', interim: 'in' },
        '',
      ),
    ).toEqual({ base: 'Ask', committed: 'about floods', interim: 'in' });
  });

  it('replaces the provisional tail when a chunk is finalised', () => {
    expect(
      appendCommitted(
        { base: 'Ask', committed: 'about', interim: 'in one' },
        'in one',
      ),
    ).toEqual({ base: 'Ask', committed: 'about in one' });
  });

  it('does not change the committed text when a chunk is blank', () => {
    expect(
      appendCommitted({ base: 'Ask', committed: 'about floods' }, ''),
    ).toEqual({ base: 'Ask', committed: 'about floods' });
    expect(
      appendCommitted({ base: 'Ask', committed: 'about floods' }, '   '),
    ).toEqual({ base: 'Ask', committed: 'about floods' });
  });
});
