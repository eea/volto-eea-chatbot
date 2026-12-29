/**
 * Mapping from site locales to the BCP-47 tags the browser speech APIs accept
 * (`SpeechRecognition.lang`).
 *
 * Recognition is always forced on-device, so the tag chosen here decides which
 * language pack the visitor needs. English maps to `en-GB`: the audience is
 * European, and both `en-GB` and `en-US` are available locally.
 */

export const DEFAULT_SPEECH_LANGUAGE = 'en-GB';

const SPEECH_LANGUAGE_BY_LANGUAGE: Record<string, string> = {
  bg: 'bg-BG',
  cs: 'cs-CZ',
  da: 'da-DK',
  de: 'de-DE',
  el: 'el-GR',
  en: 'en-GB',
  es: 'es-ES',
  et: 'et-EE',
  fi: 'fi-FI',
  fr: 'fr-FR',
  ga: 'ga-IE',
  hr: 'hr-HR',
  hu: 'hu-HU',
  is: 'is-IS',
  it: 'it-IT',
  lt: 'lt-LT',
  lv: 'lv-LV',
  mt: 'mt-MT',
  nb: 'nb-NO',
  nl: 'nl-NL',
  no: 'nb-NO',
  pl: 'pl-PL',
  pt: 'pt-PT',
  ro: 'ro-RO',
  sk: 'sk-SK',
  sl: 'sl-SI',
  sv: 'sv-SE',
  tr: 'tr-TR',
  uk: 'uk-UA',
};

const normaliseLocale = (locale: string): string =>
  String(locale).trim().replace(/_/g, '-');

const hasLanguage = (languageCode: string): boolean =>
  Object.prototype.hasOwnProperty.call(
    SPEECH_LANGUAGE_BY_LANGUAGE,
    languageCode,
  );

const normaliseSubtag = (subtag: string): string => {
  if (subtag.length === 2) {
    return subtag.toUpperCase();
  }
  if (subtag.length === 4) {
    return subtag.charAt(0).toUpperCase() + subtag.slice(1).toLowerCase();
  }
  return subtag;
};

/**
 * Resolve a site locale (e.g. `en`, `en_GB`, `ro`) to a BCP-47 speech tag.
 *
 * A locale that already carries a region is normalised and used as given, a
 * bare language code uses the table above, and an absent or unusable locale
 * falls back to `DEFAULT_SPEECH_LANGUAGE`.
 */
export function toSpeechLanguage(locale?: string | null): string {
  const normalised = locale ? normaliseLocale(locale) : '';
  if (!normalised) {
    return DEFAULT_SPEECH_LANGUAGE;
  }

  const [language, ...subtags] = normalised.split('-').filter(Boolean);
  if (!language) {
    return DEFAULT_SPEECH_LANGUAGE;
  }

  const languageCode = language.toLowerCase();

  if (subtags.length === 0) {
    return hasLanguage(languageCode)
      ? SPEECH_LANGUAGE_BY_LANGUAGE[languageCode]
      : languageCode;
  }

  return [languageCode, ...subtags.map(normaliseSubtag)].join('-');
}
