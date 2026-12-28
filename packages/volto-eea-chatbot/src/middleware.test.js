// Mock superagent
import middleware, { isPathAllowed, ALLOWED_PROXY_PATHS } from './middleware';
import {
  buildSeedQuestionsCacheKey,
  resetSeedQuestionsCache,
} from './seedQuestionsCache';

vi.mock('superagent', () => ({
  post: vi.fn().mockReturnValue({
    type: vi.fn().mockReturnValue({
      send: vi.fn().mockResolvedValue({
        headers: { 'set-cookie': ['session=abc; Max-Age=3600'] },
      }),
    }),
  }),
}));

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

    it('expires cached entries at 60 minutes from generation and not before, without extending on hit', async () => {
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

      // Still valid 1ms before 60 minutes from generation
      vi.advanceTimersByTime(30 * 60 * 1000 - 1);
      const resBefore60 = makeRes();
      await middleware(req, resBefore60, next);
      expect(nodeFetch).not.toHaveBeenCalled();
      expect(resBefore60.send).toHaveBeenCalledWith({
        questions: ['Initial question?'],
      });

      // At exactly 60 minutes from generation, entry expires and refetches
      mockSuccessfulGeneration(['1. Refreshed question?']);
      vi.advanceTimersByTime(1);
      const resAt60 = makeRes();
      await middleware(req, resAt60, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(resAt60.send).toHaveBeenCalledWith({
        questions: ['Refreshed question?'],
      });
    });

    it('removes an expired entry when it is met even if regeneration fails', async () => {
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

      vi.advanceTimersByTime(60 * 60 * 1000);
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
      const resAt15 = makeRes();
      await middleware(req, resAt15, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(resAt15.send).toHaveBeenCalledWith({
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
        const resAt60 = makeRes();
        await middleware(req, resAt60, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(resAt60.send).toHaveBeenCalledWith({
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

    it('removes expired entries before evicting live ones when the cache is full', async () => {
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

      // Advance 30 minutes, then fill entries 6..200
      vi.advanceTimersByTime(30 * 60 * 1000);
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

      // Advance another 30 minutes: entries 1..5 are expired (age 60m), 6..200 are live (age 30m)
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

      // Entry 6 (oldest live entry) remained cached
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

    it('returns an oversized set (> 10 KB UTF-8 JSON) to the visitor without storing it', async () => {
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
      nodeFetch.mockClear();

      // Next request must fetch again because the oversized set was not stored
      mockSuccessfulGeneration(['1. Small question?']);
      const res2 = makeRes();
      await middleware(req, res2, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(res2.send).toHaveBeenCalledWith({
        questions: ['Small question?'],
      });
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

    it('resolves with an empty list and stores nothing when the persona name cannot be converted to a string', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const badReq = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 1, persona: { name: { toString: 1 } } },
        query: {},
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
      mockSuccessfulGeneration(['1. Is air clean?']);
      const validReq = {
        url: '/_rq/questions',
        method: 'POST',
        headers: {},
        body: { assistantId: 1, persona: { name: 'Advisor' } },
        query: {},
      };
      const validRes = makeRes();
      await middleware(validReq, validRes, next);
      expect(nodeFetch).toHaveBeenCalledTimes(3);
      expect(validRes.send).toHaveBeenCalledWith({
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
        expectErrorLog: false,
      },
      {
        label: 'empty result',
        setup: () => mockSuccessfulGeneration([]),
        expectErrorLog: false,
      },
      {
        label: 'thrown error',
        setup: () => nodeFetch.mockRejectedValue(new Error('network down')),
        expectErrorLog: true,
      },
    ])(
      'gives all waiters an empty list and logs once when a shared generation ends in $label, then retries on the next request',
      async ({ setup, expectErrorLog }) => {
        const consoleSpy = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        setup();

        const runs = Array.from({ length: 5 }, () => {
          const res = makeRes();
          const promise = middleware(makeQuestionReq(), res, next);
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
        expect(consoleSpy).toHaveBeenCalledTimes(expectErrorLog ? 1 : 0);
        nodeFetch.mockClear();

        mockSuccessfulGeneration(['1. Recovered question?']);
        const recoveredRes = makeRes();
        await middleware(makeQuestionReq(), recoveredRes, next);
        expect(nodeFetch).toHaveBeenCalledTimes(3);
        expect(recoveredRes.send).toHaveBeenCalledWith({
          questions: ['Recovered question?'],
        });
        consoleSpy.mockRestore();
      },
    );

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
    });

    it('starts a new generation for a request after a timeout while the old attempt is still pending', async () => {
      const first = createDeferredFetch();
      const firstRes = makeRes();
      const firstPromise = middleware(makeQuestionReq(), firstRes, next);

      await flushMicrotasks();
      vi.advanceTimersByTime(60 * 1000);
      await firstPromise;

      expect(firstRes.send).toHaveBeenCalledWith({ questions: [] });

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
  });
});
