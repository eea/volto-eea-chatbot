// Mock superagent
import middleware, { isPathAllowed, ALLOWED_PROXY_PATHS } from './middleware';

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
});
