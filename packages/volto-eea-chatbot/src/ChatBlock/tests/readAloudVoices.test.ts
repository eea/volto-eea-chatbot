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

  it('prefers an installed premium voice over an ordinary voice even across regions', () => {
    const chromeVoices = [
      makeVoice({ name: 'Daniel', lang: 'en-GB', localService: true }),
      makeVoice({ name: 'Zoe (Premium)', lang: 'en-US', localService: true }),
    ];
    expect(pickLocalVoice(chromeVoices, 'en-GB')?.name).toBe('Zoe (Premium)');

    const safariVoices = [
      makeVoice({
        name: 'Daniel',
        lang: 'en-GB',
        voiceURI: 'com.apple.voice.compact.en-GB.Daniel',
        localService: true,
      }),
      makeVoice({
        name: 'Zoe',
        lang: 'en-US',
        voiceURI: 'com.apple.voice.premium.en-US.Zoe',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(safariVoices, 'en-GB')?.name).toBe('Zoe');
  });

  it('prefers enhanced, natural, and neural voices over ordinary voices, and premium over enhanced', () => {
    const enhancedOverOrdinary = [
      makeVoice({ name: 'Daniel', lang: 'en-GB', localService: true }),
      makeVoice({
        name: 'Samantha (Enhanced)',
        lang: 'en-US',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(enhancedOverOrdinary, 'en-GB')?.name).toBe(
      'Samantha (Enhanced)',
    );

    const safariEnhanced = [
      makeVoice({
        name: 'Daniel',
        lang: 'en-GB',
        voiceURI: 'com.apple.voice.compact.en-GB.Daniel',
        localService: true,
      }),
      makeVoice({
        name: 'Daniel',
        lang: 'en-GB',
        voiceURI: 'com.apple.voice.enhanced.en-GB.Daniel',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(safariEnhanced, 'en-GB')?.voiceURI).toBe(
      'com.apple.voice.enhanced.en-GB.Daniel',
    );

    const naturalOverOrdinary = [
      makeVoice({
        name: 'Microsoft George',
        lang: 'en-GB',
        localService: true,
      }),
      makeVoice({
        name: 'Microsoft Aria Natural',
        lang: 'en-US',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(naturalOverOrdinary, 'en-GB')?.name).toBe(
      'Microsoft Aria Natural',
    );

    const neuralOverOrdinary = [
      makeVoice({ name: 'Anna', lang: 'de-DE', localService: true }),
      makeVoice({
        name: 'Katja',
        lang: 'de-AT',
        voiceURI: 'de-AT-Neural2-A',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(neuralOverOrdinary, 'de-DE')?.name).toBe('Katja');

    const premiumOverEnhanced = [
      makeVoice({
        name: 'Daniel (Enhanced)',
        lang: 'en-GB',
        localService: true,
      }),
      makeVoice({
        name: 'Zoe (PREMIUM)',
        lang: 'en-US',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(premiumOverEnhanced, 'en-GB')?.name).toBe(
      'Zoe (PREMIUM)',
    );
  });

  it('prefers exact region within the same quality tier', () => {
    const premiumVoices = [
      makeVoice({ name: 'Zoe (Premium)', lang: 'en-US', localService: true }),
      makeVoice({
        name: 'Stephanie (Premium)',
        lang: 'en-GB',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(premiumVoices, 'en-GB')?.name).toBe(
      'Stephanie (Premium)',
    );

    const enhancedVoices = [
      makeVoice({
        name: 'Samantha (Enhanced)',
        lang: 'en-US',
        localService: true,
      }),
      makeVoice({
        name: 'Daniel (Enhanced)',
        lang: 'en-GB',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(enhancedVoices, 'en-GB')?.name).toBe(
      'Daniel (Enhanced)',
    );

    const androidVariantVoices = [
      makeVoice({
        name: 'Android US',
        lang: 'eng-US-f000',
        localService: true,
      }),
      makeVoice({
        name: 'Android GB',
        lang: 'eng-GB-f000',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(androidVariantVoices, 'en-GB')?.name).toBe(
      'Android GB',
    );
  });

  it('demotes eSpeak, Apple Eloquence, and Apple novelty voices below ordinary voices, but picks them when alone', () => {
    // Eloquence (Chrome name form and Safari voiceURI form) loses to ordinary even across regions
    const eloquenceChrome = [
      makeVoice({
        name: 'Eddy (English (United Kingdom))',
        lang: 'en-GB',
        localService: true,
      }),
      makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
    ];
    expect(pickLocalVoice(eloquenceChrome, 'en-GB')?.name).toBe('Samantha');

    const eloquenceSafari = [
      makeVoice({
        name: 'Shelley',
        lang: 'de-DE',
        voiceURI: 'com.apple.eloquence.de-DE.Shelley',
        localService: true,
      }),
      makeVoice({ name: 'Anna', lang: 'de-AT', localService: true }),
    ];
    expect(pickLocalVoice(eloquenceSafari, 'de-DE')?.name).toBe('Anna');

    // Every Eloquence name with " (" is demoted
    for (const name of [
      'Eddy',
      'Flo',
      'Grandma',
      'Grandpa',
      'Reed',
      'Rocko',
      'Sandy',
      'Shelley',
    ]) {
      const voices = [
        makeVoice({
          name: `${name} (English (United Kingdom))`,
          lang: 'en-GB',
          localService: true,
        }),
        makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
      ];
      expect(pickLocalVoice(voices, 'en-GB')?.name).toBe('Samantha');
    }

    // Every Apple novelty voice is demoted below an ordinary voice
    for (const name of [
      'Albert',
      'Bad News',
      'Bahh',
      'Bells',
      'Boing',
      'Bubbles',
      'Cellos',
      'Fred',
      'Good News',
      'Jester',
      'Junior',
      'Kathy',
      'Organ',
      'Ralph',
      'Superstar',
      'Trinoids',
      'Whisper',
      'Wobble',
      'Zarvox',
    ]) {
      const voices = [
        makeVoice({ name, lang: 'en-GB', localService: true }),
        makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
      ];
      expect(pickLocalVoice(voices, 'en-GB')?.name).toBe('Samantha');
    }

    // eSpeak is demoted whether indicated in name or voiceURI
    const espeakVoices = [
      makeVoice({
        name: 'English (Great Britain) (eSpeak)',
        lang: 'en-GB',
        localService: true,
      }),
      makeVoice({
        name: 'GB Synth',
        lang: 'en-GB',
        voiceURI: 'espeak-ng-en-gb',
        localService: true,
      }),
      makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
    ];
    expect(pickLocalVoice(espeakVoices, 'en-GB')?.name).toBe('Samantha');

    // Low-quality voices are still picked when nothing else speaks the language
    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Eddy (English (United Kingdom))',
            lang: 'en-GB',
            localService: true,
          }),
        ],
        'en-GB',
      )?.name,
    ).toBe('Eddy (English (United Kingdom))');
    expect(
      pickLocalVoice(
        [makeVoice({ name: 'Zarvox', lang: 'en-US', localService: true })],
        'en-GB',
      )?.name,
    ).toBe('Zarvox');

    // Ordinary names sharing a prefix with novelty voices are not demoted
    const similarOrdinary = [
      makeVoice({ name: 'Frederik', lang: 'en-GB', localService: true }),
      makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
    ];
    expect(pickLocalVoice(similarOrdinary, 'en-GB')?.name).toBe('Frederik');
  });

  it('uses voice.default to break ties within the same tier and region, then falls back to list order', () => {
    const defaultBreaksTie = [
      makeVoice({
        name: 'Martha',
        lang: 'en-GB',
        default: false,
        localService: true,
      }),
      makeVoice({
        name: 'Daniel',
        lang: 'en-GB',
        default: true,
        localService: true,
      }),
    ];
    expect(pickLocalVoice(defaultBreaksTie, 'en-GB')?.name).toBe('Daniel');

    // Higher quality tier still beats voice.default
    const tierBeatsDefault = [
      makeVoice({
        name: 'Daniel',
        lang: 'en-GB',
        default: true,
        localService: true,
      }),
      makeVoice({
        name: 'Zoe (Premium)',
        lang: 'en-US',
        default: false,
        localService: true,
      }),
    ];
    expect(pickLocalVoice(tierBeatsDefault, 'en-GB')?.name).toBe(
      'Zoe (Premium)',
    );

    // Exact region still beats voice.default within the same tier
    const regionBeatsDefault = [
      makeVoice({
        name: 'Samantha',
        lang: 'en-US',
        default: true,
        localService: true,
      }),
      makeVoice({
        name: 'Daniel',
        lang: 'en-GB',
        default: false,
        localService: true,
      }),
    ];
    expect(pickLocalVoice(regionBeatsDefault, 'en-GB')?.name).toBe('Daniel');

    // List order wins when tier, region, and default all tie
    const listOrderWins = [
      makeVoice({
        name: 'First',
        lang: 'en-GB',
        default: false,
        localService: true,
      }),
      makeVoice({
        name: 'Second',
        lang: 'en-GB',
        default: false,
        localService: true,
      }),
    ];
    expect(pickLocalVoice(listOrderWins, 'en-GB')?.name).toBe('First');
  });

  it('never picks remote premium, natural, or enhanced voices', () => {
    const voices = [
      makeVoice({
        name: 'Microsoft Libby Online (Natural)',
        lang: 'en-GB',
        default: true,
        localService: false,
      }),
      makeVoice({
        name: 'Zoe (Premium)',
        lang: 'en-GB',
        voiceURI: 'com.apple.voice.premium.en-GB.Zoe',
        localService: false,
      }),
      makeVoice({
        name: 'Eddy (English (United Kingdom))',
        lang: 'en-GB',
        localService: true,
      }),
    ];
    expect(pickLocalVoice(voices, 'en-GB')?.name).toBe(
      'Eddy (English (United Kingdom))',
    );

    const remoteOnly = [
      makeVoice({
        name: 'Zoe (Premium)',
        lang: 'en-GB',
        localService: false,
      }),
      makeVoice({
        name: 'Microsoft Aria Natural',
        lang: 'en-US',
        localService: false,
      }),
    ];
    expect(pickLocalVoice(remoteOnly, 'en-GB')).toBeNull();
  });

  it('recognises localized macOS enhanced and premium suffixes (de, fr, fr_CA, it, es, es_419, ro) including French de qualité over premium', () => {
    // German: erweitert (enhanced) > ordinary; premium > erweitert
    expect(
      pickLocalVoice(
        [
          makeVoice({ name: 'Anna', lang: 'de-DE', localService: true }),
          makeVoice({
            name: 'Petra (erweitert)',
            lang: 'de-AT',
            localService: true,
          }),
        ],
        'de-DE',
      )?.name,
    ).toBe('Petra (erweitert)');

    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Anna (erweitert)',
            lang: 'de-DE',
            localService: true,
          }),
          makeVoice({
            name: 'Viktor (premium)',
            lang: 'de-DE',
            localService: true,
          }),
        ],
        'de-DE',
      )?.name,
    ).toBe('Viktor (premium)');

    // French: (premium) beats ordinary, and (de qualité) beats (premium)
    expect(
      pickLocalVoice(
        [
          makeVoice({ name: 'Thomas', lang: 'fr-FR', localService: true }),
          makeVoice({
            name: 'Audrey (premium)',
            lang: 'fr-FR',
            localService: true,
          }),
        ],
        'fr-FR',
      )?.name,
    ).toBe('Audrey (premium)');

    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Thomas (premium)',
            lang: 'fr-FR',
            localService: true,
          }),
          makeVoice({
            name: 'Audrey (de qualité)',
            lang: 'fr-FR',
            localService: true,
          }),
        ],
        'fr-FR',
      )?.name,
    ).toBe('Audrey (de qualité)');

    // French Safari/Firefox: URI tier takes precedence over localized "(premium)" name
    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Thomas (premium)',
            lang: 'fr-FR',
            voiceURI: 'com.apple.voice.enhanced.fr-FR.Thomas',
            localService: true,
          }),
          makeVoice({
            name: 'Audrey',
            lang: 'fr-FR',
            voiceURI: 'com.apple.voice.premium.fr-FR.Audrey',
            localService: true,
          }),
        ],
        'fr-FR',
      )?.name,
    ).toBe('Audrey');

    // French Canadian: qualité améliorée > ordinary; haute qualité > qualité améliorée
    expect(
      pickLocalVoice(
        [
          makeVoice({ name: 'Amélie', lang: 'fr-CA', localService: true }),
          makeVoice({
            name: 'Nicolas (qualité améliorée)',
            lang: 'fr-CA',
            localService: true,
          }),
        ],
        'fr-CA',
      )?.name,
    ).toBe('Nicolas (qualité améliorée)');

    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Nicolas (qualité améliorée)',
            lang: 'fr-CA',
            localService: true,
          }),
          makeVoice({
            name: 'Amélie (haute qualité)',
            lang: 'fr-CA',
            localService: true,
          }),
        ],
        'fr-CA',
      )?.name,
    ).toBe('Amélie (haute qualité)');

    // Italian: ottimizzata > ordinary; premium > ottimizzata
    expect(
      pickLocalVoice(
        [
          makeVoice({ name: 'Alice', lang: 'it-IT', localService: true }),
          makeVoice({
            name: 'Federica (ottimizzata)',
            lang: 'it-IT',
            localService: true,
          }),
        ],
        'it-IT',
      )?.name,
    ).toBe('Federica (ottimizzata)');

    // Spanish & Latin American Spanish: mejorada > ordinary; superior > mejorada
    expect(
      pickLocalVoice(
        [
          makeVoice({ name: 'Mónica', lang: 'es-ES', localService: true }),
          makeVoice({
            name: 'Marisol (mejorada)',
            lang: 'es-ES',
            localService: true,
          }),
        ],
        'es-ES',
      )?.name,
    ).toBe('Marisol (mejorada)');

    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Paulina (mejorada)',
            lang: 'es-MX',
            localService: true,
          }),
          makeVoice({
            name: 'Paulina (superior)',
            lang: 'es-MX',
            localService: true,
          }),
        ],
        'es-MX',
      )?.name,
    ).toBe('Paulina (superior)');

    // Romanian: îmbunătățită (both NFC and NFD) > ordinary; premium > îmbunătățită
    const roEnhancedNfd = 'Ioana (îmbunătățită)'.normalize('NFD');
    expect(
      pickLocalVoice(
        [
          makeVoice({ name: 'Ioana', lang: 'ro-RO', localService: true }),
          makeVoice({
            name: roEnhancedNfd,
            lang: 'ro-RO',
            localService: true,
          }),
        ],
        'ro-RO',
      )?.name,
    ).toBe(roEnhancedNfd);

    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Ioana (îmbunătățită)',
            lang: 'ro-RO',
            localService: true,
          }),
          makeVoice({
            name: 'Ioana (premium)',
            lang: 'ro-RO',
            localService: true,
          }),
        ],
        'ro-RO',
      )?.name,
    ).toBe('Ioana (premium)');

    // Firefox macOS Eloquence URI is also demoted
    expect(
      pickLocalVoice(
        [
          makeVoice({
            name: 'Eddy',
            lang: 'en-GB',
            voiceURI: 'urn:moz-tts:osx:com.apple.eloquence.en-GB.Eddy',
            localService: true,
          }),
          makeVoice({ name: 'Samantha', lang: 'en-US', localService: true }),
        ],
        'en-GB',
      )?.name,
    ).toBe('Samantha');
  });
});
