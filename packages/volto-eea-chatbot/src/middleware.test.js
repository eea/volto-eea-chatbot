// Mock superagent
import * as superagent from 'superagent';
import middleware, { isPathAllowed, ALLOWED_PROXY_PATHS } from './middleware';
import {
  buildSeedQuestionsCacheKey,
  resetSeedQuestionsCache,
} from './seedQuestionsCache';

const realSetTimeout = setTimeout;

vi.mock('superagent', () => {
  const post = vi.fn().mockReturnValue({
    type: vi.fn().mockReturnValue({
      send: vi.fn().mockResolvedValue({
        headers: { 'set-cookie': ['session=abc; Max-Age=3600'] },
      }),
    }),
  });
  return { default: { post }, post };
});

// Mock node-fetch - use require() to get the mock reference in tests
vi.mock('node-fetch', () => {
  const mockPipe = vi.fn();
  const fn = vi.fn().mockResolvedValue({
    status: 200,
    headers: {
      get: vi.fn().mockReturnValue('application/json'),
      raw: vi.fn().mockReturnValue({}),
    },
    body: { pipe: mockPipe },
  });
  fn.__mockPipe = mockPipe;
  return { default: fn };
});

// Mock fs with stream callbacks
const _mockOnCallbacks = {};
vi.mock('fs', () => {
  const mockReadStream = {
    on: vi.fn((event, cb) => {
      _mockOnCallbacks[event] = cb;
      return mockReadStream;
    }),
  };
  const mockFs = {
    createReadStream: vi.fn(() => mockReadStream),
    createWriteStream: vi.fn(() => ({ write: vi.fn(), end: vi.fn() })),
    readFileSync: vi.fn(),
  };
  return {
    ...mockFs,
    default: mockFs,
  };
});

describe('src/middleware', () => {
  let req, res, next, nodeFetch;
  const originalEnv = process.env;

  beforeEach(async () => {
    vi.useFakeTimers();
    resetSeedQuestionsCache();
    process.env = { ...originalEnv };
    delete process.env.ONYX_ENABLE_SHARE;
    nodeFetch = (await import('node-fetch')).default;
    nodeFetch.mockReset();
    nodeFetch.mockResolvedValue({
      status: 200,
      headers: {
        get: vi.fn().mockReturnValue('application/json'),
        raw: vi.fn().mockReturnValue({}),
      },
      body: { pipe: nodeFetch.__mockPipe },
    });
    nodeFetch.__mockPipe.mockClear();

    // Reset stream callbacks
    Object.keys(_mockOnCallbacks).forEach((k) => delete _mockOnCallbacks[k]);

    req = {
      url: '/_da/chat/send-message',
      method: 'POST',
      body: { message: 'hello' },
      ip: '127.0.0.1',
      headers: {},
    };
    res = {
      send: vi.fn(),
      set: vi.fn(),
      setHeader: vi.fn(),
      write: vi.fn(),
      end: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
    next = vi.fn();
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  const setShareSwitch = (value) => {
    if (value === undefined) {
      delete process.env.ONYX_ENABLE_SHARE;
    } else {
      process.env.ONYX_ENABLE_SHARE = value;
    }
  };

  it('returns error when ONYX_API_KEY is missing', async () => {
    delete process.env.ONYX_API_KEY;
    await middleware(req, res, next);
    expect(res.send).toHaveBeenCalledWith({
      error: 'Invalid configuration: missing ONYX api key',
    });
  });

  it('proxies POST request with api_key and pipes response', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';

    await middleware(req, res, next);

    expect(nodeFetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/chat/send-message',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-key',
        }),
        body: JSON.stringify({ message: 'hello' }),
      }),
      { message: 'hello' },
    );
    expect(res.set).toHaveBeenCalledWith('Content-Type', 'application/json');
    expect(nodeFetch.__mockPipe).toHaveBeenCalledWith(res);
  });

  it('handles related question paths', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.url = '/_rq/chat/send-message';

    await middleware(req, res, next);

    expect(nodeFetch).toHaveBeenCalledWith(
      'http://localhost:3000/api/chat/send-message',
      expect.any(Object),
      expect.anything(),
    );
  });

  it('sends error response when fetch throws', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';

    nodeFetch.mockRejectedValueOnce(
      Object.assign(new Error('Network error'), {
        response: { text: 'Connection refused' },
      }),
    );

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await middleware(req, res, next);

    expect(res.send).toHaveBeenCalledWith({
      error: 'Onyx error: Connection refused',
    });
    consoleSpy.mockRestore();
  });

  it('handles error without response text', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';

    nodeFetch.mockRejectedValueOnce(new Error('No response'));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await middleware(req, res, next);

    expect(res.send).toHaveBeenCalledWith({
      error: 'Onyx error: error',
    });
    consoleSpy.mockRestore();
  });

  it('handles GET requests without body', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.method = 'GET';
    req.url = '/_da/persona/1';
    req.body = null;

    await middleware(req, res, next);

    const lastCall = nodeFetch.mock.calls[nodeFetch.mock.calls.length - 1];
    expect(lastCall[1].body).toBeUndefined();
    expect(nodeFetch).toHaveBeenCalledTimes(1);
    expect(nodeFetch.__mockPipe).toHaveBeenCalledWith(res);
  });

  // Express defaults to 200 when the proxy never sets a status, so every Onyx
  // error reached the browser as a success. The evidence client cannot tell a
  // missing chunk from a found one (or a gateway throttle from a response) unless
  // the upstream status survives the proxy.
  it('caps an oversized carried context before forwarding it', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.url = '/_da/chat/send-chat-message';
    req.method = 'POST';
    req.body = {
      message: 'hello',
      additional_context: 'x'.repeat(2000005),
    };

    await middleware(req, res, next);

    const forwarded = JSON.parse(nodeFetch.mock.calls[0][1].body);
    expect(forwarded.additional_context).toHaveLength(2000000);
    expect(forwarded.message).toBe('hello');
  });

  it('propagates an upstream 404 instead of flattening it to 200', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.method = 'GET';
    req.url = '/_da/document/chunk-info?document_id=doc-1&chunk_id=9';
    req.body = null;
    nodeFetch.mockResolvedValueOnce({
      status: 404,
      headers: {
        get: vi.fn().mockReturnValue('application/json'),
        raw: vi.fn().mockReturnValue({}),
      },
      body: { pipe: vi.fn() },
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('propagates an upstream 429 so the client can retry it', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.method = 'GET';
    req.url = '/_da/document/chunk-info?document_id=doc-1&chunk_id=0';
    req.body = null;
    nodeFetch.mockResolvedValueOnce({
      status: 429,
      headers: {
        get: vi.fn().mockReturnValue('application/json'),
        raw: vi.fn().mockReturnValue({}),
      },
      body: { pipe: vi.fn() },
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(429);
  });

  it('answers 200 for a successful proxied chunk', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.method = 'GET';
    req.url = '/_da/document/chunk-info?document_id=doc-1&chunk_id=0';
    req.body = null;

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('uses mock create-chat-session when MOCK_LLM_FILE_PATH is set', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    process.env.MOCK_LLM_FILE_PATH = '/tmp/mock.jsonl';
    req.url = '/_da/chat/create-chat-session';

    const middlewarePromise = middleware(req, res, next);
    vi.advanceTimersByTime(1000);
    await middlewarePromise.catch(() => {});

    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/plain');
    expect(res.setHeader).toHaveBeenCalledWith('Transfer-Encoding', 'chunked');
  });

  it('uses mock send-message with stream when MOCK_LLM_FILE_PATH is set', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    process.env.MOCK_LLM_FILE_PATH = '/tmp/mock.jsonl';
    req.url = '/_da/chat/send-message';

    const middlewarePromise = middleware(req, res, next);

    // Advance past the 2000ms mock delay
    vi.advanceTimersByTime(2000);
    await Promise.resolve();
    await Promise.resolve();

    const fs = await import('fs');
    expect(fs.createReadStream).toHaveBeenCalledWith('/tmp/mock.jsonl', {
      encoding: 'utf8',
    });

    // Simulate data event
    if (_mockOnCallbacks.data) {
      _mockOnCallbacks.data('{"ind":1}\n{"ind":2}\n');
    }

    // Simulate end event
    if (_mockOnCallbacks.end) {
      _mockOnCallbacks.end();
    }

    vi.advanceTimersByTime(5000);
    await middlewarePromise.catch(() => {});

    expect(res.write).toHaveBeenCalled();
  });

  it('dumps LLM response when DUMP_LLM_FILE_PATH is set', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    process.env.DUMP_LLM_FILE_PATH = '/tmp/dumped_response.jsonl';

    await middleware(req, res, next);

    const fs = await import('fs');
    expect(fs.createWriteStream).toHaveBeenCalledWith(
      '/tmp/dumped_response.jsonl',
    );
  });

  it('does not auto-patch sharing_status to public when create-chat-session succeeds', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    req.url = '/_da/chat/create-chat-session';
    req.method = 'POST';
    req.body = { persona_id: 1 };

    let patchCalled = false;
    nodeFetch.mockImplementation(async (url, opts) => {
      if (url.includes('/chat/create-chat-session')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          body: {
            pipe: (destination) => {
              destination.status(200);
              destination.send(
                JSON.stringify({ chat_session_id: 'test-session-uuid-1234' }),
              );
            },
          },
        };
      }
      if (opts?.method === 'PATCH') {
        patchCalled = true;
      }
      return { status: 200, headers: { get: () => 'application/json' } };
    });

    await middleware(req, res, next);

    expect(patchCalled).toBe(false);
  });

  it('promotes session to public via share-chat-session endpoint', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    req.url =
      '/_da/chat/share-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa';
    req.method = 'POST';
    req.body = undefined;

    const calls = [];

    nodeFetch.mockImplementation(async (url, opts) => {
      calls.push({ url, method: opts.method, body: opts.body });
      if (url.includes('/api/chat/get-chat-session/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chat_session_id: '46277749-db60-44f2-9de1-c5dca2eb68fa',
            description: 'A conversation',
            shared_status: 'private',
            messages: [],
          }),
        };
      }
      return { ok: true, status: 200 };
    });

    await middleware(req, res, next);

    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch.url).toContain(
      '/chat/chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa',
    );
    expect(JSON.parse(patch.body)).toEqual({ sharing_status: 'public' });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith(
      JSON.stringify({
        success: true,
        chat_session_id: '46277749-db60-44f2-9de1-c5dca2eb68fa',
        published: ['46277749-db60-44f2-9de1-c5dca2eb68fa'],
      }),
    );
  });

  it('publishes ancestors oldest first and the shared session last', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const child = '33333333-3333-4333-8333-333333333333';
    const parent = '22222222-2222-4222-8222-222222222222';
    const grandparent = '11111111-1111-4111-8111-111111111111';

    req.url = `/_da/chat/share-chat-session/${child}`;
    req.method = 'POST';
    req.body = undefined;

    const published = [];
    nodeFetch.mockImplementation(async (url, opts) => {
      if (opts.method === 'PATCH') {
        published.push(url.split('/chat-session/')[1]);
        return { ok: true, status: 200 };
      }
      const descriptions = {
        [child]: `Follow-up [parent:${parent}]`,
        [parent]: `Middle [parent:${grandparent}]`,
        [grandparent]: 'Root conversation',
      };
      const id = Object.keys(descriptions).find((key) => url.includes(key));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          chat_session_id: id,
          description: descriptions[id],
          shared_status: 'private',
          messages: [],
        }),
      };
    });

    await middleware(req, res, next);

    expect(published).toEqual([grandparent, parent, child]);
    expect(res.send).toHaveBeenCalledWith(
      expect.stringContaining('"success":true'),
    );
  });

  it('publishes the readable suffix when an ancestor is gone', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const child = '44444444-4444-4444-8444-444444444444';
    const missing = '55555555-5555-4555-8555-555555555555';

    req.url = `/_da/chat/share-chat-session/${child}`;
    req.method = 'POST';
    req.body = undefined;

    const published = [];
    nodeFetch.mockImplementation(async (url, opts) => {
      if (opts.method === 'PATCH') {
        published.push(url.split('/chat-session/')[1]);
        return { ok: true, status: 200 };
      }
      if (url.includes(missing)) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          chat_session_id: child,
          description: `Follow-up [parent:${missing}]`,
          shared_status: 'private',
          messages: [],
        }),
      };
    });

    await middleware(req, res, next);

    expect(published).toEqual([child]);
    expect(res.send).toHaveBeenCalledWith(
      expect.stringContaining('"partial":true'),
    );
  });

  it('publishes nothing and fails when a publish call fails', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const child = '66666666-6666-4666-8666-666666666666';
    const parent = '77777777-7777-4777-8777-777777777777';

    req.url = `/_da/chat/share-chat-session/${child}`;
    req.method = 'POST';
    req.body = undefined;

    const published = [];
    nodeFetch.mockImplementation(async (url, opts) => {
      if (opts.method === 'PATCH') {
        if (url.includes(child)) {
          return { ok: false, status: 500 };
        }
        published.push(url.split('/chat-session/')[1]);
        return { ok: true, status: 200 };
      }
      const descriptions = {
        [child]: `Follow-up [parent:${parent}]`,
        [parent]: 'Root conversation',
      };
      const id = Object.keys(descriptions).find((key) => url.includes(key));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          chat_session_id: id,
          description: descriptions[id],
          shared_status: 'private',
          messages: [],
        }),
      };
    });

    await middleware(req, res, next);

    // The ancestor was published before the failure, but the shared session
    // never became public, so no link can show a broken chain.
    expect(published).toEqual([parent]);
    expect(res.status).toHaveBeenCalledWith(502);
  });

  it('aborts a publish walk on a server error instead of sharing a suffix', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const child = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const parent = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    req.url = `/_da/chat/share-chat-session/${child}`;
    req.method = 'POST';
    req.body = undefined;

    const published = [];
    nodeFetch.mockImplementation(async (url, opts) => {
      if (opts.method === 'PATCH') {
        published.push(url.split('/chat-session/')[1]);
        return { ok: true, status: 200 };
      }
      if (url.includes(parent)) {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          chat_session_id: child,
          description: `Follow-up [parent:${parent}]`,
          shared_status: 'private',
          messages: [],
        }),
      };
    });

    await middleware(req, res, next);

    expect(published).toEqual([]);
    expect(res.status).toHaveBeenCalledWith(502);
  });

  it('answers 404 when the shared session no longer exists', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    req.url =
      '/_da/chat/share-chat-session/cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    req.method = 'POST';
    req.body = undefined;

    nodeFetch.mockImplementation(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    }));

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('labels each stitched message with the session that owns it', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const child = '88888888-8888-4888-8888-888888888888';
    const parent = '99999999-9999-4999-8999-999999999999';

    req.url = `/_da/chat/get-chat-session/${child}`;
    req.method = 'GET';

    nodeFetch.mockImplementation(async (url) => {
      const isParent = url.includes(parent);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          chat_session_id: isParent ? parent : child,
          description: isParent
            ? 'Root conversation'
            : `Follow-up [parent:${parent}]`,
          shared_status: 'public',
          messages: [
            {
              message_id: isParent ? 1 : 2,
              message_type: 'user',
              message: isParent ? 'First' : 'Second',
            },
          ],
        }),
      };
    });

    await middleware(req, res, next);

    const payload = JSON.parse(res.send.mock.calls.at(-1)[0]);
    expect(payload.messages.map((m) => m.chat_session_id)).toEqual([
      parent,
      child,
    ]);
    expect(payload.partial).toBeUndefined();
  });

  it('enforces ?is_shared=true and returns sanitized public chat session', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    req.url = '/_da/chat/get-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa';
    req.method = 'GET';
    req.body = undefined;

    const mockSession = {
      chat_session_id: '46277749-db60-44f2-9de1-c5dca2eb68fa',
      description: 'Shared Conversation Title',
      persona_id: 1,
      persona_name: 'EEA Assistant',
      shared_status: 'public',
      internal_secret_field: 'should-be-stripped',
      messages: [
        {
          message_id: 1,
          message_type: 'user',
          message: 'What is air quality?',
          parent_message: null,
          latest_child_message: 2,
          time_sent: '2026-11-05T00:00:00Z',
        },
        {
          message_id: 2,
          message_type: 'assistant',
          message: 'Air quality in Europe is improving [1].',
          parent_message: 1,
          latest_child_message: null,
          context_docs: [{ document_id: 'doc1', blurb: 'Blurb' }],
          citations: { 1: 'doc1' },
          time_sent: '2026-11-05T00:00:05Z',
        },
      ],
    };

    nodeFetch.mockImplementation(async (url) => {
      expect(url).toContain(
        '/api/chat/get-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa?is_shared=true',
      );
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        json: () => Promise.resolve(mockSession),
      };
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    const sentData = JSON.parse(res.send.mock.calls[0][0]);
    expect(sentData.chat_session_id).toBe(
      '46277749-db60-44f2-9de1-c5dca2eb68fa',
    );
    expect(sentData.internal_secret_field).toBeUndefined();
    expect(sentData.messages).toHaveLength(2);
  });

  it('returns 404 if shared_status is not public for get-chat-session', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    req.url = '/_da/chat/get-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa';
    req.method = 'GET';

    nodeFetch.mockImplementation(async () => ({
      status: 200,
      headers: { get: () => 'application/json' },
      json: () =>
        Promise.resolve({
          chat_session_id: '46277749-db60-44f2-9de1-c5dca2eb68fa',
          shared_status: 'private',
        }),
    }));

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith(
      JSON.stringify({ error: 'Conversation not found or private' }),
    );
  });

  it('stitches chained parent session messages and strips parent tag from description', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const childSessionId = '22222222-2222-4222-8222-222222222222';
    const parentSessionId = '11111111-1111-4111-8111-111111111111';

    req.url = `/_da/chat/get-chat-session/${childSessionId}`;
    req.method = 'GET';

    nodeFetch.mockImplementation(async (url) => {
      if (url.includes(childSessionId)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () =>
            Promise.resolve({
              chat_session_id: childSessionId,
              description: `Follow-up query [parent:${parentSessionId}]`,
              persona_id: 1,
              shared_status: 'public',
              messages: [
                {
                  message_id: 10,
                  message_type: 'user',
                  message: 'What about in Germany?',
                },
                {
                  message_id: 11,
                  message_type: 'assistant',
                  message: 'In Germany, air quality is monitored closely.',
                },
              ],
            }),
        };
      }
      if (url.includes(parentSessionId)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () =>
            Promise.resolve({
              chat_session_id: parentSessionId,
              description: 'Initial Air Quality Discussion',
              persona_id: 1,
              shared_status: 'public',
              messages: [
                {
                  message_id: 1,
                  message_type: 'user',
                  message: 'What is air quality?',
                },
                {
                  message_id: 2,
                  message_type: 'assistant',
                  message: 'Air quality measures pollutants in the air.',
                },
              ],
            }),
        };
      }
      return { status: 404, headers: { get: () => 'application/json' } };
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    const sentData = JSON.parse(res.send.mock.calls[0][0]);
    expect(sentData.chat_session_id).toBe(childSessionId);
    expect(sentData.description).toBe('Follow-up query');
    expect(sentData.messages).toHaveLength(4);
    expect(sentData.messages[0].message).toBe('What is air quality?');
    expect(sentData.messages[1].message).toBe(
      'Air quality measures pollutants in the air.',
    );
    expect(sentData.messages[2].message).toBe('What about in Germany?');
    expect(sentData.messages[3].message).toBe(
      'In Germany, air quality is monitored closely.',
    );
  });

  it('stops parent stitching safely when parent session is private', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const childSessionId = '22222222-2222-4222-8222-222222222222';
    const privateParentId = '33333333-3333-4333-8333-333333333333';

    req.url = `/_da/chat/get-chat-session/${childSessionId}`;
    req.method = 'GET';

    nodeFetch.mockImplementation(async (url) => {
      if (url.includes(childSessionId)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () =>
            Promise.resolve({
              chat_session_id: childSessionId,
              description: `Child [parent:${privateParentId}]`,
              persona_id: 1,
              shared_status: 'public',
              messages: [
                {
                  message_id: 10,
                  message_type: 'user',
                  message: 'Child question',
                },
              ],
            }),
        };
      }
      if (url.includes(privateParentId)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () =>
            Promise.resolve({
              chat_session_id: privateParentId,
              shared_status: 'private',
              messages: [{ message_id: 1, message: 'Private secret' }],
            }),
        };
      }
      return { status: 404, headers: { get: () => 'application/json' } };
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    const sentData = JSON.parse(res.send.mock.calls[0][0]);
    expect(sentData.messages).toHaveLength(1);
    expect(sentData.messages[0].message).toBe('Child question');
  });

  it('prevents infinite loops on cyclic parent session references', async () => {
    delete process.env.MOCK_LLM_FILE_PATH;
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://onyx.test';

    const sessionA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sessionB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    req.url = `/_da/chat/get-chat-session/${sessionA}`;
    req.method = 'GET';

    nodeFetch.mockImplementation(async (url) => {
      if (url.includes(sessionA)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () =>
            Promise.resolve({
              chat_session_id: sessionA,
              description: `Session A [parent:${sessionB}]`,
              persona_id: 1,
              shared_status: 'public',
              messages: [{ message_id: 1, message: 'Msg from A' }],
            }),
        };
      }
      if (url.includes(sessionB)) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: () =>
            Promise.resolve({
              chat_session_id: sessionB,
              description: `Session B [parent:${sessionA}]`,
              persona_id: 1,
              shared_status: 'public',
              messages: [{ message_id: 2, message: 'Msg from B' }],
            }),
        };
      }
      return { status: 404, headers: { get: () => 'application/json' } };
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    const sentData = JSON.parse(res.send.mock.calls[0][0]);
    // Should terminate gracefully and include both A and B without an infinite loop
    expect(sentData.messages).toHaveLength(2);
  });

  it('rejects disallowed paths with 404', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.url = '/_da/admin/users/delete';
    req.method = 'POST';

    await middleware(req, res, next);

    expect(res.statusCode).toBe(404);
    expect(res.send).toHaveBeenCalledWith({ error: 'Not Found' });
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  it('rejects allowed path with wrong HTTP method', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.url = '/_da/persona';
    req.method = 'DELETE';

    await middleware(req, res, next);

    expect(res.statusCode).toBe(404);
    expect(res.send).toHaveBeenCalledWith({ error: 'Not Found' });
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  it('rejects path traversal attempts', async () => {
    process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';
    req.url = '/_da/../../etc/passwd';
    req.method = 'GET';

    await middleware(req, res, next);

    expect(res.statusCode).toBe(404);
    expect(res.send).toHaveBeenCalledWith({ error: 'Not Found' });
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  describe('share server switch (ONYX_ENABLE_SHARE)', () => {
    const sessionId = '46277749-db60-44f2-9de1-c5dca2eb68fa';
    const disabledBody = { error: 'Sharing is disabled' };

    const expectRefused = (status = 403, body = disabledBody) => {
      expect(res.statusCode).toBe(status);
      expect(res.send).toHaveBeenCalledWith(body);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(superagent.default.post).not.toHaveBeenCalled();
    };

    const shareRequest = (prefix) => {
      req.url = `/${prefix}/chat/share-chat-session/${sessionId}`;
      req.method = 'POST';
      req.body = undefined;
    };

    beforeEach(() => {
      delete process.env.MOCK_LLM_FILE_PATH;
      process.env.ONYX_URL = 'http://onyx.test';
      superagent.post.mockClear();
    });

    const shareSucceeds = () => {
      nodeFetch.mockImplementation(async (url, opts) => {
        if (opts.method === 'PATCH') {
          return { ok: true, status: 200 };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            chat_session_id: sessionId,
            description: 'A conversation',
            shared_status: 'private',
            messages: [],
          }),
        };
      });
    };

    it.each([
      ['unset', undefined],
      ['empty', ''],
      ['true', 'true'],
    ])(
      'allows sharing via /_da when ONYX_ENABLE_SHARE is %s',
      async (_label, value) => {
        setShareSwitch(value);
        process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
        shareRequest('_da');
        shareSucceeds();

        await middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(200);
        expect(nodeFetch).toHaveBeenCalled();
        expect(res.send).toHaveBeenCalledWith(
          JSON.stringify({
            success: true,
            chat_session_id: sessionId,
            published: [sessionId],
          }),
        );
      },
    );

    it.each([
      [
        'ONYX_ENABLE_SHARE is "false"',
        'false',
        `/_da/chat/share-chat-session/${sessionId}`,
        403,
        disabledBody,
      ],
      [
        'ONYX_ENABLE_SHARE is "FALSE"',
        'FALSE',
        `/_da/chat/share-chat-session/${sessionId}`,
        403,
        disabledBody,
      ],
      [
        'ONYX_ENABLE_SHARE is " false "',
        ' false ',
        `/_da/chat/share-chat-session/${sessionId}`,
        403,
        disabledBody,
      ],
      [
        'ONYX_ENABLE_SHARE is "0"',
        '0',
        `/_da/chat/share-chat-session/${sessionId}`,
        403,
        disabledBody,
      ],
      [
        'the URL has a query string',
        'false',
        `/_da/chat/share-chat-session/${sessionId}?x=1`,
        403,
        disabledBody,
      ],
      [
        'the UUID is upper-case',
        'false',
        `/_da/chat/share-chat-session/${sessionId.toUpperCase()}`,
        403,
        disabledBody,
      ],
      [
        'the path contains a doubled prefix',
        'false',
        `/_da/chat/_da/share-chat-session/${sessionId}`,
        404,
        { error: 'Not Found' },
      ],
    ])(
      'refuses sharing via /_da when %s',
      async (_label, value, url, status, body) => {
        setShareSwitch(value);
        process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
        req.url = url;
        req.method = 'POST';
        req.body = undefined;

        await middleware(req, res, next);

        expectRefused(status, body);
      },
    );

    it('refuses sharing via /_rq when sharing is disabled', async () => {
      setShareSwitch('false');
      process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
      shareRequest('_rq');

      await middleware(req, res, next);

      expectRefused();
    });

    it.each([
      [
        'with an API key',
        () => {
          process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
        },
      ],
      [
        'with no API key',
        () => {
          delete process.env.ONYX_API_KEY;
        },
      ],
    ])(
      'refuses sharing before any credential check %s',
      async (_label, configure) => {
        setShareSwitch('false');
        configure();
        shareRequest('_da');

        await middleware(req, res, next);

        expectRefused();
      },
    );

    it('reads ONYX_ENABLE_SHARE per request, not at module load', async () => {
      process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
      shareRequest('_da');
      shareSucceeds();
      setShareSwitch(undefined);

      await middleware(req, res, next);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(nodeFetch).toHaveBeenCalled();

      res.send.mockClear();
      nodeFetch.mockClear();
      setShareSwitch('false');

      await middleware(req, res, next);
      expectRefused();

      res.send.mockClear();
      nodeFetch.mockClear();
      setShareSwitch(undefined);

      await middleware(req, res, next);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(nodeFetch).toHaveBeenCalled();
    });

    it('leaves other routes alone when sharing is disabled', async () => {
      setShareSwitch('false');
      process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
      req.url = '/_da/chat/send-message';
      req.method = 'POST';
      req.body = { message: 'hello' };

      await middleware(req, res, next);

      expect(nodeFetch).toHaveBeenCalled();
      expect(res.statusCode).not.toBe(403);
    });

    it('serves an already shared conversation when sharing is disabled', async () => {
      setShareSwitch('false');
      process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
      req.url = `/_da/chat/get-chat-session/${sessionId}`;
      req.method = 'GET';
      req.body = undefined;
      nodeFetch.mockImplementation(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          chat_session_id: sessionId,
          description: 'Shared conversation',
          shared_status: 'public',
          messages: [],
        }),
      }));

      await middleware(req, res, next);

      expect(nodeFetch).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(JSON.parse(res.send.mock.calls.at(-1)[0]).chat_session_id).toBe(
        sessionId,
      );
    });
  });

  describe('upstream URL forwarding and special-handler selection', () => {
    const sessionId = '46277749-db60-44f2-9de1-c5dca2eb68fa';

    beforeEach(() => {
      delete process.env.MOCK_LLM_FILE_PATH;
      process.env.ONYX_API_KEY = 'test-key'; //betterleaks:allow
      process.env.ONYX_URL = 'http://onyx.test';
    });

    it('forwards the chunk-info query to Onyx unchanged', async () => {
      req.method = 'GET';
      req.url = '/_da/document/chunk-info?document_id=doc-1&chunk_id=9';
      req.body = null;

      await middleware(req, res, next);

      expect(nodeFetch).toHaveBeenCalledTimes(1);
      expect(nodeFetch.mock.calls[0][0]).toBe(
        'http://onyx.test/api/document/chunk-info?document_id=doc-1&chunk_id=9',
      );
    });

    it('forwards an encoded document id query unchanged', async () => {
      req.method = 'GET';
      req.url =
        '/_da/document/chunk-info?document_id=https%3A%2F%2Fexample.org%2Fa%3Fb%3D1&chunk_id=9';
      req.body = null;

      await middleware(req, res, next);

      expect(nodeFetch.mock.calls[0][0]).toBe(
        'http://onyx.test/api/document/chunk-info?document_id=https%3A%2F%2Fexample.org%2Fa%3Fb%3D1&chunk_id=9',
      );
    });

    it('forwards the persona query to Onyx unchanged', async () => {
      req.method = 'GET';
      req.url = '/_da/persona?include_deleted=false';
      req.body = null;

      await middleware(req, res, next);

      expect(nodeFetch.mock.calls[0][0]).toBe(
        'http://onyx.test/api/persona?include_deleted=false',
      );
    });

    it('forces only is_shared=true on get-chat-session even when the visitor sends parameters', async () => {
      req.method = 'GET';
      req.url = `/_da/chat/get-chat-session/${sessionId}?is_shared=false`;
      req.body = null;

      nodeFetch.mockResolvedValue({
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({
          chat_session_id: sessionId,
          description: 'Shared conversation',
          shared_status: 'public',
          messages: [],
        }),
      });

      await middleware(req, res, next);

      expect(nodeFetch.mock.calls[0][0]).toBe(
        `http://onyx.test/api/chat/get-chat-session/${sessionId}?is_shared=true`,
      );
    });

    it.each(
      [
        [
          'persona',
          (id) => `/_da/persona?x=/chat/share-chat-session/${id}`,
          (id) =>
            `http://onyx.test/api/persona?x=/chat/share-chat-session/${id}`,
        ],
        [
          'chunk-info',
          (id) =>
            `/_da/document/chunk-info?document_id=doc-1&chunk_id=9&x=/chat/share-chat-session/${id}`,
          (id) =>
            `http://onyx.test/api/document/chunk-info?document_id=doc-1&chunk_id=9&x=/chat/share-chat-session/${id}`,
        ],
      ].flatMap(([route, requestUrl, upstreamUrl]) => [
        [route, 'unset', undefined, requestUrl, upstreamUrl],
        [route, 'false', 'false', requestUrl, upstreamUrl],
      ]),
    )(
      'treats a query mentioning share-chat-session on %s as an ordinary request when ONYX_ENABLE_SHARE is %s',
      async (_route, _label, switchValue, requestUrl, upstreamUrl) => {
        setShareSwitch(switchValue);
        req.method = 'GET';
        req.url = requestUrl(sessionId);
        req.body = null;

        await middleware(req, res, next);

        expect(nodeFetch).toHaveBeenCalledTimes(1);
        expect(nodeFetch.mock.calls[0][0]).toBe(upstreamUrl(sessionId));
        expect(nodeFetch.mock.calls[0][1].method).toBe('GET');
        expect(
          nodeFetch.mock.calls.some((call) => call[1]?.method === 'PATCH'),
        ).toBe(false);
        expect(res.status).toHaveBeenCalledWith(200);
      },
    );
  });
});

describe('isPathAllowed', () => {
  it('allows all defined _da proxy paths with correct methods', () => {
    expect(isPathAllowed('/persona', 'GET', ALLOWED_PROXY_PATHS)).toBe(true);
    expect(isPathAllowed('/persona/25', 'GET', ALLOWED_PROXY_PATHS)).toBe(true);
    expect(
      isPathAllowed('/chat/create-chat-session', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(true);
    expect(
      isPathAllowed('/chat/send-message', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(true);
    expect(
      isPathAllowed('/chat/send-chat-message', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(true);
    expect(
      isPathAllowed(
        '/chat/create-chat-message-feedback',
        'POST',
        ALLOWED_PROXY_PATHS,
      ),
    ).toBe(true);
    expect(
      isPathAllowed(
        '/chat/get-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa',
        'GET',
        ALLOWED_PROXY_PATHS,
      ),
    ).toBe(true);
    expect(
      isPathAllowed(
        '/chat/share-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa',
        'POST',
        ALLOWED_PROXY_PATHS,
      ),
    ).toBe(true);
  });

  it('rejects invalid UUIDs for get-chat-session', () => {
    expect(
      isPathAllowed(
        '/chat/get-chat-session/not-a-valid-uuid',
        'GET',
        ALLOWED_PROXY_PATHS,
      ),
    ).toBe(false);
    expect(
      isPathAllowed(
        '/chat/get-chat-session/46277749-db60-44f2-9de1-c5dca2eb68fa',
        'POST',
        ALLOWED_PROXY_PATHS,
      ),
    ).toBe(false);
  });

  it('rejects allowed paths with wrong methods', () => {
    expect(isPathAllowed('/persona', 'POST', ALLOWED_PROXY_PATHS)).toBe(false);
    expect(
      isPathAllowed('/chat/send-message', 'GET', ALLOWED_PROXY_PATHS),
    ).toBe(false);
  });

  it('rejects disallowed paths', () => {
    expect(
      isPathAllowed('/admin/users/delete', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(false);
    expect(isPathAllowed('/../../etc/passwd', 'GET', ALLOWED_PROXY_PATHS)).toBe(
      false,
    );
    expect(isPathAllowed('/api/debug', 'GET', ALLOWED_PROXY_PATHS)).toBe(false);
  });

  it('strips query strings before comparison', () => {
    expect(
      isPathAllowed(
        '/persona?include_deleted=false',
        'GET',
        ALLOWED_PROXY_PATHS,
      ),
    ).toBe(true);
    expect(
      isPathAllowed('/persona/25?fields=name', 'GET', ALLOWED_PROXY_PATHS),
    ).toBe(true);
  });

  it('rejects non-numeric persona IDs', () => {
    expect(isPathAllowed('/persona/abc', 'GET', ALLOWED_PROXY_PATHS)).toBe(
      false,
    );
  });
});

describe('isPathAllowed with _rq paths', () => {
  it('allows related question paths via shared allowlist', () => {
    expect(
      isPathAllowed('/chat/create-chat-session', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(true);
    expect(
      isPathAllowed('/chat/send-message', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(true);
    expect(
      isPathAllowed('/chat/send-chat-message', 'POST', ALLOWED_PROXY_PATHS),
    ).toBe(true);
  });
});

describe('POST /_rq/questions', () => {
  let req, res, next, nodeFetch;
  const originalEnv = process.env;

  beforeEach(async () => {
    resetSeedQuestionsCache();
    process.env = { ...originalEnv };
    process.env.ONYX_API_KEY = 'test-api-key'; //betterleaks:allow
    process.env.ONYX_URL = 'http://localhost:3000';

    nodeFetch = (await import('node-fetch')).default;
    nodeFetch.mockClear();

    req = {
      url: '/_rq/questions',
      method: 'POST',
      headers: {},
      body: {},
      query: {},
    };
    res = {
      send: vi.fn(),
      set: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
    next = vi.fn();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('returns empty questions when neither assistantId nor ONYX_SEED_QUESTIONS_ASSISTANT_ID is configured', async () => {
    delete process.env.ONYX_SEED_QUESTIONS_ASSISTANT_ID;
    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({ questions: [] });
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  it('uses ONYX_SEED_QUESTIONS_ASSISTANT_ID when no assistantId is in body', async () => {
    process.env.ONYX_SEED_QUESTIONS_ASSISTANT_ID = '42';
    req.body = { topics: ['Biodiversity'] };

    nodeFetch.mockImplementation((url, opts) => {
      if (url.includes('/api/persona/42')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ id: 42, name: 'Default Assistant' }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ chat_session_id: 'session-42' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        const bodyObj = JSON.parse(opts.body);
        expect(bodyObj.message).toContain('Biodiversity');
        expect(bodyObj.message).toContain('even distribution');
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            Promise.resolve(
              '1. Question from Default?\n2. Second question from Default?',
            ),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      questions: ['Question from Default?', 'Second question from Default?'],
    });
  });

  it('body assistantId overrides ONYX_SEED_QUESTIONS_ASSISTANT_ID', async () => {
    process.env.ONYX_SEED_QUESTIONS_ASSISTANT_ID = '42';
    req.body = {
      assistantId: 10,
      persona: { name: 'Freshwater', description: 'Water data' },
      topics: ['wetlands'],
    };

    nodeFetch.mockImplementation((url, opts) => {
      if (url.includes('/api/persona/10')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ id: 10, name: 'Freshwater' }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ chat_session_id: 'session-10' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        const bodyObj = JSON.parse(opts.body);
        expect(bodyObj.message).toContain(
          'Do not mention or reference "Freshwater"',
        );
        expect(bodyObj.message).toContain('wetlands');
        expect(bodyObj.message).toContain('even distribution');
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            Promise.resolve(
              JSON.stringify(['Custom Question A', 'Custom Question B']),
            ),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      questions: ['Custom Question A', 'Custom Question B'],
    });
  });

  it('handles follow-up questions when query and answer are provided', async () => {
    req.body = {
      assistantId: 24,
      query: 'What is climate change?',
      answer: 'It refers to long-term shifts in temperatures.',
    };

    nodeFetch.mockImplementation((url, opts) => {
      if (url.includes('/api/persona/24')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ id: 24 }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ chat_session_id: 's24' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        const bodyObj = JSON.parse(opts.body);
        expect(bodyObj.message).toBe(
          'Question: What is climate change?\nAnswer:\nIt refers to long-term shifts in temperatures.',
        );
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            Promise.resolve(
              '1. What are greenhouse gases?\n2. How is Europe affected?',
            ),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      questions: ['What are greenhouse gases?', 'How is Europe affected?'],
    });
  });

  it.each([
    ['query', { query: 'What is climate change?' }],
    ['answer', { answer: 'It refers to long-term shifts in temperatures.' }],
  ])(
    'forwards the visitor address and search-only tool limit for related questions given a %s',
    async (_label, extraBody) => {
      req.headers = { 'x-forwarded-for': '203.0.113.9' };
      req.ip = '198.51.100.7';
      req.body = { assistantId: 24, ...extraBody };

      const seen = [];
      nodeFetch.mockImplementation((url, opts) => {
        seen.push({ url, headers: opts.headers, body: opts.body });
        if (url.includes('/api/persona/24')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 24 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ chat_session_id: 's24' }),
          });
        }
        if (url.includes('/api/chat/send-chat-message')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve('1. First follow-up?\n2. Second?'),
          });
        }
        return Promise.resolve({ ok: false, status: 404 });
      });

      await middleware(req, res, next);

      expect(seen).toHaveLength(3);
      for (const call of seen) {
        expect(call.headers['X-Forwarded-For']).toBe('203.0.113.9');
      }
      const sendCall = seen.find((call) =>
        call.url.includes('/api/chat/send-chat-message'),
      );
      expect(JSON.parse(sendCall.body).allowed_tool_ids).toEqual([1]);
      expect(res.send).toHaveBeenCalledWith({
        questions: ['First follow-up?', 'Second?'],
      });
    },
  );

  it('uses req.ip for the related-questions X-Forwarded-For when the header is absent', async () => {
    req.headers = {};
    req.ip = '198.51.100.7';
    req.body = { assistantId: 24, query: 'What is climate change?' };

    const seen = [];
    nodeFetch.mockImplementation((url, opts) => {
      seen.push({ url, headers: opts.headers, body: opts.body });
      if (url.includes('/api/persona/24')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 24 }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ chat_session_id: 's24' }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '1. A?\n2. B?',
      });
    });

    await middleware(req, res, next);

    expect(seen).toHaveLength(3);
    for (const call of seen) {
      expect(call.headers['X-Forwarded-For']).toBe('198.51.100.7');
    }
  });

  it('leaves X-Forwarded-For out of related-questions requests when there is no visitor address', async () => {
    req.headers = {};
    req.ip = undefined;
    req.body = { assistantId: 24, query: 'What is climate change?' };

    const seen = [];
    nodeFetch.mockImplementation((url, opts) => {
      seen.push({ url, headers: opts.headers, body: opts.body });
      if (url.includes('/api/persona/24')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 24 }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ chat_session_id: 's24' }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '1. A?\n2. B?',
      });
    });

    await middleware(req, res, next);

    expect(seen).toHaveLength(3);
    for (const call of seen) {
      expect(call.headers).not.toHaveProperty('X-Forwarded-For');
    }
  });

  it('forwards X-Forwarded-For but no tool restriction on the send-message fallback', async () => {
    req.headers = { 'x-forwarded-for': '203.0.113.9' };
    req.body = {
      assistantId: 24,
      query: 'What is climate change?',
      answer: 'It shifts temperatures.',
    };

    const seen = [];
    nodeFetch.mockImplementation((url, opts) => {
      seen.push({ url, headers: opts.headers, body: opts.body });
      if (url.includes('/api/persona/24')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 24 }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ chat_session_id: 's24' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        return Promise.resolve({ ok: false, status: 404 });
      }
      if (url.includes('/api/chat/send-message')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => '1. A?\n2. B?',
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(seen).toHaveLength(4);
    for (const call of seen) {
      expect(call.headers['X-Forwarded-For']).toBe('203.0.113.9');
    }
    const fallback = seen.find((call) =>
      call.url.includes('/api/chat/send-message'),
    );
    expect(JSON.parse(fallback.body).allowed_tool_ids).toBeUndefined();
  });

  it('sends neither X-Forwarded-For nor allowed_tool_ids for seed questions', async () => {
    req.headers = { 'x-forwarded-for': '203.0.113.9' };
    req.ip = '198.51.100.7';
    req.body = { assistantId: 24 };

    const seen = [];
    nodeFetch.mockImplementation((url, opts) => {
      seen.push({ url, headers: opts.headers, body: opts.body });
      if (url.includes('/api/persona/24')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 24 }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ chat_session_id: 's24' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: async () => '1. A?\n2. B?',
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(seen).toHaveLength(3);
    for (const call of seen) {
      expect(call.headers).not.toHaveProperty('X-Forwarded-For');
    }
    const sendCall = seen.find((call) =>
      call.url.includes('/api/chat/send-chat-message'),
    );
    expect(JSON.parse(sendCall.body).allowed_tool_ids).toBeUndefined();
  });

  it('returns empty questions when assistant does not exist on Onyx', async () => {
    req.body = { assistantId: 99 };

    nodeFetch.mockImplementation((url) => {
      if (url.includes('/api/persona/99')) {
        return Promise.resolve({ ok: false, status: 404 });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({ questions: [] });
  });

  it('returns empty questions when chat session creation fails', async () => {
    req.body = { assistantId: 5 };

    nodeFetch.mockImplementation((url) => {
      if (url.includes('/api/persona/5')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({ ok: false, status: 500 });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({ questions: [] });
  });

  it('rejects unsupported HTTP methods with 405 Method Not Allowed', async () => {
    req.method = 'DELETE';
    await middleware(req, res, next);

    expect(res.statusCode).toBe(405);
    expect(res.send).toHaveBeenCalledWith({ error: 'Method Not Allowed' });
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  it('rejects non-numeric assistantId with empty questions without making upstream fetch', async () => {
    req.body = { assistantId: '../../admin/users' };
    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({ questions: [] });
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  it('returns empty questions when assistantId cannot be converted to a string', async () => {
    req.body = { assistantId: { toString: 1 } };

    await expect(middleware(req, res, next)).resolves.toBeUndefined();

    expect(nodeFetch).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.set).toHaveBeenCalledWith('Content-Type', 'application/json');
    expect(res.send).toHaveBeenCalledWith({ questions: [] });
  });

  it('accepts only string or number assistantId values', async () => {
    req.body = { assistantId: { toString: () => '42' } };

    await expect(middleware(req, res, next)).resolves.toBeUndefined();

    expect(nodeFetch).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.set).toHaveBeenCalledWith('Content-Type', 'application/json');
    expect(res.send).toHaveBeenCalledWith({ questions: [] });
  });

  it('handles GET /_rq/questions with query parameters', async () => {
    req.method = 'GET';
    req.url = '/_rq/questions?assistantId=12&topics=Climate,Freshwater&count=2';
    req.body = {};

    nodeFetch.mockImplementation((url, opts) => {
      if (url.includes('/api/persona/12')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ id: 12 }),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ chat_session_id: 's12' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        const bodyObj = JSON.parse(opts.body);
        expect(bodyObj.message).toContain('Climate');
        expect(bodyObj.message).toContain('Freshwater');
        expect(bodyObj.message).toContain(
          'Generate exactly 2 starter questions',
        );
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () =>
            Promise.resolve('1. Climate Question?\n2. Freshwater Question?'),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      questions: ['Climate Question?', 'Freshwater Question?'],
    });
  });

  it('does not leak raw JSON lines when upstream stream emits empty content or error packet', async () => {
    req.body = { assistantId: 7 };

    // Stream contains metadata/error packets but no message content
    const streamText = [
      JSON.stringify({
        ind: 0,
        obj: { type: 'error', error: 'Internal onyx error' },
      }),
      JSON.stringify({ ind: 1, obj: { type: 'stop' } }),
    ].join('\n');

    nodeFetch.mockImplementation((url) => {
      if (url.includes('/api/persona/7')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
        });
      }
      if (url.includes('/api/chat/create-chat-session')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ chat_session_id: 's7' }),
        });
      }
      if (url.includes('/api/chat/send-chat-message')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(streamText),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });

    await middleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith({
      questions: [],
    });
  });

  describe('server-side seed questions cache', () => {
    const mockSuccessfulGeneration = (questions) => {
      nodeFetch.mockImplementation((url) => {
        if (url.includes('/api/persona/')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 42 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ chat_session_id: 'session-cached' }),
          });
        }
        if (url.includes('/api/chat/send-chat-message')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve(questions.join('\n')),
          });
        }
        return Promise.resolve({ ok: false, status: 404 });
      });
    };

    const mockGenerationCapturingPrompts = (questions) => {
      const prompts = [];
      nodeFetch.mockImplementation((url, opts) => {
        if (url.includes('/api/persona/')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 42 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ chat_session_id: 'session-cached' }),
          });
        }
        if (url.includes('/api/chat/send-chat-message')) {
          prompts.push(JSON.parse(opts.body).message);
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve(questions.join('\n')),
          });
        }
        return Promise.resolve({ ok: false, status: 404 });
      });
      return prompts;
    };

    const mockStreamGeneration = (streamText) => {
      nodeFetch.mockImplementation((url) => {
        if (url.includes('/api/persona/')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 42 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ chat_session_id: 'session-cached' }),
          });
        }
        if (url.includes('/api/chat/send-chat-message')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve(streamText),
          });
        }
        return Promise.resolve({ ok: false, status: 404 });
      });
    };

    const makeRes = () => ({
      send: vi.fn(),
      set: vi.fn(),
      status: vi.fn().mockReturnThis(),
    });

    const makeQuestionReq = (body = { assistantId: 42 }) => ({
      url: '/_rq/questions',
      method: 'POST',
      headers: {},
      body,
      query: {},
    });

    const createDeferredFetch = () => {
      const sends = [];
      const sendsById = new Map();

      nodeFetch.mockImplementation((url, opts) => {
        if (url.includes('/api/persona/')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 42 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ chat_session_id: 'session-shared' }),
          });
        }
        if (url.includes('/api/chat/send-chat-message')) {
          const body = JSON.parse(opts.body);
          let resolveSend;
          const promise = new Promise((resolve) => {
            resolveSend = resolve;
          });
          const deferred = {
            assistantId: body.alternate_assistant_id,
            opts,
            resolve: resolveSend,
          };
          sends.push(deferred);
          const assistantId = body.alternate_assistant_id;
          if (!sendsById.has(assistantId)) sendsById.set(assistantId, []);
          sendsById.get(assistantId).push(deferred);
          return promise;
        }
        return Promise.resolve({ ok: false, status: 404 });
      });

      const resolveDeferred = (deferred, questions) => {
        deferred.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(questions.join('\n')),
        });
      };

      return {
        sends,
        sendsById,
        resolveSend: (index, questions) =>
          resolveDeferred(sends[index], questions),
        resolveSendFor: (assistantId, questions) =>
          resolveDeferred(sendsById.get(assistantId)[0], questions),
      };
    };

    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
      delete process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES;
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('returns cached seed questions on a second request without any fetch', async () => {
      mockSuccessfulGeneration(['1. First question?', '2. Second question?']);

      const req1 = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42, topics: ['Climate'], count: 2 },
        query: {},
      };
      const res1 = makeRes();
      await middleware(req1, res1, next);

      expect(res1.status).toHaveBeenCalledWith(200);
      expect(res1.set).toHaveBeenCalledWith('Content-Type', 'application/json');
      expect(res1.send).toHaveBeenCalledWith({
        questions: ['First question?', 'Second question?'],
      });
      expect(nodeFetch).toHaveBeenCalledTimes(3);

      nodeFetch.mockClear();

      const req2 = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42, topics: ['Climate'], count: 2 },
        query: {},
      };
      const res2 = makeRes();
      await middleware(req2, res2, next);

      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res2.status).toHaveBeenCalledWith(200);
      expect(res2.set).toHaveBeenCalledWith('Content-Type', 'application/json');
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['First question?', 'Second question?'],
      });
    });

    it('runs configuration checks before checking the cache', async () => {
      mockSuccessfulGeneration(['1. Cached question?']);

      const req1 = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };
      await middleware(req1, makeRes(), next);
      nodeFetch.mockClear();

      delete process.env.ONYX_API_KEY;
      const resNoKey = makeRes();
      await middleware(req1, resNoKey, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resNoKey.status).toHaveBeenCalledWith(200);
      expect(resNoKey.send).toHaveBeenCalledWith({ questions: [] });

      process.env.ONYX_API_KEY = 'test-api-key'; //betterleaks:allow
      delete process.env.ONYX_URL;
      const resNoUrl = makeRes();
      await middleware(req1, resNoUrl, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resNoUrl.status).toHaveBeenCalledWith(200);
      expect(resNoUrl.send).toHaveBeenCalledWith({ questions: [] });
    });

    it('keeps serving the set at 60 minutes while refreshing it, without extending lifetime on hit', async () => {
      mockSuccessfulGeneration(['1. Initial question?']);

      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };
      await middleware(req, makeRes(), next);
      nodeFetch.mockClear();

      // Hit at 30 minutes should not extend expiry
      vi.advanceTimersByTime(30 * 60 * 1000);
      const resAt30 = makeRes();
      await middleware(req, resAt30, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resAt30.send).toHaveBeenCalledWith({
        questions: ['Initial question?'],
      });

      // Still fresh 1ms before 60 minutes from generation
      vi.advanceTimersByTime(30 * 60 * 1000 - 1);
      const resBefore60 = makeRes();
      await middleware(req, resBefore60, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resBefore60.send).toHaveBeenCalledWith({
        questions: ['Initial question?'],
      });

      // At exactly 60 minutes from generation, the old set is served at once
      // and a background refresh starts.
      mockSuccessfulGeneration(['1. Refreshed question?']);
      vi.advanceTimersByTime(1);
      nodeFetch.mockClear();
      const resAt60 = makeRes();
      await middleware(req, resAt60, next);
      expect(resAt60.send).toHaveBeenCalledWith({
        questions: ['Initial question?'],
      });
      await flushMicrotasks();
      await flushMicrotasks();
      expect(nodeFetch).toHaveBeenCalledTimes(3);

      nodeFetch.mockClear();
      const resRefreshed = makeRes();
      await middleware(req, resRefreshed, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resRefreshed.send).toHaveBeenCalledWith({
        questions: ['Refreshed question?'],
      });
    });

    it('removes an entry past the maximum age when it is met even if regeneration fails', async () => {
      mockSuccessfulGeneration(['1. Original question?']);
      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };
      await middleware(req, makeRes(), next);
      nodeFetch.mockClear();

      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      nodeFetch.mockResolvedValue({ ok: false, status: 500 });
      const resExpired = makeRes();
      await middleware(req, resExpired, next);
      expect(nodeFetch).toHaveBeenCalled();
      expect(resExpired.send).toHaveBeenCalledWith({ questions: [] });

      // Even if TTL is later lengthened, the removed entry is gone
      process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '120';
      nodeFetch.mockClear();
      mockSuccessfulGeneration(['1. Fresh after removal?']);
      const resAfter = makeRes();
      await middleware(req, resAfter, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(resAfter.send).toHaveBeenCalledWith({
        questions: ['Fresh after removal?'],
      });
    });

    it('uses ONYX_SEED_QUESTIONS_CACHE_MINUTES read on each request', async () => {
      process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '15';
      mockSuccessfulGeneration(['1. Fifteen min question?']);
      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };

      await middleware(req, makeRes(), next);
      nodeFetch.mockClear();

      vi.advanceTimersByTime(15 * 60 * 1000 - 1);
      const resBefore = makeRes();
      await middleware(req, resBefore, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resBefore.send).toHaveBeenCalledWith({
        questions: ['Fifteen min question?'],
      });

      mockSuccessfulGeneration(['1. Regenerated at 15m?']);
      vi.advanceTimersByTime(1);
      nodeFetch.mockClear();
      const resAt15 = makeRes();
      await middleware(req, resAt15, next);
      expect(resAt15.send).toHaveBeenCalledWith({
        questions: ['Fifteen min question?'],
      });
      await flushMicrotasks();
      await flushMicrotasks();
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      nodeFetch.mockClear();
      const resAfter = makeRes();
      await middleware(req, resAfter, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resAfter.send).toHaveBeenCalledWith({
        questions: ['Regenerated at 15m?'],
      });
    });

    it('disables cache reads and writes when ONYX_SEED_QUESTIONS_CACHE_MINUTES is 0', async () => {
      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };

      // With cache off, first request does not populate cache
      process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '0';
      mockSuccessfulGeneration(['1. Uncached question?']);
      await middleware(req, makeRes(), next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      nodeFetch.mockClear();

      // Turning cache back on still misses because the 0-TTL request did not write
      delete process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES;
      mockSuccessfulGeneration(['1. Stored question?']);
      await middleware(req, makeRes(), next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      nodeFetch.mockClear();

      // Turning cache off skips reading the stored entry AND does not overwrite it
      process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '0';
      mockSuccessfulGeneration(['1. Bypassed question?']);
      const resOff = makeRes();
      await middleware(req, resOff, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(resOff.send).toHaveBeenCalledWith({
        questions: ['Bypassed question?'],
      });
      nodeFetch.mockClear();

      // Turning cache back on still serves the previously stored entry untouched
      delete process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES;
      const resBack = makeRes();
      await middleware(req, resBack, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resBack.send).toHaveBeenCalledWith({
        questions: ['Stored question?'],
      });
    });

    it.each(['', '   ', '-5', '-0', 'abc', 'Infinity', '10min'])(
      'falls back to 60 minutes for invalid ONYX_SEED_QUESTIONS_CACHE_MINUTES=%j',
      async (envValue) => {
        process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = envValue;
        mockSuccessfulGeneration(['1. Fallback TTL question?']);
        const req = {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 42 },
          query: {},
        };

        await middleware(req, makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000 - 1);
        const resBefore60 = makeRes();
        await middleware(req, resBefore60, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resBefore60.send).toHaveBeenCalledWith({
          questions: ['Fallback TTL question?'],
        });

        vi.advanceTimersByTime(1);
        mockSuccessfulGeneration(['1. After 60m?']);
        nodeFetch.mockClear();
        const resAt60 = makeRes();
        await middleware(req, resAt60, next);
        expect(resAt60.send).toHaveBeenCalledWith({
          questions: ['Fallback TTL question?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        nodeFetch.mockClear();
        const resRefreshed = makeRes();
        await middleware(req, resRefreshed, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resRefreshed.send).toHaveBeenCalledWith({
          questions: ['After 60m?'],
        });
      },
    );

    it('does not share cached sets when assistant, persona name, persona description, topics, or count differ', async () => {
      const baseBody = {
        assistantId: 42,
        persona: { name: 'Climate', description: 'Climate reports' },
        topics: ['Emissions', 'Water'],
        count: 4,
      };
      const variants = [
        { ...baseBody, assistantId: 43 },
        {
          ...baseBody,
          persona: { name: 'Biodiversity', description: 'Climate reports' },
        },
        {
          ...baseBody,
          persona: { name: 'Climate', description: 'Air quality reports' },
        },
        { ...baseBody, topics: ['Emissions', 'Air'] },
        { ...baseBody, topics: ['Water', 'Emissions'] },
        { ...baseBody, count: 6 },
      ];

      mockSuccessfulGeneration(['1. Base question?']);
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: baseBody,
          query: {},
        },
        makeRes(),
        next,
      );
      nodeFetch.mockClear();

      for (const [index, body] of variants.entries()) {
        mockSuccessfulGeneration([`1. Variant ${index}?`]);
        const variantRes = makeRes();
        await middleware(
          {
            url: '/_rq/questions',
            method: 'POST',
            headers: {},
            body,
            query: {},
          },
          variantRes,
          next,
        );
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(variantRes.send).toHaveBeenCalledWith({
          questions: [`Variant ${index}?`],
        });
        nodeFetch.mockClear();
      }
    });

    it('shares cached sets when requests normalize to the same prompt inputs', async () => {
      process.env.ONYX_SEED_QUESTIONS_ASSISTANT_ID = '42';
      mockSuccessfulGeneration(['1. Shared question?']);

      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: {
            assistantId: 42,
            persona: { name: 'EEA', description: 'Environment' },
            topics: ['Climate', 'Water'],
            count: 4,
          },
          query: {},
        },
        makeRes(),
        next,
      );
      nodeFetch.mockClear();

      const equivalentRequests = [
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: {
            persona: { name: 'EEA', description: 'Environment' },
            topics: 'Climate\nWater',
          },
          query: {},
        },
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: {
            assistantId: '42',
            persona: { name: 'EEA', description: 'Environment' },
            topics: [{ topic: ' Climate ' }, { name: 'Water' }, ''],
            count: '4',
          },
          query: {},
        },
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: {
            assistantId: ' 42 ',
            persona: { name: 'EEA', description: 'Environment' },
            topics: ['Climate', 'Water'],
            count: -1,
          },
          query: {},
        },
        {
          url: '/_rq/questions?assistantId=42&topics=Climate,Water&count=0&personaName=EEA&personaDescription=Environment',
          method: 'GET',
          headers: {},
          body: {},
          query: {},
        },
      ];

      for (const equivalentReq of equivalentRequests) {
        const resEq = makeRes();
        await middleware(equivalentReq, resEq, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resEq.send).toHaveBeenCalledWith({
          questions: ['Shared question?'],
        });
      }
    });

    it.each([
      {
        label: 'empty arrays',
        persona: { name: [], description: [] },
      },
      {
        label: 'an array name',
        persona: { name: ['EEA'] },
      },
      {
        label: 'blank strings',
        persona: { name: '   ', description: '\t' },
      },
      {
        label: 'a non-string description only',
        persona: { description: ['Private description'] },
      },
    ])(
      'treats persona with $label as absent for the key and the prompt',
      async ({ persona }) => {
        const prompts = mockGenerationCapturingPrompts([
          '1. Generic persona question?',
        ]);
        const res = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, persona }),
          res,
          next,
        );

        expect(prompts).toHaveLength(1);
        expect(prompts[0]).not.toContain('questions about');
        expect(prompts[0]).not.toContain('reference ""');
        expect(prompts[0]).not.toContain('EEA');
        expect(prompts[0]).not.toContain('Private description');
        expect(res.send).toHaveBeenCalledWith({
          questions: ['Generic persona question?'],
        });

        nodeFetch.mockClear();
        const noPersonaRes = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42 }),
          noPersonaRes,
          next,
        );
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(noPersonaRes.send).toHaveBeenCalledWith({
          questions: ['Generic persona question?'],
        });
      },
    );

    it('uses the normalized persona consistently for key, prompt and extraction', async () => {
      const prompts = mockGenerationCapturingPrompts([
        '1. According to EEA, is air clean?',
      ]);
      const res = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 42, persona: { name: ' EEA ' } }),
        res,
        next,
      );

      expect(prompts[0]).toContain('reference "EEA"');
      expect(prompts[0]).not.toContain(' EEA ');
      expect(res.send).toHaveBeenCalledWith({
        questions: ['is air clean?'],
      });

      nodeFetch.mockClear();
      const sameRes = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 42, persona: { name: 'EEA' } }),
        sameRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(sameRes.send).toHaveBeenCalledWith({
        questions: ['is air clean?'],
      });
    });

    it('normalizes a stateful count once and uses that value for key and prompt', async () => {
      let valueOfCalls = 0;
      const statefulCount = {
        valueOf: () => {
          valueOfCalls += 1;
          return valueOfCalls + 1;
        },
      };
      const prompts = mockGenerationCapturingPrompts(['1. Counted question?']);
      await middleware(
        makeQuestionReq({ assistantId: 42, count: statefulCount }),
        makeRes(),
        next,
      );

      expect(valueOfCalls).toBe(1);
      expect(prompts[0]).toContain('up to 2 questions');

      nodeFetch.mockClear();
      const sameRes = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 42, count: 2 }),
        sameRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(sameRes.send).toHaveBeenCalledWith({
        questions: ['Counted question?'],
      });
    });

    it('shares fractional and large counts with their normalized prompt values', async () => {
      const prompts = mockGenerationCapturingPrompts(['1. Fractional?']);
      await middleware(
        makeQuestionReq({ assistantId: 42, count: 2.5 }),
        makeRes(),
        next,
      );
      expect(prompts[0]).toContain('up to 2.5 questions');
      nodeFetch.mockClear();
      const fractionalRes = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 42, count: '2.5' }),
        fractionalRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(fractionalRes.send).toHaveBeenCalledWith({
        questions: ['Fractional?'],
      });

      const largePrompts = mockGenerationCapturingPrompts(['1. Large?']);
      await middleware(
        makeQuestionReq({ assistantId: 43, count: 1000000000 }),
        makeRes(),
        next,
      );
      expect(largePrompts[0]).toContain('up to 1000000000 questions');
      nodeFetch.mockClear();
      const largeRes = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 43, count: '1000000000' }),
        largeRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(largeRes.send).toHaveBeenCalledWith({
        questions: ['Large?'],
      });
    });

    it('normalizes stateful topic objects once and uses that value for key and prompt', async () => {
      let topicReads = 0;
      const statefulTopic = {
        get topic() {
          topicReads += 1;
          return topicReads === 1 ? 'Climate' : 'Wrong topic';
        },
      };
      const prompts = mockGenerationCapturingPrompts(['1. Topic question?']);
      await middleware(
        makeQuestionReq({ assistantId: 42, topics: [statefulTopic] }),
        makeRes(),
        next,
      );

      expect(topicReads).toBe(1);
      expect(prompts[0]).toContain('- Climate: 4 question(s)');
      expect(prompts[0]).not.toContain('Wrong topic');

      nodeFetch.mockClear();
      const sameRes = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 42, topics: ['Climate'] }),
        sameRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(sameRes.send).toHaveBeenCalledWith({
        questions: ['Topic question?'],
      });
    });

    it('hashes cache keys as SHA-256 hex without exposing raw inputs', () => {
      const key = buildSeedQuestionsCacheKey({
        assistantId: 42,
        persona: { name: 'SensitivePersona', description: 'PrivateDesc' },
        topics: ['SecretTopic'],
        count: 4,
      });

      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(key).not.toContain('SensitivePersona');
      expect(key).not.toContain('PrivateDesc');
      expect(key).not.toContain('SecretTopic');
    });

    it.each([
      {
        label: 'body.query only',
        req: {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 42, query: 'What is climate change?' },
          query: {},
        },
      },
      {
        label: 'body.answer only',
        req: {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 42, answer: 'Long-term temperature shifts.' },
          query: {},
        },
      },
      {
        label: 'body.query and body.answer',
        req: {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: {
            assistantId: 42,
            query: 'What is climate change?',
            answer: 'Long-term temperature shifts.',
          },
          query: {},
        },
      },
      {
        label: 'query string query param',
        req: {
          url: '/_rq/questions?assistantId=42&query=air+quality',
          method: 'GET',
          headers: {},
          body: {},
          query: {},
        },
      },
      {
        label: 'query string answer param',
        req: {
          url: '/_rq/questions?assistantId=42&answer=improving',
          method: 'GET',
          headers: {},
          body: {},
          query: {},
        },
      },
    ])(
      'never reads or writes the cache when the request has $label',
      async ({ req: bypassReq }) => {
        // First request with query/answer must not write to the seed cache
        mockSuccessfulGeneration(['1. Follow-up question?']);
        const resFirst = makeRes();
        await middleware(bypassReq, resFirst, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(resFirst.send).toHaveBeenCalledWith({
          questions: ['Follow-up question?'],
        });
        nodeFetch.mockClear();

        // Populate seed cache for the same assistantId without query/answer
        mockSuccessfulGeneration(['1. Seed question?']);
        const seedReq = {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 42 },
          query: {},
        };
        const resSeed = makeRes();
        await middleware(seedReq, resSeed, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(resSeed.send).toHaveBeenCalledWith({
          questions: ['Seed question?'],
        });
        nodeFetch.mockClear();

        // Request with query/answer must not read the seed cache and must not overwrite it
        mockSuccessfulGeneration(['1. Fresh follow-up?']);
        const resBypass = makeRes();
        await middleware(bypassReq, resBypass, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(resBypass.send).toHaveBeenCalledWith({
          questions: ['Fresh follow-up?'],
        });
        nodeFetch.mockClear();

        // Seed cache still returns the original seed questions
        const resSeedHit = makeRes();
        await middleware(seedReq, resSeedHit, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resSeedHit.send).toHaveBeenCalledWith({
          questions: ['Seed question?'],
        });
      },
    );

    it('never stores upstream failures, thrown errors, or empty results', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const seedReq = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };

      // Persona check failure (404)
      nodeFetch.mockResolvedValueOnce({ ok: false, status: 404 });
      const res404 = makeRes();
      await middleware(seedReq, res404, next);
      expect(res404.send).toHaveBeenCalledWith({ questions: [] });

      // Network throw
      nodeFetch.mockRejectedValueOnce(new Error('network down'));
      const resThrow = makeRes();
      await middleware(seedReq, resThrow, next);
      expect(resThrow.send).toHaveBeenCalledWith({ questions: [] });

      // Empty result from Onyx
      mockSuccessfulGeneration([]);
      const resEmpty = makeRes();
      await middleware(seedReq, resEmpty, next);
      expect(resEmpty.send).toHaveBeenCalledWith({ questions: [] });
      expect(consoleSpy).toHaveBeenCalledTimes(3);
      const loggedLines = consoleSpy.mock.calls.map((call) =>
        call.map(String).join(' '),
      );
      expect(loggedLines[0]).toContain('unknown assistant');
      expect(loggedLines[0]).toContain('404');
      expect(loggedLines[1]).toContain('request failed');
      expect(loggedLines[2]).toContain('empty result');
      nodeFetch.mockClear();

      // Next request must still fetch and then cache the real questions
      mockSuccessfulGeneration(['1. Recovered question?']);
      const resRecovered = makeRes();
      await middleware(seedReq, resRecovered, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(resRecovered.send).toHaveBeenCalledWith({
        questions: ['Recovered question?'],
      });
      consoleSpy.mockRestore();
    });

    it('does not store partial content when the stream ends with an error packet', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const errorStream = [
        JSON.stringify({
          ind: 0,
          obj: { content: '1. Partial question?\n2. Cut off' },
        }),
        JSON.stringify({
          ind: 1,
          obj: { type: 'error', error: 'Internal onyx error' },
        }),
      ].join('\n');
      mockStreamGeneration(errorStream);
      const req = makeQuestionReq();
      const res = makeRes();
      await middleware(req, res, next);

      expect(res.send).toHaveBeenCalledWith({
        questions: ['Partial question?', 'Cut off'],
      });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      expect(consoleSpy.mock.calls[0].map(String).join(' ')).toContain(
        'error packet in stream',
      );

      nodeFetch.mockClear();
      mockSuccessfulGeneration(['1. Whole question?']);
      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['Whole question?'],
      });

      nodeFetch.mockClear();
      const res3 = makeRes();
      await middleware(req, res3, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res3.send).toHaveBeenCalledWith({
        questions: ['Whole question?'],
      });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      consoleSpy.mockRestore();
    });

    it('does not store partial content when a raw error line follows it', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const errorStream = [
        JSON.stringify({
          ind: 0,
          obj: { content: '1. Raw partial?\n2. Half' },
        }),
        JSON.stringify({ error: 'boom' }),
      ].join('\n');
      mockStreamGeneration(errorStream);
      const req = makeQuestionReq();
      const res = makeRes();
      await middleware(req, res, next);

      expect(res.send).toHaveBeenCalledWith({
        questions: ['Raw partial?', 'Half'],
      });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      expect(consoleSpy.mock.calls[0].map(String).join(' ')).toContain(
        'error packet in stream',
      );

      nodeFetch.mockClear();
      mockSuccessfulGeneration(['1. Whole after raw error?']);
      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['Whole after raw error?'],
      });

      nodeFetch.mockClear();
      const res3 = makeRes();
      await middleware(req, res3, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res3.send).toHaveBeenCalledWith({
        questions: ['Whole after raw error?'],
      });
      consoleSpy.mockRestore();
    });

    it('does not treat a null error value as an error packet', async () => {
      const stream = [
        JSON.stringify({
          ind: 0,
          obj: { content: '1. Null error question?' },
        }),
        JSON.stringify({ error: null }),
        JSON.stringify({ obj: { error: null } }),
      ].join('\n');
      mockStreamGeneration(stream);
      const req = makeQuestionReq();
      const res = makeRes();
      await middleware(req, res, next);
      expect(res.send).toHaveBeenCalledWith({
        questions: ['Null error question?'],
      });

      nodeFetch.mockClear();
      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['Null error question?'],
      });
    });

    it("keeps today's response for a query request whose stream ends with an error packet", async () => {
      const errorStream = [
        JSON.stringify({ ind: 0, obj: { content: '1. Partial follow-up?' } }),
        JSON.stringify({
          ind: 1,
          obj: { type: 'error', error: 'Internal onyx error' },
        }),
      ].join('\n');
      mockStreamGeneration(errorStream);
      const res = makeRes();
      await middleware(
        makeQuestionReq({ assistantId: 42, query: 'What is air quality?' }),
        res,
        next,
      );

      expect(res.send).toHaveBeenCalledWith({
        questions: ['Partial follow-up?'],
      });
    });

    it('caches direct JSON array responses through the same store path', async () => {
      nodeFetch.mockImplementation((url) => {
        if (url.includes('/api/persona/')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 42 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ chat_session_id: 's-json' }),
          });
        }
        if (url.includes('/api/chat/send-chat-message')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            text: () =>
              Promise.resolve(JSON.stringify(['JSON Q1?', 'JSON Q2?'])),
          });
        }
        return Promise.resolve({ ok: false, status: 404 });
      });

      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };
      const res1 = makeRes();
      await middleware(req, res1, next);
      expect(res1.send).toHaveBeenCalledWith({
        questions: ['JSON Q1?', 'JSON Q2?'],
      });
      nodeFetch.mockClear();

      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['JSON Q1?', 'JSON Q2?'],
      });
    });

    it('evicts the oldest generated entry on the 201st set even if the oldest was recently hit', async () => {
      for (let i = 1; i <= 200; i += 1) {
        mockSuccessfulGeneration([`1. Question ${i}?`]);
        await middleware(
          {
            url: '/_rq/questions',
            method: 'POST',
            headers: {},
            body: { assistantId: i },
            query: {},
          },
          makeRes(),
          next,
        );
        vi.advanceTimersByTime(1000);
      }

      // Hit entry 1 right before the 201st insert; hit must not make it newer
      nodeFetch.mockClear();
      const hitOldestRes = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 1 },
          query: {},
        },
        hitOldestRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(hitOldestRes.send).toHaveBeenCalledWith({
        questions: ['Question 1?'],
      });

      // Insert 201st entry -> evicts entry 1
      mockSuccessfulGeneration(['1. Question 201?']);
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 201 },
          query: {},
        },
        makeRes(),
        next,
      );
      nodeFetch.mockClear();

      // Entry 2 and 201 are still cached
      const res2 = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 2 },
          query: {},
        },
        res2,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res2.send).toHaveBeenCalledWith({ questions: ['Question 2?'] });

      const res201 = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 201 },
          query: {},
        },
        res201,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res201.send).toHaveBeenCalledWith({
        questions: ['Question 201?'],
      });

      // Entry 1 was evicted, so it must refetch
      mockSuccessfulGeneration(['1. Question 1 regenerated?']);
      const res1 = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 1 },
          query: {},
        },
        res1,
        next,
      );
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res1.send).toHaveBeenCalledWith({
        questions: ['Question 1 regenerated?'],
      });
    });

    it('removes entries past the maximum age before evicting live ones when the cache is full', async () => {
      // Entries 1..5 generated at t = 0
      for (let i = 1; i <= 5; i += 1) {
        mockSuccessfulGeneration([`1. Old expired ${i}?`]);
        await middleware(
          {
            url: '/_rq/questions',
            method: 'POST',
            headers: {},
            body: { assistantId: i },
            query: {},
          },
          makeRes(),
          next,
        );
      }

      // Advance 24 hours, then fill entries 6..200
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      for (let i = 6; i <= 200; i += 1) {
        mockSuccessfulGeneration([`1. Live ${i}?`]);
        await middleware(
          {
            url: '/_rq/questions',
            method: 'POST',
            headers: {},
            body: { assistantId: i },
            query: {},
          },
          makeRes(),
          next,
        );
      }

      // Advance another 30 minutes: entries 1..5 are past maximum age (24h30m), 6..200 are fresh (age 30m)
      vi.advanceTimersByTime(30 * 60 * 1000);
      mockSuccessfulGeneration(['1. Entry 201?']);
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 201 },
          query: {},
        },
        makeRes(),
        next,
      );
      nodeFetch.mockClear();

      // Even if TTL is lengthened, entry 5 was already pruned when 201 did not fit
      process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '120';
      mockSuccessfulGeneration(['1. Entry 5 regenerated?']);
      const res5 = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 5 },
          query: {},
        },
        res5,
        next,
      );
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res5.send).toHaveBeenCalledWith({
        questions: ['Entry 5 regenerated?'],
      });
      nodeFetch.mockClear();

      // Entry 6 remained cached
      const res6 = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 6 },
          query: {},
        },
        res6,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res6.send).toHaveBeenCalledWith({ questions: ['Live 6?'] });
    });

    it('keeps old sets within the maximum age when making room at the 200 limit and evicts the oldest', async () => {
      for (let i = 1; i <= 5; i += 1) {
        mockSuccessfulGeneration([`1. Old ${i}?`]);
        await middleware(
          {
            url: '/_rq/questions',
            method: 'POST',
            headers: {},
            body: { assistantId: i },
            query: {},
          },
          makeRes(),
          next,
        );
      }

      vi.advanceTimersByTime(60 * 60 * 1000);
      for (let i = 6; i <= 200; i += 1) {
        mockSuccessfulGeneration([`1. Fresh ${i}?`]);
        await middleware(
          {
            url: '/_rq/questions',
            method: 'POST',
            headers: {},
            body: { assistantId: i },
            query: {},
          },
          makeRes(),
          next,
        );
      }

      mockSuccessfulGeneration(['1. Entry 201?']);
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 201 },
          query: {},
        },
        makeRes(),
        next,
      );
      nodeFetch.mockClear();

      // Entry 1 (oldest, still within maximum age) was evicted
      mockSuccessfulGeneration(['1. Old 1 regenerated?']);
      const res1 = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 1 },
          query: {},
        },
        res1,
        next,
      );
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res1.send).toHaveBeenCalledWith({
        questions: ['Old 1 regenerated?'],
      });
      nodeFetch.mockClear();

      // Entry 5 (old but within maximum age) is still served at once
      const old5 = createDeferredFetch();
      const res5 = makeRes();
      const promise5 = middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 5 },
          query: {},
        },
        res5,
        next,
      );
      await flushMicrotasks();
      expect(res5.send).toHaveBeenCalledWith({ questions: ['Old 5?'] });
      expect(old5.sends).toHaveLength(1);
      old5.resolveSend(0, ['1. Old 5 refreshed?']);
      await promise5;
      await flushMicrotasks();
      await flushMicrotasks();
    });

    it('returns an oversized set (> 10 KB UTF-8 JSON) to the visitor without storing it', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      // 'é' is 2 bytes in UTF-8; 5200 chars = 10400 bytes > 10240 bytes even though length < 10240
      const oversizedQuestion = `${'é'.repeat(5200)}?`;
      mockSuccessfulGeneration([oversizedQuestion]);

      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };
      const res1 = makeRes();
      await middleware(req, res1, next);
      expect(res1.status).toHaveBeenCalledWith(200);
      expect(res1.send).toHaveBeenCalledWith({
        questions: [oversizedQuestion],
      });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      expect(consoleSpy.mock.calls[0].map(String).join(' ')).toContain(
        'result too large',
      );
      nodeFetch.mockClear();

      // Next request must fetch again because the oversized set was not stored
      mockSuccessfulGeneration(['1. Small question?']);
      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['Small question?'],
      });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      consoleSpy.mockRestore();
    });

    it('isolates stored questions so mutating a response does not change the cached set', async () => {
      mockSuccessfulGeneration(['1. Immutable A?', '2. Immutable B?']);
      const req = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42 },
        query: {},
      };

      const res1 = makeRes();
      await middleware(req, res1, next);
      const firstPayload = res1.send.mock.calls[0][0];
      firstPayload.questions.push('Tampered on miss?');
      firstPayload.questions[0] = 'Changed on miss?';
      nodeFetch.mockClear();

      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      const secondPayload = res2.send.mock.calls[0][0];
      expect(secondPayload).toEqual({
        questions: ['Immutable A?', 'Immutable B?'],
      });

      secondPayload.questions.push('Tampered on hit?');
      secondPayload.questions[1] = 'Changed on hit?';

      const res3 = makeRes();
      await middleware(req, res3, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(res3.send).toHaveBeenCalledWith({
        questions: ['Immutable A?', 'Immutable B?'],
      });
    });

    it('treats a persona whose name cannot be converted to a string as absent and caches under the no-persona key', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      mockSuccessfulGeneration(['1. Is air clean?']);
      const badReq = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 1, persona: { name: { toString: 1 } } },
        query: {},
      };
      const badRes = makeRes();

      await expect(middleware(badReq, badRes, next)).resolves.toBeUndefined();

      expect(consoleSpy).not.toHaveBeenCalled();
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(badRes.status).toHaveBeenCalledWith(200);
      expect(badRes.set).toHaveBeenCalledWith(
        'Content-Type',
        'application/json',
      );
      expect(badRes.send).toHaveBeenCalledTimes(1);
      expect(badRes.send).toHaveBeenCalledWith({
        questions: ['Is air clean?'],
      });

      nodeFetch.mockClear();
      const noPersonaRes = makeRes();
      await middleware(
        {
          url: '/_rq/questions',
          method: 'POST',
          headers: {},
          body: { assistantId: 1 },
          query: {},
        },
        noPersonaRes,
        next,
      );
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(noPersonaRes.send).toHaveBeenCalledWith({
        questions: ['Is air clean?'],
      });
      consoleSpy.mockRestore();
    });

    it('resolves with an empty list and stores nothing when query topics is an array', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const badReq = {
        url: '/_rq/questions?assistantId=42&topics[]=a',
        method: 'GET',
        headers: {},
        body: {},
        query: { topics: ['a'] },
      };
      const badRes = makeRes();

      await expect(middleware(badReq, badRes, next)).resolves.toBeUndefined();

      expect(nodeFetch).not.toHaveBeenCalled();
      expect(badRes.status).toHaveBeenCalledWith(200);
      expect(badRes.set).toHaveBeenCalledWith(
        'Content-Type',
        'application/json',
      );
      expect(badRes.send).toHaveBeenCalledTimes(1);
      expect(badRes.send).toHaveBeenCalledWith({ questions: [] });

      // Nothing was stored, so a valid request still fetches and caches.
      mockSuccessfulGeneration(['1. Valid topic question?']);
      const validReq = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 42, topics: ['a'] },
        query: {},
      };
      const validRes = makeRes();
      await middleware(validReq, validRes, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(validRes.send).toHaveBeenCalledWith({
        questions: ['Valid topic question?'],
      });
      consoleSpy.mockRestore();
    });

    it('shares one running generation across 20 simultaneous equal requests', async () => {
      const { sends, resolveSend } = createDeferredFetch();
      const body = { assistantId: 42, topics: ['Climate'], count: 2 };

      const runs = Array.from({ length: 20 }, () => {
        const res = makeRes();
        const promise = middleware(makeQuestionReq(body), res, next);
        return { res, promise };
      });

      await flushMicrotasks();

      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(sends).toHaveLength(1);

      resolveSend(0, ['Shared A?', 'Shared B?']);
      await Promise.all(runs.map(({ promise }) => promise));

      const payloads = runs.map(({ res }) => res.send.mock.calls[0][0]);
      for (const { res } of runs) {
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.set).toHaveBeenCalledWith(
          'Content-Type',
          'application/json',
        );
      }
      for (const payload of payloads) {
        expect(payload).toEqual({ questions: ['Shared A?', 'Shared B?'] });
      }
      expect(new Set(payloads.map((payload) => payload.questions)).size).toBe(
        20,
      );
    });

    it('runs generations for different cache keys separately', async () => {
      const { sendsById, resolveSendFor } = createDeferredFetch();

      const res42 = makeRes();
      const res43 = makeRes();
      const promise42 = middleware(
        makeQuestionReq({ assistantId: 42 }),
        res42,
        next,
      );
      const promise43 = middleware(
        makeQuestionReq({ assistantId: 43 }),
        res43,
        next,
      );

      await flushMicrotasks();

      expect(nodeFetch).toHaveBeenCalledTimes(6);
      expect([...sendsById.keys()].sort()).toEqual([42, 43]);

      resolveSendFor(42, ['Answer 42?']);
      resolveSendFor(43, ['Answer 43?']);
      await Promise.all([promise42, promise43]);

      expect(res42.send).toHaveBeenCalledWith({ questions: ['Answer 42?'] });
      expect(res43.send).toHaveBeenCalledWith({ questions: ['Answer 43?'] });
    });

    it.each([
      {
        label: 'upstream failure',
        setup: () => {
          nodeFetch.mockResolvedValue({ ok: false, status: 404 });
        },
        expectedLog: 'unknown assistant (HTTP 404)',
      },
      {
        label: 'empty result',
        setup: () => mockSuccessfulGeneration([]),
        expectedLog: 'empty result',
      },
      {
        label: 'thrown error',
        setup: () => nodeFetch.mockRejectedValue(new Error('network down')),
        expectedLog: 'request failed',
      },
    ])(
      'gives all waiters an empty list and logs once when a shared generation ends in $label, then retries on the next request',
      async ({ setup, expectedLog }) => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        setup();
        const body = {
          assistantId: 42,
          topics: ['SecretTopic'],
          count: 2,
          persona: {
            name: 'SecretPersona',
            description: 'SecretDescription',
          },
        };

        const runs = Array.from({ length: 5 }, () => {
          const res = makeRes();
          const promise = middleware(makeQuestionReq(body), res, next);
          return { res, promise };
        });

        await Promise.all(runs.map(({ promise }) => promise));

        for (const { res } of runs) {
          expect(res.status).toHaveBeenCalledWith(200);
          expect(res.set).toHaveBeenCalledWith(
            'Content-Type',
            'application/json',
          );
          expect(res.send).toHaveBeenCalledWith({ questions: [] });
        }
        expect(consoleSpy).toHaveBeenCalledTimes(1);
        const loggedLine = consoleSpy.mock.calls[0].map(String).join(' ');
        expect(loggedLine).toContain(expectedLog);
        expect(loggedLine).not.toContain('\n');
        expect(loggedLine).not.toContain('SecretPersona');
        expect(loggedLine).not.toContain('SecretDescription');
        expect(loggedLine).not.toContain('SecretTopic');
        nodeFetch.mockClear();

        mockSuccessfulGeneration(['1. Recovered question?']);
        const recoveredRes = makeRes();
        await middleware(makeQuestionReq(body), recoveredRes, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(recoveredRes.send).toHaveBeenCalledWith({
          questions: ['Recovered question?'],
        });
        consoleSpy.mockRestore();
      },
    );

    it.each([
      {
        label: 'unknown assistant',
        setup: () => nodeFetch.mockResolvedValue({ ok: false, status: 404 }),
        expectedLog: 'unknown assistant (HTTP 404)',
      },
      {
        label: 'failed session',
        setup: () =>
          nodeFetch.mockImplementation((url) => {
            if (url.includes('/api/persona/')) {
              return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({ id: 42 }),
              });
            }
            if (url.includes('/api/chat/create-chat-session')) {
              return Promise.resolve({ ok: false, status: 500 });
            }
            return Promise.resolve({ ok: false, status: 404 });
          }),
        expectedLog: 'session creation failed (HTTP 500)',
      },
      {
        label: 'failed send',
        setup: () =>
          nodeFetch.mockImplementation((url) => {
            if (url.includes('/api/persona/')) {
              return Promise.resolve({
                ok: true,
                status: 200,
                json: () => Promise.resolve({ id: 42 }),
              });
            }
            if (url.includes('/api/chat/create-chat-session')) {
              return Promise.resolve({
                ok: true,
                status: 200,
                json: () =>
                  Promise.resolve({ chat_session_id: 'session-send' }),
              });
            }
            if (url.includes('/api/chat/send-chat-message')) {
              return Promise.resolve({ ok: false, status: 503 });
            }
            return Promise.resolve({ ok: false, status: 404 });
          }),
        expectedLog: 'send failed (HTTP 503)',
      },
    ])(
      'logs one failure line naming the reason and HTTP status when the generation fails at the $label step',
      async ({ setup, expectedLog }) => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        setup();

        const res = makeRes();
        await middleware(makeQuestionReq(), res, next);

        expect(res.send).toHaveBeenCalledWith({ questions: [] });
        expect(consoleSpy).toHaveBeenCalledTimes(1);
        const loggedLine = consoleSpy.mock.calls[0].map(String).join(' ');
        expect(loggedLine).toContain(expectedLog);
        expect(loggedLine).not.toContain('\n');
        consoleSpy.mockRestore();
      },
    );

    it('logs the cause code but not the message when the generation fails with a TypeError cause', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const error = new TypeError('Secret TypeError message');
      error.cause = { code: 'ECONNREFUSED' };
      nodeFetch.mockRejectedValue(error);

      const res = makeRes();
      await middleware(makeQuestionReq(), res, next);

      expect(res.send).toHaveBeenCalledWith({ questions: [] });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      const loggedLine = consoleSpy.mock.calls[0].map(String).join(' ');
      expect(loggedLine).toContain('request failed (ECONNREFUSED)');
      expect(loggedLine).not.toContain('Secret TypeError message');
      expect(loggedLine).not.toContain('\n');
      consoleSpy.mockRestore();
    });

    it('logs the error name but not the message when invalid JSON makes the generation fail', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      nodeFetch.mockImplementation((url) => {
        if (url.includes('/api/persona/')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ id: 42 }),
          });
        }
        if (url.includes('/api/chat/create-chat-session')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.reject(new SyntaxError('Secret invalid JSON payload')),
          });
        }
        return Promise.resolve({ ok: false, status: 404 });
      });

      const res = makeRes();
      await middleware(makeQuestionReq(), res, next);

      expect(res.send).toHaveBeenCalledWith({ questions: [] });
      expect(consoleSpy).toHaveBeenCalledTimes(1);
      const loggedLine = consoleSpy.mock.calls[0].map(String).join(' ');
      expect(loggedLine).toContain('request failed (SyntaxError)');
      expect(loggedLine).not.toContain('Secret invalid JSON payload');
      expect(loggedLine).not.toContain('\n');
      consoleSpy.mockRestore();
    });

    it('serves a request arriving after shared generation completed from the stored set', async () => {
      const { resolveSend } = createDeferredFetch();
      const req = makeQuestionReq({ assistantId: 42 });
      const firstRes = makeRes();
      const firstPromise = middleware(req, firstRes, next);

      await flushMicrotasks();
      resolveSend(0, ['Stored after completion?']);
      await firstPromise;

      expect(firstRes.send).toHaveBeenCalledWith({
        questions: ['Stored after completion?'],
      });
      nodeFetch.mockClear();

      const secondRes = makeRes();
      await middleware(req, secondRes, next);

      expect(nodeFetch).not.toHaveBeenCalled();
      expect(secondRes.send).toHaveBeenCalledWith({
        questions: ['Stored after completion?'],
      });
    });

    it('times out a shared generation at 60 s, aborts the running call, and ignores the late result', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const { sends, resolveSend } = createDeferredFetch();
      const runs = Array.from({ length: 3 }, () => {
        const res = makeRes();
        const promise = middleware(makeQuestionReq(), res, next);
        return { res, promise };
      });

      await flushMicrotasks();

      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(sends).toHaveLength(1);
      const fetchOpts = nodeFetch.mock.calls.map(([, opts]) => opts);
      expect(
        fetchOpts.every((opts) => opts?.signal instanceof AbortSignal),
      ).toBe(true);
      expect(fetchOpts.every((opts) => opts.signal.aborted === false)).toBe(
        true,
      );

      vi.advanceTimersByTime(60 * 1000 - 1);
      await flushMicrotasks();
      for (const { res } of runs) {
        expect(res.send).not.toHaveBeenCalled();
      }
      expect(fetchOpts.every((opts) => opts.signal.aborted === false)).toBe(
        true,
      );

      vi.advanceTimersByTime(1);
      await Promise.all(runs.map(({ promise }) => promise));

      expect(consoleSpy).toHaveBeenCalledTimes(1);

      for (const { res } of runs) {
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.set).toHaveBeenCalledWith(
          'Content-Type',
          'application/json',
        );
        expect(res.send).toHaveBeenCalledTimes(1);
        expect(res.send).toHaveBeenCalledWith({ questions: [] });
      }
      expect(fetchOpts.every((opts) => opts.signal.aborted === true)).toBe(
        true,
      );

      resolveSend(0, ['Late question?']);
      await flushMicrotasks();
      for (const { res } of runs) {
        expect(res.send).toHaveBeenCalledTimes(1);
      }

      nodeFetch.mockClear();
      mockSuccessfulGeneration(['1. Fresh after timeout?']);
      const freshRes = makeRes();
      await middleware(makeQuestionReq(), freshRes, next);

      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(freshRes.send).toHaveBeenCalledWith({
        questions: ['Fresh after timeout?'],
      });
      consoleSpy.mockRestore();
    });

    it('starts a new generation for a request after a timeout while the old attempt is still pending', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const first = createDeferredFetch();
      const firstRes = makeRes();
      const firstPromise = middleware(makeQuestionReq(), firstRes, next);

      await flushMicrotasks();
      vi.advanceTimersByTime(60 * 1000);
      await firstPromise;

      expect(firstRes.send).toHaveBeenCalledWith({ questions: [] });
      expect(consoleSpy).toHaveBeenCalledTimes(1);

      nodeFetch.mockClear();
      const second = createDeferredFetch();
      const secondRes = makeRes();
      const secondPromise = middleware(makeQuestionReq(), secondRes, next);

      await flushMicrotasks();
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(second.sends).toHaveLength(1);

      second.resolveSend(0, ['Fresh after timeout?']);
      await secondPromise;
      expect(secondRes.send).toHaveBeenCalledWith({
        questions: ['Fresh after timeout?'],
      });

      first.resolveSend(0, ['Late after timeout?']);
      await flushMicrotasks();
      expect(firstRes.send).toHaveBeenCalledTimes(1);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      consoleSpy.mockRestore();
    });

    it('clears the timeout once a shared generation completes', async () => {
      const { sends, resolveSend } = createDeferredFetch();
      const res = makeRes();
      const promise = middleware(makeQuestionReq(), res, next);

      await flushMicrotasks();
      const signal = sends[0].opts.signal;
      expect(signal instanceof AbortSignal).toBe(true);

      resolveSend(0, ['Finished in time?']);
      await promise;
      expect(res.send).toHaveBeenCalledWith({
        questions: ['Finished in time?'],
      });

      vi.advanceTimersByTime(60 * 1000);
      expect(signal.aborted).toBe(false);
    });

    it.each([
      {
        label: 'body query',
        makeReq: () =>
          makeQuestionReq({ assistantId: 42, query: 'What is air quality?' }),
      },
      {
        label: 'body answer',
        makeReq: () =>
          makeQuestionReq({
            assistantId: 42,
            answer: 'Air quality is improving.',
          }),
      },
      {
        label: 'query string query',
        makeReq: () => ({
          url: '/_rq/questions?assistantId=42&query=air+quality',
          method: 'GET',
          headers: {},
          body: {},
          query: {},
        }),
      },
    ])(
      'does not share generations between simultaneous requests with $label',
      async ({ makeReq }) => {
        const { sends, resolveSend } = createDeferredFetch();
        const runs = Array.from({ length: 3 }, () => {
          const res = makeRes();
          const promise = middleware(makeReq(), res, next);
          return { res, promise };
        });

        await flushMicrotasks();

        expect(nodeFetch).toHaveBeenCalledTimes(9);
        expect(sends).toHaveLength(3);

        for (let index = 0; index < 3; index += 1) {
          resolveSend(index, [`Generation ${index}?`]);
        }
        await Promise.all(runs.map(({ promise }) => promise));

        expect(
          runs.map(({ res }) => res.send.mock.calls[0][0].questions),
        ).toEqual([['Generation 0?'], ['Generation 1?'], ['Generation 2?']]);
      },
    );

    it('does not share generations when ONYX_SEED_QUESTIONS_CACHE_MINUTES is 0', async () => {
      process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '0';
      const { sends, resolveSend } = createDeferredFetch();
      const runs = Array.from({ length: 3 }, () => {
        const res = makeRes();
        const promise = middleware(makeQuestionReq(), res, next);
        return { res, promise };
      });

      await flushMicrotasks();

      expect(nodeFetch).toHaveBeenCalledTimes(9);
      expect(sends).toHaveLength(3);

      for (let index = 0; index < 3; index += 1) {
        resolveSend(index, [`Uncached ${index}?`]);
      }
      await Promise.all(runs.map(({ promise }) => promise));

      expect(
        runs.map(({ res }) => res.send.mock.calls[0][0].questions),
      ).toEqual([['Uncached 0?'], ['Uncached 1?'], ['Uncached 2?']]);
    });

    it('does not let a follow-up request join a running seed generation', async () => {
      const { sends, resolveSend } = createDeferredFetch();
      const seedRes = makeRes();
      const seedPromise = middleware(makeQuestionReq(), seedRes, next);
      const followUpRes = makeRes();
      const followUpPromise = middleware(
        makeQuestionReq({ assistantId: 42, query: 'What is air quality?' }),
        followUpRes,
        next,
      );

      await flushMicrotasks();

      expect(nodeFetch).toHaveBeenCalledTimes(6);
      expect(sends).toHaveLength(2);

      resolveSend(0, ['Seed answer?']);
      resolveSend(1, ['Follow-up answer?']);
      await Promise.all([seedPromise, followUpPromise]);

      expect(seedRes.send).toHaveBeenCalledWith({
        questions: ['Seed answer?'],
      });
      expect(followUpRes.send).toHaveBeenCalledWith({
        questions: ['Follow-up answer?'],
      });
    });

    describe('background refresh of old sets', () => {
      it('returns the old set at once while a background refresh is pending, then serves the refreshed set for a new lifetime', async () => {
        const body = { assistantId: 42, topics: ['Climate'], count: 2 };
        mockSuccessfulGeneration(['1. Old question?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);

        const { sends, resolveSend } = createDeferredFetch();
        const resOld = makeRes();
        const oldRequest = middleware(makeQuestionReq(body), resOld, next);

        await flushMicrotasks();

        expect(resOld.status).toHaveBeenCalledWith(200);
        expect(resOld.set).toHaveBeenCalledWith(
          'Content-Type',
          'application/json',
        );
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old question?'],
        });
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(sends).toHaveLength(1);

        resolveSend(0, ['1. Refreshed question?']);
        await oldRequest;
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const resRefreshed = makeRes();
        await middleware(makeQuestionReq(body), resRefreshed, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resRefreshed.send).toHaveBeenCalledWith({
          questions: ['Refreshed question?'],
        });

        vi.advanceTimersByTime(60 * 60 * 1000 - 1);
        nodeFetch.mockClear();
        const resBeforeLifetime = makeRes();
        await middleware(makeQuestionReq(body), resBeforeLifetime, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resBeforeLifetime.send).toHaveBeenCalledWith({
          questions: ['Refreshed question?'],
        });
      });

      it('serves the old set just before 24 hours and makes the visitor wait at 24 hours', async () => {
        mockSuccessfulGeneration(['1. Old 42?']);
        await middleware(makeQuestionReq({ assistantId: 42 }), makeRes(), next);
        mockSuccessfulGeneration(['1. Old 43?']);
        await middleware(makeQuestionReq({ assistantId: 43 }), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(24 * 60 * 60 * 1000 - 1);

        const before = createDeferredFetch();
        const resBefore = makeRes();
        const beforePromise = middleware(
          makeQuestionReq({ assistantId: 42 }),
          resBefore,
          next,
        );
        await flushMicrotasks();

        expect(resBefore.send).toHaveBeenCalledWith({
          questions: ['Old 42?'],
        });
        expect(before.sends).toHaveLength(1);

        before.resolveSend(0, ['1. Refreshed 42?']);
        await beforePromise;
        await flushMicrotasks();
        await flushMicrotasks();

        vi.advanceTimersByTime(1);
        nodeFetch.mockClear();
        const atLimit = createDeferredFetch();
        const resAtLimit = makeRes();
        const atLimitPromise = middleware(
          makeQuestionReq({ assistantId: 43 }),
          resAtLimit,
          next,
        );
        await flushMicrotasks();

        expect(resAtLimit.send).not.toHaveBeenCalled();
        expect(atLimit.sends).toHaveLength(1);

        atLimit.resolveSend(0, ['1. Fresh 43?']);
        await atLimitPromise;
        expect(resAtLimit.send).toHaveBeenCalledWith({
          questions: ['Fresh 43?'],
        });
      });

      it('uses the lifetime as maximum age when the lifetime is longer than 24 hours', async () => {
        process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '1500';
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Long lived?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(24 * 60 * 60 * 1000);
        const resAt24h = makeRes();
        await middleware(makeQuestionReq(body), resAt24h, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resAt24h.send).toHaveBeenCalledWith({
          questions: ['Long lived?'],
        });

        vi.advanceTimersByTime(60 * 60 * 1000 - 1);
        nodeFetch.mockClear();
        const resBefore25h = makeRes();
        await middleware(makeQuestionReq(body), resBefore25h, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resBefore25h.send).toHaveBeenCalledWith({
          questions: ['Long lived?'],
        });

        vi.advanceTimersByTime(1);
        const atLimit = createDeferredFetch();
        const resAt25h = makeRes();
        const at25hPromise = middleware(makeQuestionReq(body), resAt25h, next);
        await flushMicrotasks();
        expect(resAt25h.send).not.toHaveBeenCalled();
        expect(atLimit.sends).toHaveLength(1);

        atLimit.resolveSend(0, ['1. After 25h?']);
        await at25hPromise;
        expect(resAt25h.send).toHaveBeenCalledWith({
          questions: ['After 25h?'],
        });
      });

      it('joins a running refresh when the old set passes the maximum age during it', async () => {
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old near limit?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(24 * 60 * 60 * 1000 - 30 * 1000);
        const refresh = createDeferredFetch();
        const resOld = makeRes();
        const oldPromise = middleware(makeQuestionReq(body), resOld, next);
        await flushMicrotasks();

        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old near limit?'],
        });
        expect(refresh.sends).toHaveLength(1);

        vi.advanceTimersByTime(30 * 1000);
        const resJoined = makeRes();
        const joinedPromise = middleware(
          makeQuestionReq(body),
          resJoined,
          next,
        );
        await flushMicrotasks();

        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(refresh.sends).toHaveLength(1);
        expect(resJoined.send).not.toHaveBeenCalled();

        refresh.resolveSend(0, ['1. Refreshed during limit?']);
        await Promise.all([oldPromise, joinedPromise]);
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old near limit?'],
        });
        expect(resJoined.send).toHaveBeenCalledWith({
          questions: ['Refreshed during limit?'],
        });
      });

      it('starts exactly one background refresh when many visitors get the old set at once', async () => {
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old shared?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        const refresh = createDeferredFetch();
        const runs = Array.from({ length: 20 }, () => {
          const res = makeRes();
          const promise = middleware(makeQuestionReq(body), res, next);
          return { res, promise };
        });

        await Promise.all(runs.map(({ promise }) => promise));
        await flushMicrotasks();

        for (const { res } of runs) {
          expect(res.send).toHaveBeenCalledWith({
            questions: ['Old shared?'],
          });
        }
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(refresh.sends).toHaveLength(1);

        refresh.resolveSend(0, ['1. New shared?']);
        await flushMicrotasks();
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const resNew = makeRes();
        await middleware(makeQuestionReq(body), resNew, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resNew.send).toHaveBeenCalledWith({
          questions: ['New shared?'],
        });
      });

      it('does not start a refresh without a visitor request', async () => {
        mockSuccessfulGeneration(['1. Idle old?']);
        await middleware(makeQuestionReq(), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000 + 5 * 60 * 1000);
        await flushMicrotasks();

        expect(nodeFetch).not.toHaveBeenCalled();
      });

      it.each([
        {
          label: 'upstream failure',
          start: () => nodeFetch.mockResolvedValue({ ok: false, status: 404 }),
          expectedLog: 'unknown assistant (HTTP 404)',
        },
        {
          label: 'empty result',
          start: () => mockSuccessfulGeneration([]),
          expectedLog: 'empty result',
        },
        {
          label: 'thrown error',
          start: () => nodeFetch.mockRejectedValue(new Error('network down')),
          expectedLog: 'request failed',
        },
        {
          label: 'oversized result',
          start: () => mockSuccessfulGeneration([`${'é'.repeat(5200)}?`]),
          expectedLog: 'result too large',
        },
      ])(
        'keeps the old set, logs one failure line when a refresh ends in $label and blocks a new refresh for 5 minutes and not less',
        async ({ start, expectedLog }) => {
          const consoleSpy = vi
            .spyOn(console, 'error')
            .mockImplementation(() => {});
          const body = { assistantId: 42 };
          mockSuccessfulGeneration(['1. Old question?']);
          await middleware(makeQuestionReq(body), makeRes(), next);
          nodeFetch.mockClear();

          vi.advanceTimersByTime(60 * 60 * 1000);
          start();
          const resOld = makeRes();
          await middleware(makeQuestionReq(body), resOld, next);
          expect(resOld.send).toHaveBeenCalledWith({
            questions: ['Old question?'],
          });
          await flushMicrotasks();
          await flushMicrotasks();
          await flushMicrotasks();

          expect(consoleSpy).toHaveBeenCalledTimes(1);
          expect(consoleSpy.mock.calls[0].map(String).join(' ')).toContain(
            expectedLog,
          );

          nodeFetch.mockClear();
          const resInCooldown = makeRes();
          await middleware(makeQuestionReq(body), resInCooldown, next);
          expect(resInCooldown.send).toHaveBeenCalledWith({
            questions: ['Old question?'],
          });
          await flushMicrotasks();
          expect(nodeFetch).not.toHaveBeenCalled();

          vi.advanceTimersByTime(5 * 60 * 1000 - 1);
          const resJustBefore = makeRes();
          await middleware(makeQuestionReq(body), resJustBefore, next);
          expect(resJustBefore.send).toHaveBeenCalledWith({
            questions: ['Old question?'],
          });
          await flushMicrotasks();
          expect(nodeFetch).not.toHaveBeenCalled();

          mockSuccessfulGeneration(['1. Retried question?']);
          vi.advanceTimersByTime(1);
          nodeFetch.mockClear();
          const resRetry = makeRes();
          await middleware(makeQuestionReq(body), resRetry, next);
          expect(resRetry.send).toHaveBeenCalledWith({
            questions: ['Old question?'],
          });
          await flushMicrotasks();
          await flushMicrotasks();
          await flushMicrotasks();
          expect(nodeFetch).toHaveBeenCalledTimes(3);

          nodeFetch.mockClear();
          const resRefreshed = makeRes();
          await middleware(makeQuestionReq(body), resRefreshed, next);
          expect(nodeFetch).not.toHaveBeenCalled();
          expect(resRefreshed.send).toHaveBeenCalledWith({
            questions: ['Retried question?'],
          });
          consoleSpy.mockRestore();
        },
      );

      it('keeps the old set and starts the cooldown when a refresh stream ends with an error packet after partial content', async () => {
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old question?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        const errorStream = [
          JSON.stringify({
            ind: 0,
            obj: { content: '1. Partial refresh?\n2. Half' },
          }),
          JSON.stringify({
            ind: 1,
            obj: { type: 'error', error: 'Internal onyx error' },
          }),
        ].join('\n');
        mockStreamGeneration(errorStream);
        const resOld = makeRes();
        await middleware(makeQuestionReq(body), resOld, next);
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old question?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const resInCooldown = makeRes();
        await middleware(makeQuestionReq(body), resInCooldown, next);
        expect(resInCooldown.send).toHaveBeenCalledWith({
          questions: ['Old question?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        vi.advanceTimersByTime(5 * 60 * 1000 - 1);
        const resJustBefore = makeRes();
        await middleware(makeQuestionReq(body), resJustBefore, next);
        expect(resJustBefore.send).toHaveBeenCalledWith({
          questions: ['Old question?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        mockSuccessfulGeneration(['1. Retried question?']);
        vi.advanceTimersByTime(1);
        nodeFetch.mockClear();
        const resRetry = makeRes();
        await middleware(makeQuestionReq(body), resRetry, next);
        expect(resRetry.send).toHaveBeenCalledWith({
          questions: ['Old question?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);

        nodeFetch.mockClear();
        const resRefreshed = makeRes();
        await middleware(makeQuestionReq(body), resRefreshed, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resRefreshed.send).toHaveBeenCalledWith({
          questions: ['Retried question?'],
        });
      });

      it('keeps the old set and starts the cooldown when a refresh stream ends with a raw error line after partial content', async () => {
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old before raw error?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        const errorStream = [
          JSON.stringify({
            ind: 0,
            obj: { content: '1. Partial raw refresh?\n2. Half' },
          }),
          JSON.stringify({ error: 'boom' }),
        ].join('\n');
        mockStreamGeneration(errorStream);
        const resOld = makeRes();
        await middleware(makeQuestionReq(body), resOld, next);
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old before raw error?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const resInCooldown = makeRes();
        await middleware(makeQuestionReq(body), resInCooldown, next);
        expect(resInCooldown.send).toHaveBeenCalledWith({
          questions: ['Old before raw error?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        vi.advanceTimersByTime(5 * 60 * 1000 - 1);
        const resJustBefore = makeRes();
        await middleware(makeQuestionReq(body), resJustBefore, next);
        expect(resJustBefore.send).toHaveBeenCalledWith({
          questions: ['Old before raw error?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        mockSuccessfulGeneration(['1. Retried after raw error?']);
        vi.advanceTimersByTime(1);
        nodeFetch.mockClear();
        const resRetry = makeRes();
        await middleware(makeQuestionReq(body), resRetry, next);
        expect(resRetry.send).toHaveBeenCalledWith({
          questions: ['Old before raw error?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);

        nodeFetch.mockClear();
        const resRefreshed = makeRes();
        await middleware(makeQuestionReq(body), resRefreshed, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resRefreshed.send).toHaveBeenCalledWith({
          questions: ['Retried after raw error?'],
        });
      });

      it('logs once, answers each waiter once and sets the cooldown when an aborted refresh rejects with AbortError', async () => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old before abort?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        const sends = [];
        nodeFetch.mockImplementation((url, opts) => {
          if (url.includes('/api/persona/')) {
            return Promise.resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve({ id: 42 }),
            });
          }
          if (url.includes('/api/chat/create-chat-session')) {
            return Promise.resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve({ chat_session_id: 'session-abort' }),
            });
          }
          if (url.includes('/api/chat/send-chat-message')) {
            const promise = new Promise((resolve, reject) => {
              opts.signal.addEventListener('abort', () => {
                const error = new Error('The operation was aborted');
                error.name = 'AbortError';
                reject(error);
              });
            });
            sends.push({ opts, promise });
            return promise;
          }
          return Promise.resolve({ ok: false, status: 404 });
        });

        const runs = Array.from({ length: 3 }, () => {
          const res = makeRes();
          const promise = middleware(makeQuestionReq(body), res, next);
          return { res, promise };
        });
        await Promise.all(runs.map(({ promise }) => promise));
        await flushMicrotasks();
        expect(sends).toHaveLength(1);

        vi.advanceTimersByTime(60 * 1000);
        await flushMicrotasks();
        await flushMicrotasks();

        expect(consoleSpy).toHaveBeenCalledTimes(1);
        expect(sends[0].opts.signal.aborted).toBe(true);
        for (const { res } of runs) {
          expect(res.status).toHaveBeenCalledWith(200);
          expect(res.send).toHaveBeenCalledTimes(1);
          expect(res.send).toHaveBeenCalledWith({
            questions: ['Old before abort?'],
          });
        }

        nodeFetch.mockClear();
        const resInCooldown = makeRes();
        await middleware(makeQuestionReq(body), resInCooldown, next);
        expect(resInCooldown.send).toHaveBeenCalledWith({
          questions: ['Old before abort?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        vi.advanceTimersByTime(5 * 60 * 1000 - 1);
        const resJustBefore = makeRes();
        await middleware(makeQuestionReq(body), resJustBefore, next);
        expect(resJustBefore.send).toHaveBeenCalledWith({
          questions: ['Old before abort?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        mockSuccessfulGeneration(['1. Retried after abort?']);
        vi.advanceTimersByTime(1);
        nodeFetch.mockClear();
        const resRetry = makeRes();
        await middleware(makeQuestionReq(body), resRetry, next);
        expect(resRetry.send).toHaveBeenCalledWith({
          questions: ['Old before abort?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(consoleSpy).toHaveBeenCalledTimes(1);
        consoleSpy.mockRestore();
      });

      it('logs one error line without request content when a refresh times out and blocks a new refresh for 5 minutes', async () => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        const body = {
          assistantId: 42,
          persona: {
            name: 'SecretPersona',
            description: 'SecretDescription',
          },
          topics: ['SecretTopic'],
        };
        mockSuccessfulGeneration(['1. Old timed?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        const pending = createDeferredFetch();
        const resOld = makeRes();
        await middleware(makeQuestionReq(body), resOld, next);
        await flushMicrotasks();
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old timed?'],
        });
        expect(pending.sends).toHaveLength(1);

        vi.advanceTimersByTime(60 * 1000);
        await flushMicrotasks();

        expect(consoleSpy).toHaveBeenCalledTimes(1);
        const loggedLine = consoleSpy.mock.calls[0].map(String).join(' ');
        expect(loggedLine).not.toContain('\n');
        expect(loggedLine).not.toContain('SecretPersona');
        expect(loggedLine).not.toContain('SecretDescription');
        expect(loggedLine).not.toContain('SecretTopic');

        nodeFetch.mockClear();
        const resInCooldown = makeRes();
        await middleware(makeQuestionReq(body), resInCooldown, next);
        expect(resInCooldown.send).toHaveBeenCalledWith({
          questions: ['Old timed?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        vi.advanceTimersByTime(5 * 60 * 1000 - 1);
        const resJustBefore = makeRes();
        await middleware(makeQuestionReq(body), resJustBefore, next);
        expect(resJustBefore.send).toHaveBeenCalledWith({
          questions: ['Old timed?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();

        mockSuccessfulGeneration(['1. Retried after timeout?']);
        vi.advanceTimersByTime(1);
        nodeFetch.mockClear();
        const resRetry = makeRes();
        await middleware(makeQuestionReq(body), resRetry, next);
        expect(resRetry.send).toHaveBeenCalledWith({
          questions: ['Old timed?'],
        });
        await flushMicrotasks();
        await flushMicrotasks();
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);

        pending.resolveSend(0, ['1. Late after timeout?']);
        await flushMicrotasks();
        await flushMicrotasks();
        expect(consoleSpy).toHaveBeenCalledTimes(1);

        nodeFetch.mockClear();
        const resRefreshed = makeRes();
        await middleware(makeQuestionReq(body), resRefreshed, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(resRefreshed.send).toHaveBeenCalledWith({
          questions: ['Retried after timeout?'],
        });
        consoleSpy.mockRestore();
      });

      it('keeps the refresh cooldown per set', async () => {
        mockSuccessfulGeneration(['1. Old 42?']);
        await middleware(makeQuestionReq({ assistantId: 42 }), makeRes(), next);
        mockSuccessfulGeneration(['1. Old 43?']);
        await middleware(makeQuestionReq({ assistantId: 43 }), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        nodeFetch.mockResolvedValue({ ok: false, status: 500 });
        const res42 = makeRes();
        await middleware(makeQuestionReq({ assistantId: 42 }), res42, next);
        expect(res42.send).toHaveBeenCalledWith({ questions: ['Old 42?'] });
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        mockSuccessfulGeneration(['1. Fresh 43?']);
        const res43 = makeRes();
        await middleware(makeQuestionReq({ assistantId: 43 }), res43, next);
        expect(res43.send).toHaveBeenCalledWith({ questions: ['Old 43?'] });
        await flushMicrotasks();
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);

        nodeFetch.mockClear();
        const res42Again = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42 }),
          res42Again,
          next,
        );
        expect(res42Again.send).toHaveBeenCalledWith({
          questions: ['Old 42?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).not.toHaveBeenCalled();
      });

      it('does not apply the refresh cooldown when the old set has passed the maximum age', async () => {
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old at edge?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(24 * 60 * 60 * 1000 - 30 * 1000);
        const refresh = createDeferredFetch();
        const resOld = makeRes();
        const oldPromise = middleware(makeQuestionReq(body), resOld, next);
        await flushMicrotasks();
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old at edge?'],
        });
        expect(refresh.sends).toHaveLength(1);

        vi.advanceTimersByTime(30 * 1000);
        const resJoined = makeRes();
        const joinedPromise = middleware(
          makeQuestionReq(body),
          resJoined,
          next,
        );
        await flushMicrotasks();
        expect(refresh.sends).toHaveLength(1);

        refresh.resolveSend(0, []);
        await Promise.all([oldPromise, joinedPromise]);
        expect(resJoined.send).toHaveBeenCalledWith({ questions: [] });

        nodeFetch.mockClear();
        mockSuccessfulGeneration(['1. Immediate retry?']);
        const resRetry = makeRes();
        await middleware(makeQuestionReq(body), resRetry, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(resRetry.send).toHaveBeenCalledWith({
          questions: ['Immediate retry?'],
        });
      });

      it('does not refresh the old set for requests with a query, an answer, or the cache off', async () => {
        const body = { assistantId: 42 };
        mockSuccessfulGeneration(['1. Old protected?']);
        await middleware(makeQuestionReq(body), makeRes(), next);
        nodeFetch.mockClear();

        vi.advanceTimersByTime(60 * 60 * 1000);
        mockSuccessfulGeneration(['1. Query follow-up?']);
        const resQuery = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, query: 'What is air quality?' }),
          resQuery,
          next,
        );
        expect(resQuery.send).toHaveBeenCalledWith({
          questions: ['Query follow-up?'],
        });
        expect(nodeFetch).toHaveBeenCalledTimes(3);

        nodeFetch.mockClear();
        process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '0';
        mockSuccessfulGeneration(['1. Uncached follow-up?']);
        const resOff = makeRes();
        await middleware(makeQuestionReq(body), resOff, next);
        expect(resOff.send).toHaveBeenCalledWith({
          questions: ['Uncached follow-up?'],
        });
        expect(nodeFetch).toHaveBeenCalledTimes(3);

        nodeFetch.mockClear();
        delete process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES;
        const resOld = makeRes();
        await middleware(makeQuestionReq(body), resOld, next);
        expect(resOld.send).toHaveBeenCalledWith({
          questions: ['Old protected?'],
        });
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
      });
    });

    describe('wait:false', () => {
      it('answers pending at once on a cache miss, starts one shared generation and stores its result', async () => {
        const { sends, resolveSend } = createDeferredFetch();
        const res = makeRes();

        await expect(
          middleware(
            makeQuestionReq({ assistantId: 42, wait: false }),
            res,
            next,
          ),
        ).resolves.toBeUndefined();

        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.set).toHaveBeenCalledWith(
          'Content-Type',
          'application/json',
        );
        expect(res.send).toHaveBeenCalledWith({
          questions: [],
          pending: true,
        });

        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(sends).toHaveLength(1);

        resolveSend(0, ['1. Generated after pending?']);
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const followUpRes = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42 }),
          followUpRes,
          next,
        );
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(followUpRes.send).toHaveBeenCalledWith({
          questions: ['Generated after pending?'],
        });
      });

      it('joins a running generation instead of starting another and still answers pending at once', async () => {
        const { sends, resolveSend } = createDeferredFetch();
        const waitingRes = makeRes();
        const waitingPromise = middleware(
          makeQuestionReq({ assistantId: 42 }),
          waitingRes,
          next,
        );
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(sends).toHaveLength(1);
        expect(waitingRes.send).not.toHaveBeenCalled();

        const pendingRes = makeRes();
        await expect(
          middleware(
            makeQuestionReq({ assistantId: 42, wait: false }),
            pendingRes,
            next,
          ),
        ).resolves.toBeUndefined();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(sends).toHaveLength(1);
        expect(pendingRes.send).toHaveBeenCalledWith({
          questions: [],
          pending: true,
        });
        expect(waitingRes.send).not.toHaveBeenCalled();

        resolveSend(0, ['1. Shared running question?']);
        await waitingPromise;
        expect(waitingRes.send).toHaveBeenCalledWith({
          questions: ['Shared running question?'],
        });
      });

      it('starts exactly one generation for many simultaneous wait:false requests', async () => {
        const { sends, resolveSend } = createDeferredFetch();
        const runs = Array.from({ length: 5 }, () => {
          const res = makeRes();
          return {
            res,
            promise: middleware(
              makeQuestionReq({ assistantId: 42, wait: false }),
              res,
              next,
            ),
          };
        });

        await Promise.all(runs.map(({ promise }) => promise));
        await flushMicrotasks();

        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(sends).toHaveLength(1);
        for (const { res } of runs) {
          expect(res.send).toHaveBeenCalledWith({
            questions: [],
            pending: true,
          });
        }

        resolveSend(0, ['1. One shared generation?']);
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const storedRes = makeRes();
        await middleware(makeQuestionReq({ assistantId: 42 }), storedRes, next);
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(storedRes.send).toHaveBeenCalledWith({
          questions: ['One shared generation?'],
        });
      });

      it('returns a fresh stored set exactly as without wait:false', async () => {
        mockSuccessfulGeneration(['1. Fresh stored?']);
        await middleware(makeQuestionReq({ assistantId: 42 }), makeRes(), next);
        nodeFetch.mockClear();

        const res = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, wait: false }),
          res,
          next,
        );
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(res.send).toHaveBeenCalledWith({
          questions: ['Fresh stored?'],
        });
      });

      it('returns an old stored set at once and refreshes it in the background exactly as without wait:false', async () => {
        mockSuccessfulGeneration(['1. Old stored?']);
        await middleware(makeQuestionReq({ assistantId: 42 }), makeRes(), next);
        nodeFetch.mockClear();
        vi.advanceTimersByTime(60 * 60 * 1000);

        const refresh = createDeferredFetch();
        const res = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, wait: false }),
          res,
          next,
        );
        expect(res.send).toHaveBeenCalledWith({ questions: ['Old stored?'] });
        await flushMicrotasks();
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(refresh.sends).toHaveLength(1);

        refresh.resolveSend(0, ['1. Refreshed after pending?']);
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const refreshedRes = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42 }),
          refreshedRes,
          next,
        );
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(refreshedRes.send).toHaveBeenCalledWith({
          questions: ['Refreshed after pending?'],
        });
      });

      it('ignores wait:false when the cache is off and waits for the generation', async () => {
        process.env.ONYX_SEED_QUESTIONS_CACHE_MINUTES = '0';
        mockSuccessfulGeneration(['1. Uncached question?']);

        const res = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, wait: false }),
          res,
          next,
        );
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(res.send).toHaveBeenCalledWith({
          questions: ['Uncached question?'],
        });
      });

      it.each([
        { label: 'a query', extra: { query: 'What is air quality?' } },
        { label: 'an answer', extra: { answer: 'Air quality is improving.' } },
      ])(
        'ignores wait:false with $label and waits for the generation',
        async ({ extra }) => {
          mockSuccessfulGeneration(['1. Follow-up question?']);

          const res = makeRes();
          await middleware(
            makeQuestionReq({ assistantId: 42, wait: false, ...extra }),
            res,
            next,
          );
          expect(nodeFetch).toHaveBeenCalledTimes(3);
          expect(res.send).toHaveBeenCalledWith({
            questions: ['Follow-up question?'],
          });
        },
      );

      it('treats any wait value other than false as the current waiting behaviour', async () => {
        mockSuccessfulGeneration(['1. Wait true question?']);

        const res = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, wait: true }),
          res,
          next,
        );
        expect(res.send).toHaveBeenCalledWith({
          questions: ['Wait true question?'],
        });
      });

      it('does not include wait in the cache key', async () => {
        const { resolveSend } = createDeferredFetch();
        const pendingRes = makeRes();
        await middleware(
          makeQuestionReq({
            assistantId: 42,
            topics: ['Climate'],
            count: 2,
            wait: false,
          }),
          pendingRes,
          next,
        );
        expect(pendingRes.send).toHaveBeenCalledWith({
          questions: [],
          pending: true,
        });
        await flushMicrotasks();
        resolveSend(0, ['1. Same key question?']);
        await flushMicrotasks();
        await flushMicrotasks();

        nodeFetch.mockClear();
        const sameKeyRes = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, topics: ['Climate'], count: 2 }),
          sameKeyRes,
          next,
        );
        expect(nodeFetch).not.toHaveBeenCalled();
        expect(sameKeyRes.send).toHaveBeenCalledWith({
          questions: ['Same key question?'],
        });
      });

      it('has no unhandled rejection and logs once when a background generation fails after answering pending', async () => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        nodeFetch.mockRejectedValue(new Error('network down'));

        const res = makeRes();
        await middleware(
          makeQuestionReq({ assistantId: 42, wait: false }),
          res,
          next,
        );
        expect(res.send).toHaveBeenCalledWith({
          questions: [],
          pending: true,
        });
        await flushMicrotasks();
        await flushMicrotasks();
        await new Promise((resolve) => realSetTimeout(resolve, 0));

        expect(unhandled).not.toHaveBeenCalled();
        expect(consoleSpy).toHaveBeenCalledTimes(1);
        const loggedLine = consoleSpy.mock.calls[0].map(String).join(' ');
        expect(loggedLine).toContain('request failed');
        process.off('unhandledRejection', unhandled);
        consoleSpy.mockRestore();
      });
    });
  });
});
