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
    assistantOptions,
    activeAssistantId,
  }) => (
    <div
      data-testid="chat-window"
      data-persona={persona?.id}
      data-edit-mode={String(isEditMode)}
      data-block-id={block_id}
      data-initial-query={initialQuery || ''}
      data-initial-deep-research={initialDeepResearch || ''}
      data-initial-chat-session-id={initialChatSessionId || ''}
      data-assistant-options={
        Array.isArray(assistantOptions)
          ? assistantOptions.map((option) => `${option.id}:${option.name}`).join(',')
          : ''
      }
      data-active-assistant-id={activeAssistantId || ''}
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
});
