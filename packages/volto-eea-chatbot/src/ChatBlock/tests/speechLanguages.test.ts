import {
  DEFAULT_SPEECH_LANGUAGE,
  toSpeechLanguage,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/speechLanguages';

describe('ChatBlock/utils/speechLanguages', () => {
  it('maps the site languages to a regional speech tag', () => {
    expect(toSpeechLanguage('en')).toBe('en-GB');
    expect(toSpeechLanguage('ro')).toBe('ro-RO');
    expect(toSpeechLanguage('de')).toBe('de-DE');
    expect(toSpeechLanguage('fr')).toBe('fr-FR');
    expect(toSpeechLanguage('it')).toBe('it-IT');
    expect(toSpeechLanguage('pl')).toBe('pl-PL');
  });

  it('keeps a locale that already carries a region, normalised to BCP-47 casing', () => {
    expect(toSpeechLanguage('en-GB')).toBe('en-GB');
    expect(toSpeechLanguage('pt-br')).toBe('pt-BR');
    expect(toSpeechLanguage('en_gb')).toBe('en-GB');
    expect(toSpeechLanguage('zh-hant-tw')).toBe('zh-Hant-TW');
  });

  it('uses a bare language code it has no table entry for as the tag', () => {
    expect(toSpeechLanguage('ja')).toBe('ja');
  });

  it('does not resolve inherited object members as if they were languages', () => {
    expect(toSpeechLanguage('constructor')).toBe('constructor');
    expect(toSpeechLanguage('toString')).toBe('tostring');
  });

  it('falls back to the default language when the locale is missing or unusable', () => {
    expect(DEFAULT_SPEECH_LANGUAGE).toBe('en-GB');
    expect(toSpeechLanguage(undefined)).toBe('en-GB');
    expect(toSpeechLanguage(null)).toBe('en-GB');
    expect(toSpeechLanguage('')).toBe('en-GB');
    expect(toSpeechLanguage('   ')).toBe('en-GB');
    expect(toSpeechLanguage('-_')).toBe('en-GB');
  });

  it('ignores surrounding whitespace', () => {
    expect(toSpeechLanguage('  en  ')).toBe('en-GB');
    expect(toSpeechLanguage(' ro-RO ')).toBe('ro-RO');
  });
});
