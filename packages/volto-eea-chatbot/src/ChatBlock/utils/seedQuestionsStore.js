/**
 * Owns seed question generation outside React so the request survives an
 * unmounted EmptyState (e.g. the user started chatting) and still fills the
 * cache for the next render.
 */
import {
  dedupeQuestions,
  readCachedSeedQuestions,
  saveCachedSeedQuestions,
} from './seedQuestions';

export const SEED_QUESTIONS_REQUEST_TIMEOUT_MS = 30000;
export const SEED_QUESTIONS_FAILURE_COOLDOWN_MS = 30000;

/** @type {Map<string, Promise<string[]|null>>} */
const inFlight = new Map();
/** @type {Map<string, Set<Function>>} */
const listeners = new Map();
/** @type {Map<string, number>} */
const failedAt = new Map();
/** @type {Set<ReturnType<typeof setTimeout>>} */
const timers = new Set();
/** @type {Set<Function>} */
const storageListeners = new Set();
let epoch = 0;

/**
 * @param {object} [options]
 * @param {string|number} [options.assistantId]
 * @param {string|number} [options.blockId]
 * @returns {string}
 */
export function getSeedQuestionsCacheKey({ assistantId, blockId } = {}) {
  return `eea_seed_questions_${assistantId || 'default'}_${blockId || ''}`;
}

/** Test helper: also stops timers and invalidates settling requests. */
export function resetSeedQuestionsStore() {
  timers.forEach((id) => clearTimeout(id));
  timers.clear();
  if (typeof window !== 'undefined') {
    storageListeners.forEach((handler) => {
      window.removeEventListener('storage', handler);
    });
  }
  storageListeners.clear();
  inFlight.clear();
  listeners.clear();
  failedAt.clear();
  epoch += 1;
}

function notify(cacheKey) {
  const set = listeners.get(cacheKey);
  if (set) {
    set.forEach((listener) => listener());
  }
}

/**
 * @param {string} cacheKey
 * @param {Function} listener
 * @returns {Function} unsubscribe
 */
export function subscribeSeedQuestions(cacheKey, listener) {
  if (!cacheKey || typeof listener !== 'function') {
    return () => {};
  }
  let set = listeners.get(cacheKey);
  if (!set) {
    set = new Set();
    listeners.set(cacheKey, set);
  }
  set.add(listener);

  let onStorage;
  if (typeof window !== 'undefined' && window.addEventListener) {
    onStorage = (event) => {
      if (event.key === cacheKey) listener();
    };
    window.addEventListener('storage', onStorage);
    storageListeners.add(onStorage);
  }

  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(cacheKey) === set) {
      listeners.delete(cacheKey);
    }
    if (onStorage && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
      storageListeners.delete(onStorage);
    }
  };
}

function buildPayload({ assistantId, topics, count, persona }) {
  return {
    assistantId,
    topics,
    count,
    persona:
      persona?.name || persona?.description
        ? {
            name: persona.name,
            description: persona.description,
          }
        : undefined,
  };
}

/**
 * Resolves with the questions (fresh from cache, or generated), or `null` on
 * cooldown or failure. An in-flight promise is returned as-is. Never aborted by
 * a caller.
 *
 * @param {object} options
 * @param {string} options.cacheKey
 * @param {string|number} [options.assistantId]
 * @param {Array|string} [options.topics]
 * @param {number} [options.count]
 * @param {object} [options.persona]
 * @param {number} [options.cacheMinutes]
 * @returns {Promise<string[]|null>}
 */
export function prefetchSeedQuestions({
  cacheKey,
  assistantId,
  topics,
  count,
  persona,
  cacheMinutes,
}) {
  if (typeof window === 'undefined' || !cacheKey) {
    return Promise.resolve(null);
  }

  const entry = readCachedSeedQuestions(cacheKey, cacheMinutes);
  if (entry && !entry.isExpired) {
    return Promise.resolve(entry.questions);
  }

  if (inFlight.has(cacheKey)) {
    return inFlight.get(cacheKey);
  }

  const lastFailure = failedAt.get(cacheKey);
  if (
    lastFailure &&
    Date.now() - lastFailure < SEED_QUESTIONS_FAILURE_COOLDOWN_MS
  ) {
    return Promise.resolve(null);
  }

  const requestEpoch = epoch;
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timeoutId = null;
  if (controller) {
    timeoutId = setTimeout(
      () => controller.abort(),
      SEED_QUESTIONS_REQUEST_TIMEOUT_MS,
    );
    timers.add(timeoutId);
  }

  const request = fetch('/_rq/questions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(buildPayload({ assistantId, topics, count, persona })),
    ...(controller ? { signal: controller.signal } : {}),
  })
    .then((res) => (res.ok ? res.json() : { questions: [] }))
    .then((data) => {
      if (requestEpoch !== epoch) return null;
      const questions = dedupeQuestions(data?.questions);
      if (questions.length > 0) {
        failedAt.delete(cacheKey);
        saveCachedSeedQuestions(cacheKey, questions);
        return questions;
      }
      failedAt.set(cacheKey, Date.now());
      return null;
    })
    .catch(() => {
      if (requestEpoch !== epoch) return null;
      failedAt.set(cacheKey, Date.now());
      return null;
    })
    .then((questions) => {
      if (requestEpoch !== epoch) return questions;
      if (timeoutId) {
        clearTimeout(timeoutId);
        timers.delete(timeoutId);
      }
      inFlight.delete(cacheKey);
      if (questions && questions.length > 0) {
        notify(cacheKey);
      }
      return questions;
    });

  inFlight.set(cacheKey, request);
  return request;
}
