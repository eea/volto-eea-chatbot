import crypto from 'crypto';
import {
  DEFAULT_SEED_QUESTIONS_COUNT,
  normalizeTopics,
} from './ChatBlock/utils/seedQuestions';

export const DEFAULT_SERVER_SEED_QUESTIONS_CACHE_MINUTES = 60;
export const MAX_SEED_QUESTIONS_CACHE_ENTRIES = 200;
export const MAX_SEED_QUESTIONS_CACHE_ENTRY_BYTES = 10 * 1024;
export const MAX_SEED_QUESTIONS_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
export const SEED_QUESTIONS_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

const cache = new Map();
const runningGenerations = new Map();

export function getSeedQuestionsCacheTtlMs(
  raw = process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES,
) {
  if (raw === undefined || raw === null) {
    return DEFAULT_SERVER_SEED_QUESTIONS_CACHE_MINUTES * 60 * 1000;
  }
  const trimmed = String(raw).trim();
  if (trimmed === '' || trimmed.startsWith('-')) {
    return DEFAULT_SERVER_SEED_QUESTIONS_CACHE_MINUTES * 60 * 1000;
  }
  const minutes = Number(trimmed);
  if (!Number.isFinite(minutes) || minutes < 0) {
    return DEFAULT_SERVER_SEED_QUESTIONS_CACHE_MINUTES * 60 * 1000;
  }
  return minutes * 60 * 1000;
}

export function buildSeedQuestionsCacheKey({
  assistantId,
  persona,
  topics,
  count,
} = {}) {
  const numericAssistantId = Number(assistantId);
  const personaName = persona?.name ? String(persona.name) : '';
  const personaDescription = persona?.description
    ? String(persona.description)
    : '';
  const normalizedTopics = normalizeTopics(topics);
  const normalizedCount =
    Number(count) > 0 ? Number(count) : DEFAULT_SEED_QUESTIONS_COUNT;

  const serialized = JSON.stringify([
    numericAssistantId,
    personaName,
    personaDescription,
    normalizedTopics,
    normalizedCount,
  ]);

  return crypto.createHash('sha256').update(serialized).digest('hex');
}

function getSeedQuestionsMaxAgeMs(ttlMs) {
  return Math.max(MAX_SEED_QUESTIONS_CACHE_AGE_MS, ttlMs);
}

function prunePastMaxAge(now, ttlMs) {
  const maxAgeMs = getSeedQuestionsMaxAgeMs(ttlMs);
  for (const [entryKey, entry] of cache.entries()) {
    if (now - entry.generatedAt >= maxAgeMs) {
      cache.delete(entryKey);
    }
  }
}

function evictOldest() {
  let oldestKey = null;
  let oldestGeneratedAt = Infinity;
  for (const [entryKey, entry] of cache.entries()) {
    if (entry.generatedAt < oldestGeneratedAt) {
      oldestGeneratedAt = entry.generatedAt;
      oldestKey = entryKey;
    }
  }
  if (oldestKey !== null) {
    cache.delete(oldestKey);
  }
}

export function getSeedQuestionsCacheEntry(key, ttlMs) {
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }
  const now = Date.now();
  const ageMs = now - entry.generatedAt;
  if (ageMs >= getSeedQuestionsMaxAgeMs(ttlMs)) {
    cache.delete(key);
    return null;
  }
  return {
    questions: [...entry.questions],
    isFresh: ageMs < ttlMs,
    refreshBlocked: (entry.refreshBlockedUntil || 0) > now,
  };
}

export function markSeedQuestionsRefreshCooldown(key, ttlMs) {
  const entry = cache.get(key);
  if (!entry) {
    return;
  }
  const now = Date.now();
  if (now - entry.generatedAt >= getSeedQuestionsMaxAgeMs(ttlMs)) {
    cache.delete(key);
    return;
  }
  entry.refreshBlockedUntil = now + SEED_QUESTIONS_REFRESH_COOLDOWN_MS;
}

export function setSeedQuestionsCache(key, questions, ttlMs) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return false;
  }

  const serializedBytes = Buffer.byteLength(JSON.stringify(questions), 'utf8');
  if (serializedBytes > MAX_SEED_QUESTIONS_CACHE_ENTRY_BYTES) {
    return false;
  }

  const now = Date.now();
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_SEED_QUESTIONS_CACHE_ENTRIES) {
    prunePastMaxAge(now, ttlMs);
    while (cache.size >= MAX_SEED_QUESTIONS_CACHE_ENTRIES) {
      evictOldest();
    }
  }

  cache.set(key, { questions: [...questions], generatedAt: now });
  return true;
}

export function getRunningSeedQuestionsGeneration(key) {
  return runningGenerations.get(key) || null;
}

export function setRunningSeedQuestionsGeneration(key, promise) {
  runningGenerations.set(key, promise);
}

export function deleteRunningSeedQuestionsGeneration(key, promise) {
  if (runningGenerations.get(key) === promise) {
    runningGenerations.delete(key);
  }
}

export function resetSeedQuestionsCache() {
  cache.clear();
  runningGenerations.clear();
}
