import {
  getLocalVoices,
  normaliseBcp47,
  pickLocalVoice,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudVoices';
import { makeVoice } from './helpers/fakeSpeechSynthesis';

describe('readAloudVoices', () => {
  it('filters strictly to localService === true', () => {
    const voices = [
      makeVoice({ name: 'Google US', lang: 'en-US', localService: false }),
      makeVoice({ name: 'Daniel', lang: 'en-GB', localService: true }),
      makeVoice({
        name: 'Missing flag',
        lang: 'en-GB',
        localService: undefined as unknown as boolean,
      }),
    ];

    expect(getLocalVoices(voices).map((v) => v.name)).toEqual(['Daniel']);
  });

  it('normalises underscores and case in BCP-47 tags', () => {
    expect(normaliseBcp47('en_gb')).toBe('en-GB');
    expect(normaliseBcp47('  sr_latn_rs ')).toBe('sr-Latn-RS');
    expect(normaliseBcp47('FR')).toBe('fr');
    expect(normaliseBcp47('')).toBe('');
  });

  it('prefers an exact tag match over a same-language match', () => {
    const voices = [
      makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
      makeVoice({ name: 'Daniel', lang: 'en-GB', localService: true }),
    ];

    expect(pickLocalVoice(voices, 'en-GB')?.name).toBe('Daniel');
  });

  it('matches underscore and mixed-case tags as exact matches', () => {
    const voices = [
      makeVoice({ name: 'Android EN', lang: 'en_gb', localService: true }),
      makeVoice({ name: 'US EN', lang: 'en-US', localService: true }),
    ];

    expect(pickLocalVoice(voices, 'EN-GB')?.name).toBe('Android EN');
  });

  it('falls back to a same-language local voice when exact tag is missing', () => {
    const voices = [
      makeVoice({ name: 'Anna', lang: 'de-AT', localService: true }),
      makeVoice({ name: 'Thomas', lang: 'fr-FR', localService: true }),
    ];

    expect(pickLocalVoice(voices, 'de-DE')?.name).toBe('Anna');
    expect(pickLocalVoice(voices, 'de')?.name).toBe('Anna');
  });

  it('never returns a remote voice even when it is an exact match', () => {
    const voices = [
      makeVoice({ name: 'Google UK', lang: 'en-GB', localService: false }),
      makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
    ];

    expect(pickLocalVoice(voices, 'en-GB')?.name).toBe('Samantha');

    const remoteOnly = [
      makeVoice({ name: 'Google DE', lang: 'de-DE', localService: false }),
    ];
    expect(pickLocalVoice(remoteOnly, 'de-DE')).toBeNull();
  });

  it('matches three-letter Firefox Android voice tags such as eng-US-f000', () => {
    const voices = [
      makeVoice({
        name: 'Firefox Android EN',
        lang: 'eng-US-f000',
        localService: true,
      }),
      makeVoice({
        name: 'Firefox Android DE',
        lang: 'deu-DE-f001',
        localService: true,
      }),
    ];

    expect(normaliseBcp47('eng-US-f000')).toBe('en-US-f000');
    expect(pickLocalVoice(voices, 'en-GB')?.name).toBe('Firefox Android EN');
    expect(pickLocalVoice(voices, 'en-US')?.name).toBe('Firefox Android EN');
    expect(pickLocalVoice(voices, 'de-DE')?.name).toBe('Firefox Android DE');
  });

  it('returns null when no local voice matches the language or target is empty', () => {
    const voices = [
      makeVoice({ name: 'Daniel', lang: 'en-GB', localService: true }),
    ];

    expect(pickLocalVoice(voices, 'ro-RO')).toBeNull();
    expect(pickLocalVoice(voices, '')).toBeNull();
    expect(pickLocalVoice([], 'en-GB')).toBeNull();
  });
});
