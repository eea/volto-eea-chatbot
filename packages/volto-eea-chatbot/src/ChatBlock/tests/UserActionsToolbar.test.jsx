import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import renderer from 'react-test-renderer';
import {
  render,
  fireEvent,
  screen,
  waitFor,
  act,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { Provider } from 'react-intl-redux';
import UserActionsToolbar from '@eeacms/volto-eea-chatbot/ChatBlock/components/UserActionsToolbar';

import { trackEvent } from '@eeacms/volto-matomo/utils';
import { shareChatSession } from '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService';

vi.mock('@eeacms/volto-matomo/utils', () => ({ trackEvent: vi.fn() }));

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService',
  async () => {
    const actual = await vi.importActual(
      '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService',
    );
    return {
      ...actual,
      shareChatSession: vi.fn().mockResolvedValue({ ok: true, partial: false }),
    };
  },
);

const mockStore = configureStore();

// Mock clipboard API
Object.assign(navigator, {
  clipboard: {
    writeText: vi.fn().mockResolvedValue(undefined),
  },
});

describe('UserActionsToolbar', () => {
  let store;

  beforeEach(() => {
    store = mockStore({
      userSession: { token: '1234' },
      intl: { locale: 'en', messages: {} },
    });
    vi.clearAllMocks();
    navigator.clipboard.writeText.mockResolvedValue(undefined);
  });

  const renderComponent = (props) =>
    renderer.create(
      <Provider store={store}>
        <MemoryRouter>
          <UserActionsToolbar {...props} />
        </MemoryRouter>
      </Provider>,
    );

  const renderWithRTL = (props) =>
    render(
      <Provider store={store}>
        <MemoryRouter>
          <UserActionsToolbar {...props} />
        </MemoryRouter>
      </Provider>,
    );

  it('renders toolbar with copy button', () => {
    const props = {
      message: {
        messageId: 1,
        message: 'Test message content',
      },
      enableFeedback: false,
      enableDownload: true,
      enableShare: true,
    };

    const component = renderComponent(props);
    const json = component.toJSON();
    expect(json).toMatchSnapshot();
  });

  it('renders toolbar with feedback when enabled', () => {
    const props = {
      message: {
        messageId: 1,
        message: 'Test message content',
      },
      enableFeedback: true,
      feedbackReasons: ['Incorrect', 'Unhelpful'],
      enableDownload: true,
      enableShare: true,
    };

    const component = renderComponent(props);
    const json = component.toJSON();
    expect(json).toMatchSnapshot();
  });

  it('renders with custom className', () => {
    const props = {
      message: {
        messageId: 1,
        message: 'Test message content',
      },
      className: 'custom-toolbar',
      enableFeedback: false,
      enableDownload: true,
      enableShare: true,
    };

    const component = renderComponent(props);
    const json = component.toJSON();
    expect(json).toMatchSnapshot();
  });

  it('copies message to clipboard when copy button is clicked', async () => {
    const props = {
      message: {
        messageId: 1,
        message: 'Test message to copy',
      },
      enableFeedback: false,
    };

    renderWithRTL(props);

    const copyButton = screen.getByRole('button', { name: /copy/i });
    fireEvent.click(copyButton);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      'Test message to copy',
    );
    await waitFor(() => expect(copyButton).toBeDisabled());
  });

  it.each([
    [undefined, undefined, 'Chatbot'],
    [{ name: 'Environment' }, undefined, 'Chatbot - Environment'],
    [{ name: 'Search Assist' }, 'Search - AI summary', 'Search - AI summary'],
  ])(
    'tracks successful copy in the correct context (%j, %s)',
    async (persona, matomoCategory, category) => {
      let resolveCopy;
      navigator.clipboard.writeText.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveCopy = resolve;
        }),
      );
      renderWithRTL({
        message: { messageId: 1, message: 'Private generated text' },
        enableMatomoTracking: true,
        persona,
        matomoCategory,
      });

      const button = screen.getByRole('button', { name: /copy/i });
      act(() => {
        button.click();
        button.click();
        button.click();
      });
      expect(trackEvent).not.toHaveBeenCalled();
      expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);

      await act(async () => resolveCopy());
      expect(trackEvent).toHaveBeenCalledTimes(1);
      expect(trackEvent).toHaveBeenCalledWith({
        category,
        action: 'Response copied',
      });
      expect(button).toBeDisabled();
    },
  );

  it('honours tracking opt-out while a clipboard write is pending', async () => {
    let resolveCopy;
    navigator.clipboard.writeText.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCopy = resolve;
      }),
    );
    const props = {
      message: { message: 'Private text' },
      enableMatomoTracking: true,
    };
    const { rerender } = renderWithRTL(props);
    fireEvent.click(screen.getByRole('button', { name: /copy/i }));
    rerender(
      <Provider store={store}>
        <MemoryRouter>
          <UserActionsToolbar {...props} enableMatomoTracking={false} />
        </MemoryRouter>
      </Provider>,
    );
    await act(async () => resolveCopy());
    expect(screen.getByRole('button', { name: /copy/i })).toBeDisabled();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('does not track failed clipboard writes', async () => {
    navigator.clipboard.writeText.mockRejectedValueOnce(new Error('Denied'));
    renderWithRTL({
      message: { message: 'Private text' },
      enableMatomoTracking: true,
    });
    fireEvent.click(screen.getByRole('button', { name: /copy/i }));
    await act(async () => {});
    expect(trackEvent).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /copy/i })).toBeEnabled();
  });

  it('does not track successful copies when tracking is disabled', async () => {
    renderWithRTL({
      message: { message: 'Private text' },
      enableMatomoTracking: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /copy/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /copy/i })).toBeDisabled(),
    );
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('handles empty message gracefully', () => {
    const props = {
      message: {
        messageId: 1,
        message: '',
      },
      enableFeedback: false,
      enableDownload: true,
      enableShare: true,
    };

    const component = renderComponent(props);
    const json = component.toJSON();
    expect(json).toMatchSnapshot();
  });

  it('handles undefined message gracefully', () => {
    const props = {
      message: null,
      enableFeedback: false,
    };

    const component = renderComponent(props);
    const json = component.toJSON();
    expect(json).toMatchSnapshot();
  });

  it('does not keep a share notice on a message that is no longer the last answer', async () => {
    shareChatSession.mockResolvedValueOnce({ ok: true, partial: true });

    const props = {
      message: { messageId: 1, message: 'First answer' },
      chatSessionId: 'session-uuid-partial',
      enableShare: true,
    };

    const { rerender } = renderWithRTL(props);
    fireEvent.click(
      screen.getByRole('button', { name: /share conversation/i }),
    );
    expect(
      await screen.findByText(/could not be included in the shared link/i),
    ).toBeInTheDocument();

    rerender(
      <Provider store={store}>
        <MemoryRouter>
          <UserActionsToolbar
            {...props}
            allMessages={[
              { messageId: 1, type: 'assistant', message: 'First answer' },
              { messageId: 2, type: 'assistant', message: 'Second answer' },
            ]}
          />
        </MemoryRouter>
      </Provider>,
    );

    expect(
      screen.queryByText(/could not be included in the shared link/i),
    ).not.toBeInTheDocument();
  });

  it('tells the sharer when the link could not include the whole conversation', async () => {
    shareChatSession.mockResolvedValueOnce({ ok: true, partial: true });

    renderWithRTL({
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-partial',
      enableShare: true,
    });

    fireEvent.click(
      screen.getByRole('button', { name: /share conversation/i }),
    );

    expect(
      await screen.findByText(/could not be included in the shared link/i),
    ).toBeInTheDocument();
  });

  it('tells the visitor sharing is unavailable on 403 without copying or tracking', async () => {
    shareChatSession.mockResolvedValueOnce({
      ok: false,
      partial: false,
      unavailable: true,
    });
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState');
    const hrefBefore = window.location.href;

    renderWithRTL({
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-403',
      enableShare: true,
      enableMatomoTracking: true,
    });

    fireEvent.click(
      screen.getByRole('button', { name: /share conversation/i }),
    );

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Sharing is not available on this site.');
    expect(notice).toHaveClass('share-partial-notice');
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalled();
    expect(replaceStateSpy).not.toHaveBeenCalled();
    expect(window.location.href).toBe(hrefBefore);
    replaceStateSpy.mockRestore();
  });

  it('clears the sharing-unavailable notice when the conversation changes', async () => {
    shareChatSession.mockResolvedValueOnce({
      ok: false,
      partial: false,
      unavailable: true,
    });

    const props = {
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-403',
      enableShare: true,
    };
    const { rerender } = renderWithRTL(props);
    fireEvent.click(
      screen.getByRole('button', { name: /share conversation/i }),
    );
    expect(
      await screen.findByText('Sharing is not available on this site.'),
    ).toBeInTheDocument();

    rerender(
      <Provider store={store}>
        <MemoryRouter>
          <UserActionsToolbar {...props} chatSessionId="session-uuid-next" />
        </MemoryRouter>
      </Provider>,
    );

    expect(
      screen.queryByText('Sharing is not available on this site.'),
    ).not.toBeInTheDocument();
  });

  it('keeps other share failures silent', async () => {
    shareChatSession.mockResolvedValueOnce({ ok: false, partial: false });

    renderWithRTL({
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-500',
      enableShare: true,
    });

    fireEvent.click(
      screen.getByRole('button', { name: /share conversation/i }),
    );
    await waitFor(() => expect(shareChatSession).toHaveBeenCalled());

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it.each([
    ['success', { ok: true, partial: false }],
    ['403', { ok: false, partial: false, unavailable: true }],
  ])(
    'ignores a share result that arrives after the conversation changed (%s)',
    async (_label, result) => {
      let resolveShare;
      shareChatSession.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveShare = resolve;
        }),
      );
      const replaceStateSpy = vi.spyOn(window.history, 'replaceState');
      const props = {
        message: { messageId: 1, message: 'Test message' },
        chatSessionId: 'session-uuid-old',
        enableShare: true,
        enableMatomoTracking: true,
      };
      const { rerender } = renderWithRTL(props);
      fireEvent.click(
        screen.getByRole('button', { name: /share conversation/i }),
      );

      rerender(
        <Provider store={store}>
          <MemoryRouter>
            <UserActionsToolbar {...props} chatSessionId="session-uuid-new" />
          </MemoryRouter>
        </Provider>,
      );

      await act(async () => resolveShare(result));

      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
      expect(trackEvent).not.toHaveBeenCalled();
      expect(replaceStateSpy).not.toHaveBeenCalled();
      replaceStateSpy.mockRestore();
    },
  );

  it('clears the sharing-unavailable notice after a later successful share on the same toolbar', async () => {
    shareChatSession
      .mockResolvedValueOnce({ ok: false, partial: false, unavailable: true })
      .mockResolvedValueOnce({ ok: true, partial: false });

    renderWithRTL({
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-retry',
      enableShare: true,
    });

    const shareButton = screen.getByRole('button', {
      name: /share conversation/i,
    });
    fireEvent.click(shareButton);
    expect(
      await screen.findByText('Sharing is not available on this site.'),
    ).toBeInTheDocument();

    fireEvent.click(shareButton);
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('?chat=session-uuid-retry'),
      ),
    );
    expect(
      screen.queryByText('Sharing is not available on this site.'),
    ).not.toBeInTheDocument();
  });

  it('renders Share button when chatSessionId is provided and copies link on click', async () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-1234',
      enableMatomoTracking: true,
      enableShare: true,
    };

    renderWithRTL(props);

    const shareButton = screen.getByRole('button', {
      name: /share conversation/i,
    });
    expect(shareButton).toBeInTheDocument();

    fireEvent.click(shareButton);

    await waitFor(() => {
      expect(shareChatSession).toHaveBeenCalledWith('session-uuid-1234');
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining('?chat=session-uuid-1234'),
      );
    });

    expect(trackEvent).toHaveBeenCalledWith({
      category: 'Chatbot',
      action: 'Conversation shared',
    });
  });

  it('triggers shareChatSession only once when clicking share multiple times', async () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-1234',
      enableShare: true,
    };

    renderWithRTL(props);

    const shareButton = screen.getByRole('button', {
      name: /share conversation/i,
    });

    // First click
    fireEvent.click(shareButton);
    await waitFor(() => {
      expect(shareChatSession).toHaveBeenCalledTimes(1);
    });

    // Second click on the same toolbar should not call shareChatSession again
    fireEvent.click(shareButton);
    expect(shareChatSession).toHaveBeenCalledTimes(1);
  });

  it('does not render Share button when chatSessionId is not provided', () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: null,
      enableShare: true,
    };

    renderWithRTL(props);

    expect(
      screen.queryByRole('button', { name: /share conversation/i }),
    ).not.toBeInTheDocument();
  });

  it('does not render Share button when enableShare is omitted', () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-1234',
    };

    renderWithRTL(props);

    expect(
      screen.queryByRole('button', { name: /share conversation/i }),
    ).not.toBeInTheDocument();
  });

  it('does not render Share button when enableShare is false', () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
      chatSessionId: 'session-uuid-1234',
      enableShare: false,
    };

    renderWithRTL(props);

    expect(
      screen.queryByRole('button', { name: /share conversation/i }),
    ).not.toBeInTheDocument();
  });

  it('does not render Download button when enableDownload is omitted', () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
    };

    renderWithRTL(props);

    expect(
      screen.queryByRole('button', { name: /export conversation/i }),
    ).not.toBeInTheDocument();
  });

  it('does not render feedback buttons when enableFeedback is omitted', () => {
    renderWithRTL({
      message: { messageId: 1, message: 'Test message' },
    });

    expect(
      screen.queryByRole('button', { name: /^like$/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^dislike$/i }),
    ).not.toBeInTheDocument();
  });

  it('renders Download button when enableDownload is true', () => {
    const props = {
      message: { messageId: 1, message: 'Test message' },
      enableDownload: true,
    };

    renderWithRTL(props);

    expect(
      screen.getByRole('button', { name: /export conversation/i }),
    ).toBeInTheDocument();
  });

  it('renders Start a new conversation pill button when onNewChat is provided', () => {
    const mockNewChat = vi.fn();
    const props = {
      message: { messageId: 1, message: 'Test message' },
      onNewChat: mockNewChat,
      enableMatomoTracking: true,
    };

    renderWithRTL(props);

    const newChatBtn = screen.getByRole('button', {
      name: /start a new conversation/i,
    });
    expect(newChatBtn).toBeInTheDocument();

    fireEvent.click(newChatBtn);
    expect(mockNewChat).toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith({
      category: 'Chatbot',
      action: 'Start new conversation',
      name: 'Message actions',
    });
  });

  describe('conversation-level action placement', () => {
    const conversation = [
      { messageId: 1, nodeId: 1, type: 'user', message: 'Question one' },
      { messageId: 2, nodeId: 2, type: 'assistant', message: 'Answer one' },
      { messageId: 3, nodeId: 3, type: 'user', message: 'Question two' },
      { messageId: 4, nodeId: 4, type: 'assistant', message: 'Answer two' },
      { messageId: 5, nodeId: 5, type: 'user', message: 'Question three' },
      { messageId: 6, nodeId: 6, type: 'assistant', message: 'Answer three' },
    ];

    const renderForMessage = (message) =>
      renderWithRTL({
        message,
        allMessages: conversation,
        chatSessionId: 'session-uuid-1234',
        onNewChat: vi.fn(),
        enableFeedback: true,
        enableDownload: true,
        enableShare: true,
      });

    const expectNoConversationActions = () => {
      expect(
        screen.queryByRole('button', { name: /start a new conversation/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /share conversation/i }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /export conversation/i }),
      ).not.toBeInTheDocument();
    };

    const expectConversationActions = () => {
      expect(
        screen.getByRole('button', { name: /start a new conversation/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /share conversation/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /export conversation/i }),
      ).toBeInTheDocument();
    };

    it('hides every conversation-level action on the first answer', () => {
      renderForMessage(conversation[1]);
      expectNoConversationActions();
    });

    it('hides every conversation-level action on middle answers', () => {
      renderForMessage(conversation[3]);
      expectNoConversationActions();
    });

    it('keeps copy and feedback on non-last answers', () => {
      renderForMessage(conversation[3]);

      expect(
        screen.getByRole('button', { name: /^copy$/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /^like$/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /^dislike$/i }),
      ).toBeInTheDocument();
      expectNoConversationActions();
    });

    it('shows share, export and the new conversation button on the last answer', () => {
      renderForMessage(conversation[5]);
      expectConversationActions();
    });

    it('shows conversation actions when the answer is the only one', () => {
      const singleTurn = [
        { messageId: 1, nodeId: 1, type: 'user', message: 'Question' },
        { messageId: 2, nodeId: 2, type: 'assistant', message: 'Answer' },
      ];

      renderWithRTL({
        message: singleTurn[1],
        allMessages: singleTurn,
        chatSessionId: 'session-uuid-1234',
        onNewChat: vi.fn(),
        enableDownload: true,
        enableShare: true,
      });

      expectConversationActions();
    });

    it('matches the last answer by identity when the message object is cloned', () => {
      const allMessages = [
        { messageId: 1, nodeId: 1, type: 'user', message: 'Question' },
        { messageId: 2, nodeId: 2, type: 'assistant', message: 'Answer one' },
        { messageId: 3, nodeId: 3, type: 'user', message: 'Follow up' },
        {
          messageId: null,
          nodeId: 4,
          type: 'assistant',
          message: 'Answer two',
        },
      ];

      renderWithRTL({
        message: { ...allMessages[3] },
        allMessages,
        chatSessionId: 'session-uuid-1234',
        onNewChat: vi.fn(),
        enableDownload: true,
        enableShare: true,
      });

      expectConversationActions();
    });
  });
});
