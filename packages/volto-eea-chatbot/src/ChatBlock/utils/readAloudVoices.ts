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

/**
 * Pick a local voice matching `targetLang`:
 * 1. exact normalised tag match
 * 2. same base language match
 * 3. null (never a remote voice, never another language)
 */
export function pickLocalVoice(
  voices: readonly SpeechSynthesisVoice[] | null | undefined,
  targetLang: string,
): SpeechSynthesisVoice | null {
  const target = toComparableTag(targetLang);
  if (!target) return null;

  const localVoices = getLocalVoices(voices);
  if (localVoices.length === 0) return null;

  const exact = localVoices.find(
    (voice) => toComparableTag(voice.lang) === target,
  );
  if (exact) return exact;

  const targetBase = baseLanguage(target);
  if (!targetBase) return null;

  return (
    localVoices.find(
      (voice) => baseLanguage(toComparableTag(voice.lang)) === targetBase,
    ) || null
  );
}
