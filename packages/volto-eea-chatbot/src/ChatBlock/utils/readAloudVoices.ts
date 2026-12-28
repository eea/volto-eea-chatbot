/**
 * Local-only voice filtering and matching for speech synthesis.
 *
 * Remote voices (`localService !== true`) are never returned, so spoken text
 * never leaves the visitor's device.
 */

const normaliseSubtag = (subtag: string): string => {
  if (/^[a-z]{2}$/i.test(subtag)) {
    return subtag.toUpperCase();
  }
  if (/^[a-z]{4}$/i.test(subtag)) {
    return subtag.charAt(0).toUpperCase() + subtag.slice(1).toLowerCase();
  }
  return subtag.toLowerCase();
};

/**
 * Canonicalise a primary language subtag (e.g. `eng` -> `en`, `deu` -> `de`)
 * using `Intl.getCanonicalLocales` inside try/catch.
 */
export function canonicaliseLanguageSubtag(subtag?: string | null): string {
  if (!subtag) return '';
  const cleaned = String(subtag).trim().replace(/_/g, '-').split('-')[0];
  if (!cleaned) return '';
  try {
    if (
      typeof Intl !== 'undefined' &&
      typeof Intl.getCanonicalLocales === 'function'
    ) {
      const [canonical] = Intl.getCanonicalLocales(cleaned);
      if (canonical) return canonical.toLowerCase();
    }
  } catch {
    // Fall back to lowercased primary subtag.
  }
  return cleaned.toLowerCase();
}

/**
 * Normalise a language tag (e.g. `en_gb`, `eng-US-f000`, `SR_LATN_RS`) to
 * BCP-47 hyphen form with canonicalised primary language subtag.
 */
export function normaliseBcp47(tag?: string | null): string {
  if (!tag) return '';
  const cleaned = String(tag).trim().replace(/_/g, '-');
  if (!cleaned) return '';
  const [language, ...subtags] = cleaned.split('-').filter(Boolean);
  if (!language) return '';
  const primary = canonicaliseLanguageSubtag(language);
  if (subtags.length === 0) return primary;
  return [primary, ...subtags.map(normaliseSubtag)].join('-');
}

const toComparableTag = (tag?: string | null): string =>
  normaliseBcp47(tag).toLowerCase();

const baseLanguage = (comparableTag: string): string =>
  comparableTag.split('-')[0] || '';

/**
 * Return only voices supplied by an on-device speech synthesizer.
 */
export function getLocalVoices(
  voices: readonly SpeechSynthesisVoice[] | null | undefined,
): SpeechSynthesisVoice[] {
  if (!voices || voices.length === 0) return [];
  return Array.from(voices).filter(
    (voice) => Boolean(voice) && voice.localService === true,
  );
}

const QUALITY_TIER = {
  low: 0,
  ordinary: 1,
  enhanced: 2,
  premium: 3,
  frenchPremium: 4,
} as const;

// Apple-specific low-quality voice names (macOS Eloquence and novelty voices).
const APPLE_LOW_QUALITY_VOICES = {
  eloquence: [
    'eddy',
    'flo',
    'grandma',
    'grandpa',
    'reed',
    'rocko',
    'sandy',
    'shelley',
  ],
  novelty: [
    'albert',
    'bad news',
    'bahh',
    'bells',
    'boing',
    'bubbles',
    'cellos',
    'fred',
    'good news',
    'jester',
    'junior',
    'kathy',
    'organ',
    'ralph',
    'superstar',
    'trinoids',
    'whisper',
    'wobble',
    'zarvox',
  ],
} as const;

const ESPEAK_PATTERN = /espeak/u;
const FRENCH_PREMIUM_PATTERN = /(?:^|[^\p{L}])de qualité(?:[^\p{L}]|$)/u;
const PREMIUM_PATTERN =
  /(?:^|[^\p{L}])(?:premium|haute qualité|superior)(?:[^\p{L}]|$)/u;
const ENHANCED_PATTERN =
  /(?:^|[^\p{L}])(?:enhanced|natural|neural|erweitert|ottimizzata|mejorada|îmbunătățită|qualité améliorée)(?:[^\p{L}]|$)/u;

const normaliseVoiceText = (value?: string | null): string =>
  value ? value.normalize('NFC').trim().toLowerCase() : '';

const isLowQualityVoice = (uri: string, name: string): boolean => {
  if (ESPEAK_PATTERN.test(uri) || ESPEAK_PATTERN.test(name)) {
    return true;
  }

  if (uri.includes('com.apple.eloquence.')) {
    return true;
  }

  if (
    APPLE_LOW_QUALITY_VOICES.eloquence.some((eloquenceName) =>
      name.startsWith(`${eloquenceName} (`),
    )
  ) {
    return true;
  }

  return APPLE_LOW_QUALITY_VOICES.novelty.some(
    (noveltyName) =>
      name === noveltyName || name.startsWith(`${noveltyName} (`),
  );
};

const getVoiceQualityTier = (voice: SpeechSynthesisVoice): number => {
  const uri = normaliseVoiceText(voice.voiceURI);
  const name = normaliseVoiceText(voice.name);

  if (isLowQualityVoice(uri, name)) {
    return QUALITY_TIER.low;
  }
  if (uri.includes('com.apple.voice.premium.')) {
    return QUALITY_TIER.premium;
  }
  if (uri.includes('com.apple.voice.enhanced.')) {
    return QUALITY_TIER.enhanced;
  }
  if (FRENCH_PREMIUM_PATTERN.test(uri) || FRENCH_PREMIUM_PATTERN.test(name)) {
    return QUALITY_TIER.frenchPremium;
  }
  if (PREMIUM_PATTERN.test(uri) || PREMIUM_PATTERN.test(name)) {
    return QUALITY_TIER.premium;
  }
  if (ENHANCED_PATTERN.test(uri) || ENHANCED_PATTERN.test(name)) {
    return QUALITY_TIER.enhanced;
  }
  return QUALITY_TIER.ordinary;
};

const isExactRegionMatch = (voiceTag: string, target: string): boolean => {
  if (voiceTag === target) return true;
  if (target.includes('-') && voiceTag.startsWith(`${target}-`)) return true;
  return false;
};

/**
 * Pick the best local voice matching `targetLang` among voices with the same
 * base language:
 * 1. Quality tier (premium > enhanced / natural / neural > ordinary > low quality)
 * 2. Exact region before another region
 * 3. `voice.default`, then list order
 * Returns null if no local voice speaks the language (never a remote voice).
 */
export function pickLocalVoice(
  voices: readonly SpeechSynthesisVoice[] | null | undefined,
  targetLang: string,
): SpeechSynthesisVoice | null {
  const target = toComparableTag(targetLang);
  if (!target) return null;

  const targetBase = baseLanguage(target);
  if (!targetBase) return null;

  const localVoices = getLocalVoices(voices);
  if (localVoices.length === 0) return null;

  let best: SpeechSynthesisVoice | null = null;
  let bestTier = -1;
  let bestExact = false;
  let bestDefault = false;

  for (const voice of localVoices) {
    const voiceTag = toComparableTag(voice.lang);
    if (baseLanguage(voiceTag) !== targetBase) continue;

    const tier = getVoiceQualityTier(voice);
    const exact = isExactRegionMatch(voiceTag, target);
    const isDefault = Boolean(voice.default);

    const isBetter =
      !best ||
      tier > bestTier ||
      (tier === bestTier && exact && !bestExact) ||
      (tier === bestTier && exact === bestExact && isDefault && !bestDefault);

    if (isBetter) {
      best = voice;
      bestTier = tier;
      bestExact = exact;
      bestDefault = isDefault;
    }
  }

  return best;
}
