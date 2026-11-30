import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import superagent from 'superagent';

import ChatBlockView from '@eeacms/volto-eea-chatbot/ChatBlock/ChatBlockView';

const { mockOnyxState } = vi.hoisted(() => ({
  mockOnyxState: { callback: null },
}));

// Mock withOnyxData to transparently pass props through while capturing its callback
vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/hocs/withOnyxData', () => {
  return {
    default: (callback) => (Component) => {
      mockOnyxState.callback = callback;
      return Component;
    },
  };
});

vi.mock('superagent', () => ({
  default: {
    get: vi.fn().mockReturnValue({ type: vi.fn().mockReturnThis() }),
  },
  get: vi.fn().mockReturnValue({ type: vi.fn().mockReturnThis() }),
}));

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/chat', () => ({
  ChatWindow: ({
    persona,
    isEditMode,
    block_id,
    initialQuery,
    initialDeepResearch,
    initialChatSessionId,
    otherAssistantsIds,
    availableAssistantIds,
    initialAssistantId,
  }) => (
    <div
      data-testid="chat-window"
      data-persona={persona?.id}
      data-edit-mode={String(isEditMode)}
      data-block-id={block_id}
      data-initial-query={initialQuery || ''}
      data-initial-deep-research={initialDeepResearch || ''}
      data-initial-chat-session-id={initialChatSessionId || ''}
      data-other-assistants-ids={
        Array.isArray(otherAssistantsIds) ? otherAssistantsIds.join(',') : ''
      }
      data-available-assistant-ids={
        Array.isArray(availableAssistantIds)
          ? availableAssistantIds.join(',')
          : ''
      }
      data-initial-assistant-id={initialAssistantId || ''}
    >
      ChatWindow
    </div>
  ),
}));

describe('ChatBlockView', () => {
  const defaultProps = {
    id: 'block-1',
    data: { assistant: 42 },
    location: { search: '' },
  };

  it('renders fallback when assistantData is not available', () => {
    render(<ChatBlockView {...defaultProps} />);
    expect(screen.getByText('Chatbot')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-window')).not.toBeInTheDocument();
  });

  it('renders ChatWindow when assistantData is available', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
    };
    render(<ChatBlockView {...props} />);
    expect(screen.getByTestId('chat-window')).toBeInTheDocument();
  });

  it('passes block_id to ChatWindow', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
    };
    render(<ChatBlockView {...props} />);
    expect(screen.getByTestId('chat-window')).toHaveAttribute(
      'data-block-id',
      'block-1',
    );
  });

  it('passes isEditMode to ChatWindow', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      isEditMode: true,
    };
    render(<ChatBlockView {...props} />);
    expect(screen.getByTestId('chat-window')).toHaveAttribute(
      'data-edit-mode',
      'true',
    );
  });

  it('sets window.__EEA_CHATBOT_TEST_CONFIG__ when playwright=yes', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      location: { search: '?playwright=yes' },
    };

    act(() => {
      render(<ChatBlockView {...props} />);
    });

    expect(window.__EEA_CHATBOT_TEST_CONFIG__).toBeDefined();
    expect(window.__EEA_CHATBOT_TEST_CONFIG__.block_id).toBe('block-1');
    expect(window.__EEA_CHATBOT_TEST_CONFIG__.assistant).toBe(42);
  });

  it('does not set window.__EEA_CHATBOT_TEST_CONFIG__ without playwright param', () => {
    delete window.__EEA_CHATBOT_TEST_CONFIG__;
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      location: { search: '' },
    };

    act(() => {
      render(<ChatBlockView {...props} />);
    });

    expect(window.__EEA_CHATBOT_TEST_CONFIG__).toBeUndefined();
  });

  it('passes initialQuery from URL param to ChatWindow', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      location: { search: '?query=hello+world' },
    };
    render(<ChatBlockView {...props} />);
    expect(screen.getByTestId('chat-window')).toHaveAttribute(
      'data-initial-query',
      'hello world',
    );
  });

  it('passes initialDeepResearch from URL param to ChatWindow', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      location: { search: '?query=test&deepResearch=true' },
    };
    render(<ChatBlockView {...props} />);
    expect(screen.getByTestId('chat-window')).toHaveAttribute(
      'data-initial-deep-research',
      'true',
    );
  });

  it('passes initialChatSessionId from URL param to ChatWindow', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      location: {
        search: '?chat=46277749-db60-44f2-9de1-c5dca2eb68fa',
      },
    };
    render(<ChatBlockView {...props} />);
    expect(screen.getByTestId('chat-window')).toHaveAttribute(
      'data-initial-chat-session-id',
      '46277749-db60-44f2-9de1-c5dca2eb68fa',
    );
  });

  it('passes both query and deepResearch params together', () => {
    const props = {
      ...defaultProps,
      assistantData: { id: 42, name: 'My Assistant' },
      location: { search: '?query=my+question&deepResearch=false' },
    };
    render(<ChatBlockView {...props} />);
    const chatWindow = screen.getByTestId('chat-window');
    expect(chatWindow).toHaveAttribute('data-initial-query', 'my question');
    expect(chatWindow).toHaveAttribute('data-initial-deep-research', 'false');
  });

  it('fetches the ?assistant= persona when offered and does not render ChatWindow before it resolves', async () => {
    const { default: realWithOnyxData } = await vi.importActual(
      '@eeacms/volto-eea-chatbot/ChatBlock/hocs/withOnyxData',
    );
    let resolvePersona;
    superagent.get.mockReset();
    superagent.get.mockReturnValue({
      type: vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolvePersona = resolve;
        }),
      ),
    });

    const WrappedView = realWithOnyxData(mockOnyxState.callback)(ChatBlockView);

    render(
      <WrappedView
        id="block-1"
        data={{ assistant: '42', additionalAssistants: ['7', '9'] }}
        location={{ search: '?assistant=7' }}
      />,
    );

    expect(superagent.get).toHaveBeenCalledWith('/_da/persona/7');
    expect(screen.queryByTestId('chat-window')).not.toBeInTheDocument();

    await act(async () => {
      resolvePersona({ body: { id: 7, name: 'Offered Assistant' } });
    });

    await waitFor(() => {
      expect(screen.getByTestId('chat-window')).toBeInTheDocument();
    });

    const chatWindow = screen.getByTestId('chat-window');
    expect(chatWindow).toHaveAttribute('data-persona', '7');
    expect(chatWindow).toHaveAttribute('data-other-assistants-ids', '7,9');
    expect(chatWindow).toHaveAttribute(
      'data-available-assistant-ids',
      '42,7,9',
    );
    expect(chatWindow).toHaveAttribute('data-initial-assistant-id', '7');
  });

  it('fetches the default persona when ?assistant= is not offered and blocks rendering until resolved', async () => {
    const { default: realWithOnyxData } = await vi.importActual(
      '@eeacms/volto-eea-chatbot/ChatBlock/hocs/withOnyxData',
    );
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let resolvePersona;
    superagent.get.mockReset();
    superagent.get.mockReturnValue({
      type: vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolvePersona = resolve;
        }),
      ),
    });

    const WrappedView = realWithOnyxData(mockOnyxState.callback)(ChatBlockView);

    render(
      <WrappedView
        id="block-1"
        data={{ assistant: '42', additionalAssistants: ['7'] }}
        location={{ search: '?assistant=99' }}
      />,
    );

    expect(superagent.get).toHaveBeenCalledWith('/_da/persona/42');
    expect(screen.queryByTestId('chat-window')).not.toBeInTheDocument();

    await act(async () => {
      resolvePersona({ body: { id: 42, name: 'Default Assistant' } });
    });

    await waitFor(() => {
      expect(screen.getByTestId('chat-window')).toBeInTheDocument();
    });

    const chatWindow = screen.getByTestId('chat-window');
    expect(chatWindow).toHaveAttribute('data-persona', '42');
    expect(chatWindow).toHaveAttribute('data-other-assistants-ids', '7');
    expect(chatWindow).toHaveAttribute('data-initial-assistant-id', '42');
    warnSpy.mockRestore();
  });
});
