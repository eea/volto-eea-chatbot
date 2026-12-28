import { renderHook, act } from '@testing-library/react-hooks';
import { PacketType } from '@eeacms/volto-eea-chatbot/ChatBlock/types/streamingModels';

import { useChatController } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks/useChatController';
import { createChatSession } from '@eeacms/volto-eea-chatbot/ChatBlock/services/streamingService';

// Mock the streaming service with configurable sendMessage behavior
const mockSendMessage = vi.fn(async function* () {
  yield [];
});

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/services/streamingService',
  () => ({
    sendMessage: (...args) => mockSendMessage(...args),
    createChatSession: vi.fn().mockResolvedValue('session-123'),
  }),
);

describe('useChatController', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS;
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
    mockSendMessage.mockImplementation(async function* () {
      yield [];
    });
  });

  it('initializes with correct default state', () => {
    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    expect(result.current.messages).toEqual([]);
    expect(result.current.isStreaming).toBe(false);
    expect(result.current.isCancelled).toBe(false);
    expect(typeof result.current.onSubmit).toBe('function');
    expect(typeof result.current.clearChat).toBe('function');
    expect(typeof result.current.cancelStreaming).toBe('function');
  });

  it('initializes deep research based on config', () => {
    const { result } = renderHook(() =>
      useChatController({ personaId: 1, deepResearch: 'always_on' }),
    );

    expect(result.current.isDeepResearchEnabled).toBe(true);
  });

  it('initializes deep research as false when not configured', () => {
    const { result } = renderHook(() =>
      useChatController({ personaId: 1, deepResearch: 'disabled' }),
    );

    expect(result.current.isDeepResearchEnabled).toBe(false);
  });

  it('initializes deep research with user_on', () => {
    const { result } = renderHook(() =>
      useChatController({ personaId: 1, deepResearch: 'user_on' }),
    );

    expect(result.current.isDeepResearchEnabled).toBe(true);
  });

  it('creates a chat session on first submit', async () => {
    createChatSession.mockResolvedValue('session-123');

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    expect(createChatSession).toHaveBeenCalledWith(1, 'Chat session');
    expect(result.current.messages.length).toBeGreaterThan(0);
    // First message should be a user message
    expect(result.current.messages[0].type).toBe('user');
    expect(result.current.messages[0].message).toBe('Hello');
  });

  it('does not submit empty messages', async () => {
    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: '   ' });
    });

    // Should only have session creation but no messages since message is blank
    expect(result.current.messages).toEqual([]);
  });

  it('clearChat resets all state', async () => {
    createChatSession.mockResolvedValue('session-123');

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    expect(result.current.messages.length).toBeGreaterThan(0);

    act(() => {
      result.current.clearChat();
    });

    expect(result.current.messages).toEqual([]);
    expect(result.current.chatSessionId).toBeNull();
  });

  it('cancelStreaming sets isCancelled to true', () => {
    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    act(() => {
      result.current.cancelStreaming();
    });

    expect(result.current.isCancelled).toBe(true);
  });

  it('setIsDeepResearchEnabled toggles deep research', () => {
    const { result } = renderHook(() =>
      useChatController({ personaId: 1, deepResearch: 'user_off' }),
    );

    expect(result.current.isDeepResearchEnabled).toBe(false);

    act(() => {
      result.current.setIsDeepResearchEnabled(true);
    });

    expect(result.current.isDeepResearchEnabled).toBe(true);
  });

  it('handles session creation error gracefully', async () => {
    createChatSession.mockRejectedValue(new Error('Session creation failed'));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('reuses existing session on subsequent submits', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      yield [
        {
          ind: 1,
          obj: {
            type: PacketType.MESSAGE_START,
            id: 'msg1',
            content: 'Reply',
            final_documents: null,
          },
        },
        { ind: 2, obj: { type: PacketType.STOP } },
      ];
    });

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: 'First' });
    });

    createChatSession.mockClear();

    await act(async () => {
      await result.current.onSubmit({ message: 'Second' });
    });

    // Should not create a new session
    expect(createChatSession).not.toHaveBeenCalled();
  });

  it('adds user message with deep research type when enabled', async () => {
    createChatSession.mockResolvedValue('session-123');

    const { result } = renderHook(() =>
      useChatController({ personaId: 1, deepResearch: 'always_on' }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Search deeply' });
    });

    const userMsg = result.current.messages.find((m) => m.type === 'user');
    expect(userMsg.researchType).toBe('DEEP');
  });

  it('adds user message with fast research type when deep research is disabled', async () => {
    createChatSession.mockResolvedValue('session-123');

    const { result } = renderHook(() =>
      useChatController({ personaId: 1, deepResearch: 'disabled' }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Quick search' });
    });

    const userMsg = result.current.messages.find((m) => m.type === 'user');
    expect(userMsg.researchType).toBe('FAST');
  });

  it('exposes onFetchRelatedQuestions callback', () => {
    const { result } = renderHook(() =>
      useChatController({ personaId: 1, enableQgen: true, qgenAsistantId: 2 }),
    );

    expect(typeof result.current.onFetchRelatedQuestions).toBe('function');
  });

  it('onFetchRelatedQuestions sets null relatedQuestions when deep research is on', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      yield [
        {
          ind: 1,
          obj: {
            type: PacketType.MESSAGE_START,
            id: 'msg1',
            content: 'Answer',
            final_documents: null,
          },
        },
        { ind: 2, obj: { type: PacketType.STOP } },
      ];
    });

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        enableQgen: true,
        qgenAsistantId: 2,
        deepResearch: 'always_on',
      }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    await act(async () => {
      await result.current.onFetchRelatedQuestions();
    });

    // When deep research is on, relatedQuestions should be set to null
    const assistantMsg = result.current.messages.find(
      (m) => m.type === 'assistant',
    );
    if (assistantMsg) {
      expect(assistantMsg.relatedQuestions).toBeNull();
    }
  });

  it('exposes isFetchingRelatedQuestions state', () => {
    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    expect(result.current.isFetchingRelatedQuestions).toBe(false);
  });

  it('updates messageIds on MESSAGE_END_ID_INFO in streaming response', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      yield [
        {
          ind: 0,
          obj: {
            type: PacketType.MESSAGE_START,
            id: 'msg1',
            content: 'Hello',
            final_documents: null,
          },
        },
        {
          ind: -1,
          obj: {
            type: PacketType.MESSAGE_END_ID_INFO,
            user_message_id: 101,
            reserved_assistant_message_id: 202,
          },
        },
        { ind: 1, obj: { type: PacketType.STOP } },
      ];
    });

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: 'First' });
    });

    const userMsg = result.current.messages.find((m) => m.type === 'user');
    const assistantMsg = result.current.messages.find(
      (m) => m.type === 'assistant',
    );

    expect(userMsg.messageId).toBe(101);
    expect(assistantMsg.messageId).toBe(202);
  });

  it('adds an error message on streaming failure', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      if (false) yield;
      throw new Error('Streaming failed unexpectedly');
    });

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      await result.current.onSubmit({ message: 'Trigger error' });
    });

    expect(result.current.messages.length).toBeGreaterThan(0);
    const errorMsg = result.current.messages.find((m) => m.type === 'error');
    expect(errorMsg).toBeDefined();
    expect(errorMsg.error).toContain('Streaming failed unexpectedly');

    consoleSpy.mockRestore();
  });

  it('successfully fetches related questions when enableQgen is true', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      yield [
        {
          ind: 0,
          obj: {
            type: PacketType.MESSAGE_START,
            id: 'msg1',
            content: 'This is the answer',
            final_documents: null,
          },
        },
        { ind: 1, obj: { type: PacketType.STOP } },
      ];
    });

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          questions: ['What is the weather like?', 'What is climate change?'],
        }),
    });

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        enableQgen: true,
        qgenAsistantId: 2,
        deepResearch: 'disabled',
      }),
    );

    // 1. Submit normal message
    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    // 2. Fetch related questions
    await act(async () => {
      await result.current.onFetchRelatedQuestions();
    });

    expect(global.fetch).toHaveBeenCalledWith(
      '/_rq/questions',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assistantId: 2,
          query: 'Hello',
          answer: 'This is the answer',
        }),
      }),
    );

    const assistantMsg = result.current.messages.find(
      (m) => m.type === 'assistant',
    );
    expect(assistantMsg.relatedQuestions).toEqual([
      { question: 'What is the weather like?' },
      { question: 'What is climate change?' },
    ]);

    global.fetch = originalFetch;
  });

  it('handles related questions fetch error gracefully', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      yield [
        {
          ind: 0,
          obj: {
            type: PacketType.MESSAGE_START,
            id: 'msg1',
            content: 'This is the answer',
            final_documents: null,
          },
        },
        { ind: 1, obj: { type: PacketType.STOP } },
      ];
    });

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch'));

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        enableQgen: true,
        qgenAsistantId: 2,
        deepResearch: 'disabled',
      }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await act(async () => {
      await result.current.onFetchRelatedQuestions();
    });

    const assistantMsg = result.current.messages.find(
      (m) => m.type === 'assistant',
    );
    expect(assistantMsg.relatedQuestions).toEqual([]);
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
    global.fetch = originalFetch;
  });

  it('handles related questions non-ok response gracefully', async () => {
    createChatSession.mockResolvedValue('session-123');

    mockSendMessage.mockImplementation(async function* () {
      yield [
        {
          ind: 0,
          obj: {
            type: PacketType.MESSAGE_START,
            content: 'Answer',
          },
        },
        { ind: 1, obj: { type: PacketType.STOP } },
      ];
    });

    const originalFetch = global.fetch;
    global.fetch = vi.fn().mockResolvedValue({ ok: false });

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        enableQgen: true,
        qgenAsistantId: 2,
      }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    await act(async () => {
      await result.current.onFetchRelatedQuestions();
    });

    const assistantMsg = result.current.messages.find(
      (m) => m.type === 'assistant',
    );
    expect(assistantMsg.relatedQuestions).toEqual([]);
    global.fetch = originalFetch;
  });

  it('manages tool selection and passes enabledToolIds to streaming', async () => {
    createChatSession.mockResolvedValue('session-123');

    const mockPersona = {
      id: 1,
      name: 'Test Persona',
      tools: [
        {
          id: 1,
          name: 'internal_search',
          display_name: 'Search',
          chat_selectable: true,
          default_enabled: true,
        },
        {
          id: 6,
          name: 'python',
          display_name: 'Python',
          chat_selectable: true,
          default_enabled: false,
        },
        {
          id: 10,
          name: 'data_mcp',
          display_name: 'Data MCP',
          mcp_server_id: 1,
          chat_selectable: true,
        },
      ],
    };

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: mockPersona,
        enableToolSelection: true,
      }),
    );

    expect(result.current.availableTools).toHaveLength(3);
    expect(result.current.selectedToolIds).toEqual([1]);

    act(() => {
      result.current.toggleTool(10);
    });
    expect(result.current.selectedToolIds).toEqual([1, 10]);

    await act(async () => {
      await result.current.onSubmit({ message: 'Run data query' });
    });

    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Run data query',
        enabledToolIds: [1, 10],
      }),
    );

    act(() => {
      result.current.disableTool(1);
    });
    // Internal search cannot be disabled (untoggleable)
    expect(result.current.selectedToolIds).toEqual([1, 10]);

    act(() => {
      result.current.toggleTool(1);
    });
    // Internal search is untoggleable
    expect(result.current.selectedToolIds).toEqual([1, 10]);

    act(() => {
      result.current.disableTool(10);
    });
    expect(result.current.selectedToolIds).toEqual([1]);

    act(() => {
      result.current.enableTool(6);
    });
    expect(result.current.selectedToolIds).toEqual([1, 6]);
  });

  it('respects allowedToolIds and defaultEnabledToolIds from block config', () => {
    const mockPersona = {
      id: 1,
      name: 'Test Persona',
      tools: [
        {
          id: 1,
          name: 'internal_search',
          display_name: 'Search',
          chat_selectable: true,
        },
        {
          id: 6,
          name: 'python',
          display_name: 'Python',
          chat_selectable: true,
        },
        {
          id: 10,
          name: 'data_mcp',
          display_name: 'Data MCP',
          mcp_server_id: 1,
          chat_selectable: true,
        },
      ],
    };

    // Pass string IDs as returned by Volto multi-select fields: ['6', '10']
    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: mockPersona,
        enableToolSelection: true,
        allowedToolIds: ['6', '10'],
        defaultEnabledToolIds: ['10'],
      }),
    );

    // Only tool 6 and 10 should be exposed
    expect(result.current.availableTools.map((t) => t.id)).toEqual([6, 10]);
    // Only tool 10 should be enabled by default
    expect(result.current.selectedToolIds).toEqual([10]);
  });

  describe('enableToolSelection gating for streaming requests', () => {
    const personaWithDefaultEnabled = {
      id: 1,
      name: 'Test Persona',
      tools: [
        {
          id: 1,
          name: 'internal_search',
          display_name: 'Search',
          chat_selectable: true,
          default_enabled: true,
        },
        {
          id: 6,
          name: 'python',
          display_name: 'Python',
          chat_selectable: true,
        },
        {
          id: 10,
          name: 'data_mcp',
          display_name: 'Data MCP',
          mcp_server_id: 1,
          chat_selectable: true,
          default_enabled: true,
        },
      ],
    };

    const assertNoToolParamsSent = () => {
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
      const sentParams = mockSendMessage.mock.calls[0][0];
      expect(sentParams).not.toHaveProperty('enabledToolIds');
      expect(sentParams).not.toHaveProperty('forcedToolIds');
      return sentParams;
    };

    it.each([
      ['omitted', {}],
      ['false', { enableToolSelection: false }],
    ])(
      'omits enabledToolIds and forcedToolIds when enableToolSelection is %s with persona default_enabled tools',
      async (_label, flagProp) => {
        createChatSession.mockResolvedValue('session-123');
        mockSendMessage.mockClear();

        const { result } = renderHook(() =>
          useChatController({
            personaId: 1,
            persona: personaWithDefaultEnabled,
            ...flagProp,
          }),
        );

        act(() => {
          result.current.setForcedToolId(10);
        });

        await act(async () => {
          await result.current.onSubmit({ message: 'Query with defaults' });
        });

        assertNoToolParamsSent();
      },
    );

    it('omits enabledToolIds and forcedToolIds when enableToolSelection is off even with saved allowedToolIds and defaultEnabledToolIds', async () => {
      createChatSession.mockResolvedValue('session-123');
      mockSendMessage.mockClear();

      const { result } = renderHook(() =>
        useChatController({
          personaId: 1,
          persona: personaWithDefaultEnabled,
          enableToolSelection: false,
          allowedToolIds: ['6', '10'],
          defaultEnabledToolIds: ['10'],
        }),
      );

      await act(async () => {
        await result.current.onSubmit({ message: 'Query with saved tools' });
      });

      assertNoToolParamsSent();
    });

    it('omits enabledToolIds and forcedToolIds when enableToolSelection is off and persona has no tools, so v3 payload falls back to allowed_tool_ids [1]', async () => {
      createChatSession.mockResolvedValue('session-123');
      mockSendMessage.mockClear();

      const { result } = renderHook(() =>
        useChatController({
          personaId: 1,
          persona: { id: 1, name: 'No Tools Persona', tools: [] },
          onyxVersion: '3',
        }),
      );

      await act(async () => {
        await result.current.onSubmit({ message: 'Query without tools' });
      });

      const sentParams = assertNoToolParamsSent();

      const actualService = await vi.importActual(
        '@eeacms/volto-eea-chatbot/ChatBlock/services/streamingService',
      );
      const originalFetch = global.fetch;
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        body: {
          getReader: () => ({
            read: vi.fn().mockResolvedValue({ done: true, value: undefined }),
          }),
        },
      });
      try {
        // Advance the generator to trigger the fetch call and inspect the v3 payload
        await actualService.sendMessage(sentParams).next();
        expect(global.fetch).toHaveBeenCalledTimes(1);
        const body = JSON.parse(global.fetch.mock.calls[0][1].body);
        expect(body.allowed_tool_ids).toEqual([1]);
        expect(body.forced_tool_id).toBeNull();
      } finally {
        global.fetch = originalFetch;
      }
    });

    it('passes enabledToolIds and forcedToolIds unchanged when enableToolSelection is true', async () => {
      createChatSession.mockResolvedValue('session-123');
      mockSendMessage.mockClear();

      const { result } = renderHook(() =>
        useChatController({
          personaId: 1,
          persona: personaWithDefaultEnabled,
          enableToolSelection: true,
        }),
      );

      act(() => {
        result.current.setForcedToolId(10);
      });

      await act(async () => {
        await result.current.onSubmit({ message: 'Query with tools on' });
      });

      expect(mockSendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          enabledToolIds: [1, 10],
          forcedToolIds: [10],
        }),
      );
    });
  });

  it('forks shared conversation into new linked session with additionalContext on submit', async () => {
    createChatSession.mockResolvedValue('new-session-uuid-999');

    const mockPersona = {
      id: 1,
      name: 'EEA Assistant',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: mockPersona,
      }),
    );

    const initialSharedMessages = [
      {
        messageId: 1,
        nodeId: 1,
        type: 'user',
        message: 'What is air quality?',
      },
      {
        messageId: 2,
        nodeId: 2,
        type: 'assistant',
        message: 'Air quality measures pollutants in the atmosphere.',
        packets: [],
      },
    ];

    // Load shared session
    act(() => {
      result.current.loadChatSession(
        'shared-session-uuid-111',
        initialSharedMessages,
        true,
      );
    });

    expect(result.current.chatSessionId).toBe('shared-session-uuid-111');
    expect(result.current.sharedParentSessionId).toBe(
      'shared-session-uuid-111',
    );
    expect(result.current.messages).toHaveLength(2);

    // Submit follow-up message
    await act(async () => {
      await result.current.onSubmit({ message: 'What about in Denmark?' });
    });

    // Verifies createChatSession was called with [parent:<sharedSessionId>] tag
    expect(createChatSession).toHaveBeenCalledWith(
      1,
      expect.stringContaining('[parent:shared-session-uuid-111]'),
    );

    // Chat session id updated to new session and shared parent cleared
    expect(result.current.chatSessionId).toBe('new-session-uuid-999');
    expect(result.current.sharedParentSessionId).toBeNull();

    // Verify startStreaming was called with new session and additionalContext containing prior turn
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'What about in Denmark?',
        chatSessionId: 'new-session-uuid-999',
        parentMessageId: null,
        additionalContext: expect.stringContaining(
          'User: What is air quality?\n\nAssistant: Air quality measures pollutants in the atmosphere.',
        ),
      }),
    );

    // Second follow-up turn in session B retains inheritedContext
    await act(async () => {
      await result.current.onSubmit({ message: 'And in Sweden?' });
    });

    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: 'And in Sweden?',
        chatSessionId: 'new-session-uuid-999',
        additionalContext: expect.stringContaining(
          'User: What is air quality?\n\nAssistant: Air quality measures pollutants in the atmosphere.',
        ),
      }),
    );
  });

  it('forks into the chosen assistant on the first submit after a switch', async () => {
    createChatSession.mockReset();
    createChatSession
      .mockResolvedValueOnce('session-for-persona-1')
      .mockResolvedValueOnce('session-for-persona-7');
    mockSendMessage.mockClear();

    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) => useChatController({ personaId, persona }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'First question' });
    });
    expect(createChatSession).toHaveBeenCalledTimes(1);

    // Switching assistant creates nothing by itself.
    rerender({ personaId: 7, persona: personaSeven });
    expect(createChatSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.onSubmit({ message: 'Second question' });
    });

    expect(createChatSession).toHaveBeenCalledTimes(2);
    expect(createChatSession).toHaveBeenLastCalledWith(
      7,
      expect.stringContaining('[parent:session-for-persona-1]'),
    );

    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chatSessionId: 'session-for-persona-7',
        parentMessageId: null,
        additionalContext: expect.stringContaining('User: First question'),
      }),
    );
  });

  it('creates no parent tag for the very first session', async () => {
    createChatSession.mockReset();
    createChatSession.mockResolvedValue('first-session');

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: {
          id: 1,
          name: 'Default Assistant',
          tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
        },
      }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Hello' });
    });

    expect(createChatSession).toHaveBeenCalledWith(1, 'Chat session');
  });

  it('reuses the session when the visitor switches away and back before sending', async () => {
    createChatSession.mockReset();
    createChatSession.mockResolvedValueOnce('session-a');
    mockSendMessage.mockClear();

    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) => useChatController({ personaId, persona }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'First question' });
    });

    rerender({ personaId: 7, persona: personaSeven });
    rerender({ personaId: 1, persona: personaOne });

    await act(async () => {
      await result.current.onSubmit({ message: 'Second question' });
    });

    expect(createChatSession).toHaveBeenCalledTimes(1);
    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ chatSessionId: 'session-a' }),
    );
  });

  it('drops the tool selection to nothing rather than adopting the new persona defaults', async () => {
    createChatSession.mockReset();
    createChatSession.mockResolvedValue('session-a');
    mockSendMessage.mockClear();

    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [
        { id: 1, name: 'internal_search', display_name: 'Search' },
        { id: 5, name: 'code', display_name: 'Code' },
      ],
    };
    // Offers a different tool that is enabled by default: the visitor never
    // asked for it, so a switch must not enable it.
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [
        {
          id: 9,
          name: 'other_tool',
          display_name: 'Other',
          default_enabled: true,
        },
      ],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) =>
        useChatController({ personaId, persona, enableToolSelection: true }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    act(() => {
      result.current.enableTool(5);
    });
    expect(result.current.selectedToolIds).toEqual([1, 5]);

    rerender({ personaId: 7, persona: personaSeven });

    expect(result.current.selectedToolIds).toEqual([]);

    await act(async () => {
      await result.current.onSubmit({ message: 'Question after switch' });
    });

    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabledToolIds: [] }),
    );
  });

  it('keeps the tools both personas offer and drops only the others', async () => {
    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [
        { id: 1, name: 'internal_search', display_name: 'Search' },
        { id: 5, name: 'code', display_name: 'Code' },
        { id: 6, name: 'image', display_name: 'Image' },
      ],
    };
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [
        { id: 1, name: 'internal_search', display_name: 'Search' },
        { id: 6, name: 'image', display_name: 'Image' },
      ],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) =>
        useChatController({ personaId, persona, enableToolSelection: true }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    act(() => {
      result.current.enableTool(5);
      result.current.enableTool(6);
    });
    expect(result.current.selectedToolIds).toEqual([1, 5, 6]);

    rerender({ personaId: 7, persona: personaSeven });

    expect(result.current.selectedToolIds).toEqual([1, 6]);
  });

  it('drops a forced tool the new persona lacks and keeps one it offers', async () => {
    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [
        { id: 1, name: 'internal_search', display_name: 'Search' },
        { id: 6, name: 'image', display_name: 'Image' },
      ],
    };
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [
        { id: 1, name: 'internal_search', display_name: 'Search' },
        { id: 6, name: 'image', display_name: 'Image' },
      ],
    };
    const personaNine = {
      id: 9,
      name: 'Other',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) =>
        useChatController({ personaId, persona, enableToolSelection: true }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    act(() => {
      result.current.setForcedToolId(6);
    });
    expect(result.current.forcedToolId).toBe(6);

    rerender({ personaId: 7, persona: personaSeven });
    expect(result.current.forcedToolId).toBe(6);

    rerender({ personaId: 9, persona: personaNine });
    expect(result.current.forcedToolId).toBeNull();
  });

  it('re-sends the carried context on later turns without forking again', async () => {
    createChatSession.mockReset();
    createChatSession
      .mockResolvedValueOnce('session-a')
      .mockResolvedValueOnce('session-b');
    mockSendMessage.mockClear();

    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) => useChatController({ personaId, persona }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'First question' });
    });

    rerender({ personaId: 7, persona: personaSeven });
    await act(async () => {
      await result.current.onSubmit({ message: 'Second question' });
    });

    await act(async () => {
      await result.current.onSubmit({ message: 'Third question' });
    });

    expect(createChatSession).toHaveBeenCalledTimes(2);
    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chatSessionId: 'session-b',
        additionalContext: expect.stringContaining('User: First question'),
      }),
    );
  });

  it('reports non-acceptance when the session cannot be created', async () => {
    createChatSession.mockReset();
    createChatSession.mockRejectedValue(new Error('backend down'));

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: {
          id: 1,
          name: 'Default Assistant',
          tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
        },
      }),
    );

    let accepted;
    await act(async () => {
      accepted = await result.current.onSubmit({ message: 'Hello' });
    });

    expect(accepted).toBe(false);
  });

  it('clears the truncation notice after a successful plain send', async () => {
    createChatSession.mockReset();
    createChatSession.mockResolvedValue('session-a');
    mockSendMessage.mockClear();

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: {
          id: 1,
          name: 'Default Assistant',
          tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
        },
        // A tiny budget forces truncation on the fork below.
        contextBudgetChars: 5,
      }),
    );

    act(() => {
      result.current.loadChatSession(
        'shared-uuid',
        [
          { messageId: 1, nodeId: 1, type: 'user', message: 'Shared question' },
          {
            messageId: 2,
            nodeId: 2,
            type: 'assistant',
            message: 'Shared answer',
            packets: [],
          },
        ],
        true,
      );
    });

    await act(async () => {
      await result.current.onSubmit({ message: 'Follow-up' });
    });
    expect(result.current.contextTruncated).toBe(true);

    await act(async () => {
      await result.current.onSubmit({ message: 'Second follow-up' });
    });
    expect(result.current.contextTruncated).toBe(false);
  });

  it('never adopts the previous session parent after a failed fork turn', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    createChatSession.mockReset();
    createChatSession
      .mockResolvedValueOnce('session-a')
      .mockResolvedValueOnce('session-b');
    mockSendMessage.mockClear();

    const personaOne = {
      id: 1,
      name: 'Default Assistant',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };
    const personaSeven = {
      id: 7,
      name: 'Green Guru',
      tools: [{ id: 1, name: 'internal_search', display_name: 'Search' }],
    };

    const { result, rerender } = renderHook(
      ({ personaId, persona }) => useChatController({ personaId, persona }),
      { initialProps: { personaId: 1, persona: personaOne } },
    );

    // Session A answers with a real message id, which a later turn could claim.
    mockSendMessage.mockImplementationOnce(async function* () {
      yield [
        {
          ind: 1,
          obj: {
            type: PacketType.MESSAGE_START,
            id: 'msg-a',
            content: 'Answer in session A',
            final_documents: null,
          },
        },
        {
          ind: 2,
          obj: {
            type: PacketType.MESSAGE_END_ID_INFO,
            user_message_id: 100,
            reserved_assistant_message_id: 101,
          },
        },
        { ind: 3, obj: { type: PacketType.STOP } },
      ];
    });

    await act(async () => {
      await result.current.onSubmit({ message: 'First question' });
    });

    // The fork turn fails before yielding anything, so session B has no
    // assistant message of its own.
    rerender({ personaId: 7, persona: personaSeven });
    mockSendMessage.mockImplementationOnce(() => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(new Error('stream failed')),
      }),
    }));
    await act(async () => {
      await result.current.onSubmit({ message: 'Second question' });
    });

    await act(async () => {
      await result.current.onSubmit({ message: 'Third question' });
    });

    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chatSessionId: 'session-b',
        parentMessageId: null,
      }),
    );
    consoleSpy.mockRestore();
  });

  it('ignores blank follow-up messages without forking shared session', async () => {
    createChatSession.mockClear();

    const { result } = renderHook(() =>
      useChatController({
        personaId: 1,
        persona: { id: 1, name: 'EEA Assistant', tools: [] },
      }),
    );

    act(() => {
      result.current.loadChatSession('shared-session-123', [], true);
    });

    await act(async () => {
      await result.current.onSubmit({ message: '   ' });
    });

    expect(createChatSession).not.toHaveBeenCalled();
    expect(result.current.chatSessionId).toBe('shared-session-123');
    expect(result.current.sharedParentSessionId).toBe('shared-session-123');
  });

  it('bounds additionalContext using RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS on shared continuation without fetching', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    createChatSession.mockClear();
    createChatSession.mockResolvedValueOnce('forked-session-71');

    const { result } = renderHook(() =>
      useChatController({
        personaId: 71,
        persona: { id: 71, name: 'EEA Assistant', tools: [] },
      }),
    );

    const sharedMessages = [
      {
        messageId: 1,
        nodeId: 1,
        type: 'user',
        message: 'Older question from first exchange',
        packets: [],
      },
      {
        messageId: 2,
        nodeId: 2,
        type: 'assistant',
        message: 'Older answer from first exchange',
        packets: [],
      },
      {
        messageId: 3,
        nodeId: 3,
        type: 'user',
        message: 'Recent question',
        packets: [],
      },
      {
        messageId: 4,
        nodeId: 4,
        type: 'assistant',
        message: 'Recent answer',
        packets: [],
      },
    ];

    act(() => {
      result.current.loadChatSession('shared-71', sharedMessages, true);
    });

    const expectedKept = 'User: Recent question\n\nAssistant: Recent answer';
    process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS = String(
      expectedKept.length + 5,
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Follow up' });
    });

    expect(createChatSession).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.contextTruncated).toBe(true);
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatSessionId: 'forked-session-71',
        additionalContext: expectedKept,
        parentMessageId: null,
      }),
    );

    await act(async () => {
      await result.current.onSubmit({ message: 'Second follow up' });
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockSendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        chatSessionId: 'forked-session-71',
        additionalContext: expectedKept,
      }),
    );
  });

  it('continues shared conversation with 150000 default bound when no block or env budget is set', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    createChatSession.mockResolvedValueOnce('forked-session-72');

    const { result } = renderHook(() =>
      useChatController({
        personaId: 72,
        persona: { id: 72, name: 'EEA Assistant', tools: [] },
      }),
    );

    const largeOld = 'A'.repeat(100000);
    const largeRecent = 'B'.repeat(100000);
    const sharedMessages = [
      { messageId: 1, nodeId: 1, type: 'user', message: 'Old', packets: [] },
      {
        messageId: 2,
        nodeId: 2,
        type: 'assistant',
        message: largeOld,
        packets: [],
      },
      {
        messageId: 3,
        nodeId: 3,
        type: 'user',
        message: 'Recent',
        packets: [],
      },
      {
        messageId: 4,
        nodeId: 4,
        type: 'assistant',
        message: largeRecent,
        packets: [],
      },
    ];

    act(() => {
      result.current.loadChatSession('shared-72', sharedMessages, true);
    });

    await act(async () => {
      await result.current.onSubmit({ message: 'Continue anyway' });
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.chatSessionId).toBe('forked-session-72');
    expect(result.current.contextTruncated).toBe(true);
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatSessionId: 'forked-session-72',
        additionalContext: `User: Recent\n\nAssistant: ${largeRecent}`,
      }),
    );
  });

  it('prefers block contextBudgetChars over RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS without fetching', async () => {
    const fetchSpy = vi.spyOn(global, 'fetch');
    createChatSession.mockResolvedValueOnce('forked-block-74');
    process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS = '500000';

    const sharedMessages = [
      {
        messageId: 1,
        nodeId: 1,
        type: 'user',
        message: 'Older question from first turn',
        packets: [],
      },
      {
        messageId: 2,
        nodeId: 2,
        type: 'assistant',
        message: 'Older answer from first turn',
        packets: [],
      },
      {
        messageId: 3,
        nodeId: 3,
        type: 'user',
        message: 'Recent question',
        packets: [],
      },
      {
        messageId: 4,
        nodeId: 4,
        type: 'assistant',
        message: 'Recent answer',
        packets: [],
      },
    ];

    const expectedKept = 'User: Recent question\n\nAssistant: Recent answer';

    const { result } = renderHook(() =>
      useChatController({
        personaId: 74,
        persona: { id: 74, name: 'EEA Assistant', tools: [] },
        contextBudgetChars: expectedKept.length + 5,
      }),
    );

    act(() => {
      result.current.loadChatSession('shared-74', sharedMessages, true);
    });

    await act(async () => {
      await result.current.onSubmit({ message: 'Block override follow-up' });
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.contextTruncated).toBe(true);
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatSessionId: 'forked-block-74',
        additionalContext: expectedKept,
      }),
    );
  });

  it('appends the user message and sets loading state while createChatSession is pending', async () => {
    let resolveSession;
    createChatSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    let submitPromise;
    act(() => {
      submitPromise = result.current.onSubmit({ message: 'Hello pending' });
    });

    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({
        type: 'user',
        message: 'Hello pending',
      }),
    );

    resolveSession('session-pending');
    await act(async () => {
      await submitPromise;
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.chatSessionId).toBe('session-pending');
  });

  it('keeps the user message with an ERROR packet and clears loading when createChatSession rejects', async () => {
    createChatSession.mockRejectedValueOnce(
      new Error('Session creation failed'),
    );
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result } = renderHook(() => useChatController({ personaId: 1 }));

    await act(async () => {
      await result.current.onSubmit({ message: 'Will fail' });
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toEqual(
      expect.objectContaining({
        type: 'user',
        message: 'Will fail',
        packets: [
          {
            ind: -1,
            obj: {
              type: PacketType.ERROR,
              error: 'Session creation failed',
            },
          },
        ],
      }),
    );

    consoleSpy.mockRestore();
  });

  it('bounds additionalContext from the pre-submit transcript while createChatSession is pending on shared continuation', async () => {
    let resolveSession;
    createChatSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useChatController({
        personaId: 73,
        persona: { id: 73, name: 'EEA Assistant', tools: [] },
      }),
    );

    const sharedMessages = [
      {
        messageId: 1,
        nodeId: 1,
        type: 'user',
        message: 'Old question from first turn',
        packets: [],
      },
      {
        messageId: 2,
        nodeId: 2,
        type: 'assistant',
        message: 'Old answer from first turn',
        packets: [],
      },
      {
        messageId: 3,
        nodeId: 3,
        type: 'user',
        message: 'Recent question',
        packets: [],
      },
      {
        messageId: 4,
        nodeId: 4,
        type: 'assistant',
        message: 'Recent answer',
        packets: [],
      },
    ];

    act(() => {
      result.current.loadChatSession('shared-73', sharedMessages, true);
    });

    const expectedKept = 'User: Recent question\n\nAssistant: Recent answer';
    process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS = String(
      expectedKept.length + 5,
    );

    let submitPromise;
    act(() => {
      submitPromise = result.current.onSubmit({
        message: 'Pending session follow-up',
      });
    });

    expect(result.current.isStreaming).toBe(true);
    expect(result.current.messages).toHaveLength(5);
    expect(result.current.messages[4]).toEqual(
      expect.objectContaining({
        type: 'user',
        message: 'Pending session follow-up',
      }),
    );

    resolveSession('forked-late-73');

    await act(async () => {
      await submitPromise;
    });

    expect(result.current.isStreaming).toBe(false);
    expect(result.current.contextTruncated).toBe(true);
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        chatSessionId: 'forked-late-73',
        additionalContext: expectedKept,
      }),
    );
  });
});
