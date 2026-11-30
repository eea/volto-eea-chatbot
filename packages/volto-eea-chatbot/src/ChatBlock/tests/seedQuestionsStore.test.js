import '@testing-library/jest-dom';
import {
  getSeedQuestionsCacheKey,
  prefetchSeedQuestions,
  resetSeedQuestionsStore,
  subscribeSeedQuestions,
  SEED_QUESTIONS_FAILURE_COOLDOWN_MS,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/seedQuestionsStore';

describe('seedQuestionsStore', () => {
  let mockStorage = {};
  let originalFetch;

  const cacheKey = 'eea_seed_questions_24_block-1';

  const seedCache = (questions, ageMinutes = 0) => {
    mockStorage[cacheKey] = JSON.stringify({
      timestamp: Date.now() - ageMinutes * 60 * 1000,
      questions,
    });
  };

  const cachedQuestions = () => {
    const raw = mockStorage[cacheKey];
    return raw ? JSON.parse(raw).questions : null;
  };

  const fetchResolvingWith = (questions) =>
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ questions }),
      }),
    );

  beforeEach(() => {
    mockStorage = {};
    resetSeedQuestionsStore();
    originalFetch = global.fetch;
    Object.defineProperty(window, 'localStorage', {
      value: {
        getItem: vi.fn((key) => mockStorage[key] || null),
        setItem: vi.fn((key, val) => {
          mockStorage[key] = val;
        }),
        removeItem: vi.fn((key) => {
          delete mockStorage[key];
        }),
      },
      writable: true,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    resetSeedQuestionsStore();
  });

  it('builds a stable cache key', () => {
    expect(getSeedQuestionsCacheKey({ assistantId: 24, blockId: 'b1' })).toBe(
      'eea_seed_questions_24_b1',
    );
    expect(getSeedQuestionsCacheKey({})).toBe('eea_seed_questions_default_');
  });

  it('does not fetch when the cache is fresh', async () => {
    seedCache(['Cached Q?']);
    global.fetch = vi.fn();

    const result = await prefetchSeedQuestions({ cacheKey });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(result).toEqual(['Cached Q?']);
  });

  it('fetches, caches and returns generated questions for a missing entry', async () => {
    global.fetch = fetchResolvingWith(['Q1?', 'Q2?']);

    const result = await prefetchSeedQuestions({
      cacheKey,
      assistantId: 24,
      topics: ['Water'],
      count: 2,
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/_rq/questions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          assistantId: 24,
          topics: ['Water'],
          count: 2,
        }),
      }),
    );
    expect(result).toEqual(['Q1?', 'Q2?']);
    expect(cachedQuestions()).toEqual(['Q1?', 'Q2?']);
  });

  it('notifies subscribers only on a successful generation', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSeedQuestions(cacheKey, listener);

    global.fetch = fetchResolvingWith(['Q1?']);
    await prefetchSeedQuestions({ cacheKey });
    expect(listener).toHaveBeenCalledTimes(1);

    // Start over with an empty cache so the failing request is attempted
    unsubscribe();
    resetSeedQuestionsStore();
    mockStorage = {};
    const failingListener = vi.fn();
    const unsubscribeFailing = subscribeSeedQuestions(
      cacheKey,
      failingListener,
    );

    global.fetch = vi.fn(() => Promise.reject(new Error('nope')));
    await prefetchSeedQuestions({ cacheKey });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(failingListener).not.toHaveBeenCalled();

    unsubscribeFailing();
  });

  it('does not notify after the store is reset', async () => {
    const listener = vi.fn();
    subscribeSeedQuestions(cacheKey, listener);

    let resolveFetch;
    global.fetch = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const pending = prefetchSeedQuestions({ cacheKey });
    resetSeedQuestionsStore();

    resolveFetch({
      ok: true,
      json: () => Promise.resolve({ questions: ['Q1?'] }),
    });
    await pending;

    expect(listener).not.toHaveBeenCalled();
    expect(cachedQuestions()).toBeNull();
  });

  it('dedupes concurrent requests for the same key', async () => {
    let resolveFetch;
    global.fetch = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const first = prefetchSeedQuestions({ cacheKey });
    const second = prefetchSeedQuestions({ cacheKey });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);

    resolveFetch({
      ok: true,
      json: () => Promise.resolve({ questions: ['Q1?'] }),
    });
    await expect(first).resolves.toEqual(['Q1?']);
  });

  it('keeps expired questions and does not overwrite the cache on failure', async () => {
    seedCache(['Expired Q?'], 120);
    global.fetch = vi.fn(() => Promise.reject(new Error('Network error')));

    const result = await prefetchSeedQuestions({ cacheKey, cacheMinutes: 60 });

    expect(result).toBeNull();
    expect(cachedQuestions()).toEqual(['Expired Q?']);
  });

  it('treats a non-OK response as a failure', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ questions: ['Ignored'] }),
    });

    await expect(prefetchSeedQuestions({ cacheKey })).resolves.toBeNull();
    expect(cachedQuestions()).toBeNull();
  });

  it('treats an empty result as a failure', async () => {
    seedCache(['Expired Q?'], 120);
    global.fetch = fetchResolvingWith([]);

    const result = await prefetchSeedQuestions({ cacheKey, cacheMinutes: 60 });

    expect(result).toBeNull();
    expect(cachedQuestions()).toEqual(['Expired Q?']);
  });

  it('skips the request while the failure cooldown is active', async () => {
    global.fetch = vi.fn(() => Promise.reject(new Error('Network error')));

    await prefetchSeedQuestions({ cacheKey });
    expect(global.fetch).toHaveBeenCalledTimes(1);

    await prefetchSeedQuestions({ cacheKey });
    expect(global.fetch).toHaveBeenCalledTimes(1);

    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(
      realNow + SEED_QUESTIONS_FAILURE_COOLDOWN_MS + 1000,
    );

    await prefetchSeedQuestions({ cacheKey });
    expect(global.fetch).toHaveBeenCalledTimes(2);

    Date.now.mockRestore();
  });

  it('does not abort the request when the caller goes away', async () => {
    let resolveFetch;
    global.fetch = vi.fn(
      (url, options) =>
        new Promise((resolve) => {
          expect(options.signal).toBeDefined();
          resolveFetch = resolve;
        }),
    );

    const promise = prefetchSeedQuestions({ cacheKey });
    const signal = global.fetch.mock.calls[0][1].signal;

    resolveFetch({
      ok: true,
      json: () => Promise.resolve({ questions: ['Q1?'] }),
    });
    await promise;

    expect(signal.aborted).toBe(false);
    expect(cachedQuestions()).toEqual(['Q1?']);
  });
});
