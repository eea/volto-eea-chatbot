import { getLocalVoices } from './readAloudVoices';
import { toSpeechLanguage } from './speechLanguages';

const CONFIDENCE_THRESHOLD = 0.7;
const DETECT_TIMEOUT_MS = 1500;

export interface LanguageDetectionResult {
  detectedLanguage?: string;
  confidence?: number;
}

export interface LanguageDetectorInstance {
  detect: (text: string) => Promise<LanguageDetectionResult[]>;
}

export interface LanguageDetectorApi {
  availability: () => Promise<string>;
  create: () => Promise<LanguageDetectorInstance>;
}

const detectorCache = new WeakMap<
  LanguageDetectorApi['create'],
  Promise<LanguageDetectorInstance | null>
>();

/**
 * Returns the browser's built-in `LanguageDetector` API when present, or null.
 */
export function getLanguageDetectorApi(): LanguageDetectorApi | null {
  if (typeof window === 'undefined') return null;
  const api = (
    window as unknown as { LanguageDetector?: Partial<LanguageDetectorApi> }
  ).LanguageDetector;
  if (
    !api ||
    typeof api.availability !== 'function' ||
    typeof api.create !== 'function'
  ) {
    return null;
  }
  return api as LanguageDetectorApi;
}

/**
 * Shared loader/cache for the on-device `LanguageDetector` instance.
 *
 * Used by both early preparation on question submit and on-click detection so
 * at most one download/instance is created per page view. Only proceeds when
 * `availability()` is `'available'` or `'downloadable'`. Any failure clears
 * the cache entry so a subsequent question or click may retry, and errors are
 * swallowed (resolves to `null`).
 */
export function getOrCreateLanguageDetector(
  api: LanguageDetectorApi,
): Promise<LanguageDetectorInstance | null> {
  const existing = detectorCache.get(api.create);
  if (existing) {
    return existing;
  }

  let availabilityPromise: Promise<string>;
  try {
    availabilityPromise = Promise.resolve(api.availability());
  } catch {
    return Promise.resolve(null);
  }

  const promise = availabilityPromise
    .then((status) => {
      if (status !== 'available' && status !== 'downloadable') {
        detectorCache.delete(api.create);
        return null;
      }
      return api.create();
    })
    .then((detector) => {
      if (!detector || typeof detector.detect !== 'function') {
        detectorCache.delete(api.create);
        return null;
      }
      return detector;
    })
    .catch(() => {
      detectorCache.delete(api.create);
      return null;
    });

  detectorCache.set(api.create, promise);
  return promise;
}

/**
 * Fire-and-forget early preparation of `LanguageDetector` when a question is
 * submitted, provided the browser exposes both `LanguageDetector` and at least
 * one local voice (`localService === true`). Never awaits and swallows errors.
 */
export function prepareLanguageDetector(): void {
  const api = getLanguageDetectorApi();
  if (!api) return;

  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
  if (!synth || typeof synth.getVoices !== 'function') return;

  if (getLocalVoices(synth.getVoices()).length === 0) {
    return;
  }

  void getOrCreateLanguageDetector(api);
}

/**
 * Detects the language of spoken plain text using the shared `LanguageDetector`
 * instance, falling back to `fallbackLang` after 1.5 s, on error, or when
 * confidence is below 0.7.
 */
export async function detectLanguageWithTimeout(
  api: LanguageDetectorApi,
  plainText: string,
  fallbackLang: string,
): Promise<string> {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const detectPromise = getOrCreateLanguageDetector(api)
    .then((detector) => (detector ? detector.detect(plainText) : null))
    .then((results) => {
      const top = Array.isArray(results) ? results[0] : undefined;
      if (
        top &&
        typeof top.detectedLanguage === 'string' &&
        top.detectedLanguage &&
        top.detectedLanguage !== 'und' &&
        typeof top.confidence === 'number' &&
        top.confidence >= CONFIDENCE_THRESHOLD
      ) {
        return toSpeechLanguage(top.detectedLanguage);
      }
      return fallbackLang;
    })
    .catch(() => fallbackLang);

  const timeoutPromise = new Promise<string>((resolve) => {
    timeoutId = setTimeout(() => {
      timeoutId = null;
      resolve(fallbackLang);
    }, DETECT_TIMEOUT_MS);
  });

  try {
    return await Promise.race([detectPromise, timeoutPromise]);
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  }
}
