import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

// Import the unwrapped ChatWindow (before injectLazyLibs wraps it)
// We need to import it through the module that injectLazyLibs passes through
import ChatWindowWrapped from '@eeacms/volto-eea-chatbot/ChatBlock/chat/ChatWindow';
import { useChatController } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks';
import {
  getSharedChatSession,
  deserializeChatSession,
} from '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService';

import { trackEvent } from '@eeacms/volto-matomo/utils';

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService',
  () => ({
    getSharedChatSession: vi.fn(),
    deserializeChatSession: vi.fn(),
    copyShareLink: vi.fn().mockResolvedValue(true),
  }),
);

vi.mock('@plone/volto/helpers/Loadable', () => ({
  injectLazyLibs: (libs) => (Component) => (props) => (
    <Component {...props} rehypePrism={null} remarkGfm={null} />
  ),
}));

vi.mock('react-intl', () => ({
  useIntl: () => ({ formatMessage: ({ defaultMessage }) => defaultMessage }),
  defineMessages: (msgs) => msgs,
  FormattedMessage: ({ defaultMessage }) => <span>{defaultMessage}</span>,
}));

vi.mock('@eeacms/volto-matomo/utils', () => ({
  trackEvent: vi.fn(),
}));

const mockHistory = {
  push: vi.fn(),
  replace: vi.fn(),
  listen: vi.fn(() => vi.fn()),
};
vi.mock('react-router-dom', () => ({
  useHistory: () => mockHistory,
}));

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/hooks', () => ({
  useChatController: vi.fn(() => ({
    onSubmit: vi.fn(),
    onFetchRelatedQuestions: vi.fn(),
    messages: [],
    isStreaming: false,
    isFetchingRelatedQuestions: false,
    clearChat: vi.fn(),
    cancelStreaming: vi.fn(),
    setIsDeepResearchEnabled: vi.fn(),
    isDeepResearchEnabled: false,
    selectedToolIds: [],
    availableTools: [],
    toggleTool: vi.fn(),
    enableTool: vi.fn(),
    contextTruncated: false,
  })),
}));

const mockComposerProps = vi.hoisted(() => vi.fn());

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/components/AutoResizeTextarea',
  async () => {
    const { forwardRef } = await import('react');

    return {
      __esModule: true,
      default: forwardRef(
        (
          {
            placeholder,
            isStreaming,
            stopButton,
            onCancel,
            toolbarLeft,
            toolbarRight,
            sendLeading,
            canSubmit = true,
            onSubmit,
            value,
            onChange,
            availableTools,
            selectedToolIds,
            onEnableTool,
          },
          ref,
        ) => {
          mockComposerProps({
            availableTools,
            selectedToolIds,
            onEnableTool,
          });
          return (
            <div>
              <textarea
                ref={ref}
                data-testid="autoresize-textarea"
                placeholder={placeholder}
                value={value ?? ''}
                onChange={(e) => onChange?.(e.target.value)}
              />
              {sendLeading && (
                <div data-testid="mock-send-leading">{sendLeading}</div>
              )}
              <button
                type="button"
                aria-label="Send"
                disabled={!canSubmit}
                onClick={() => onSubmit?.({ message: 'typed question' })}
              />
              {toolbarLeft && (
                <div data-testid="mock-toolbar-left">{toolbarLeft}</div>
              )}
              {toolbarRight && (
                <div data-testid="mock-toolbar-right">{toolbarRight}</div>
              )}
              {stopButton === 'input' && isStreaming && (
                <button data-testid="mock-stop-button" onClick={onCancel}>
                  Stop
                </button>
              )}
              <button
                data-testid="mock-submit-button"
                onClick={() => onSubmit && onSubmit({ message: 'follow-up' })}
              >
                Submit
              </button>
            </div>
          );
        },
      ),
    };
  },
);

const emptyChatController = () => ({
  onSubmit: vi.fn(),
  onFetchRelatedQuestions: vi.fn(),
  messages: [],
  chatSessionId: null,
  isStreaming: false,
  isFetchingRelatedQuestions: false,
  clearChat: vi.fn(),
  resetChatSessionId: vi.fn(),
  loadChatSession: vi.fn(),
  cancelStreaming: vi.fn(),
  setIsDeepResearchEnabled: vi.fn(),
  isDeepResearchEnabled: false,
  selectedToolIds: [],
  availableTools: [],
  toggleTool: vi.fn(),
  enableTool: vi.fn(),
  contextTruncated: false,
});

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/components/EmptyState', () => ({
  __esModule: true,
  default: ({ onChoice }) => (
    <div data-testid="empty-state">
      <button onClick={() => onChoice('starter prompt')}>Starter</button>
    </div>
  ),
}));

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/components/QualityCheckToggle',
  () => ({
    __esModule: true,
    default: ({ enabled }) => (
      <div data-testid="quality-check-toggle" data-enabled={String(enabled)} />
    ),
  }),
);

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/components/Icon', () => ({
  __esModule: true,
  default: () => <span data-testid="svg-icon" />,
}));

vi.mock(
  '.',
  () => ({
    ChatMessage: ({ enableDownload, enableShare, chatSessionId }) => (
      <div
        data-testid="chat-message"
        data-enable-download={String(enableDownload)}
        data-enable-share={String(enableShare)}
        data-chat-session-id={chatSessionId ?? ''}
      />
    ),
  }),
  { virtual: true },
);

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/chat', () => ({
  ChatMessage: ({ enableDownload, enableShare, chatSessionId }) => (
    <div
      data-testid="chat-message"
      data-enable-download={String(enableDownload)}
      data-enable-share={String(enableShare)}
      data-chat-session-id={chatSessionId ?? ''}
    />
  ),
}));

const mockPersona = {
  id: 1,
  name: 'Test Assistant',
  description: 'A test assistant',
};

describe('ChatWindow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });
  });

  it('renders landing page with empty state by default', () => {
    render(<ChatWindowWrapped persona={mockPersona} />);
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
  });

  it('renders textarea with placeholder', () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        placeholderPrompt="Ask me anything"
      />,
    );
    expect(screen.getByTestId('autoresize-textarea')).toHaveAttribute(
      'placeholder',
      'Ask me anything',
    );
  });

  it('renders persona name when showAssistantTitle is true', () => {
    render(
      <ChatWindowWrapped persona={mockPersona} showAssistantTitle={true} />,
    );
    expect(screen.getByText('Test Assistant')).toBeInTheDocument();
  });

  it('renders persona description when showAssistantDescription is true', () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        showAssistantDescription={true}
      />,
    );
    expect(screen.getByText('A test assistant')).toBeInTheDocument();
  });

  it('does not render persona name when showAssistantTitle is false', () => {
    render(
      <ChatWindowWrapped persona={mockPersona} showAssistantTitle={false} />,
    );
    expect(screen.queryByText('Test Assistant')).not.toBeInTheDocument();
  });

  it('renders quality check toggle when qualityCheck is ondemand_toggle', () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        qualityCheck="ondemand_toggle"
      />,
    );
    expect(screen.getByTestId('quality-check-toggle')).toBeInTheDocument();
  });

  it('does not render quality check toggle when qualityCheck is disabled', () => {
    render(<ChatWindowWrapped persona={mockPersona} qualityCheck="disabled" />);
    expect(
      screen.queryByTestId('quality-check-toggle'),
    ).not.toBeInTheDocument();
  });

  it('shows deep research label when deepResearch is always_on', () => {
    render(
      <ChatWindowWrapped persona={mockPersona} deepResearch="always_on" />,
    );
    expect(screen.getByText('Deep research on')).toBeInTheDocument();
  });

  it('shows messages and clear button when messages exist', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [
        {
          messageId: 1,
          message: 'Hello',
          type: 'user',
          packets: [],
          files: [],
          toolCall: null,
          parentNodeId: null,
          nodeId: 1,
        },
      ],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    render(<ChatWindowWrapped persona={mockPersona} />);
    expect(
      screen.getByRole('button', { name: /start a new conversation/i }),
    ).toBeInTheDocument();
  });

  it('shows bottom EmptyState when starterPromptsPosition is bottom', () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        starterPromptsPosition="bottom"
      />,
    );
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
  });

  it('does not show top EmptyState when starterPromptsPosition is bottom', () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        starterPromptsPosition="bottom"
      />,
    );
    // empty state is shown bottom only (once)
    expect(screen.getAllByTestId('empty-state')).toHaveLength(1);
  });

  it('sets playwright block id when isPlaywrightTest is true', () => {
    const { container } = render(
      <ChatWindowWrapped
        persona={mockPersona}
        block_id="test-block-id"
        isPlaywrightTest={true}
      />,
    );
    const chatWindow = container.querySelector('.chat-window');
    expect(chatWindow).toHaveAttribute(
      'data-playwright-block-id',
      'test-block-id',
    );
  });

  it('calls onSubmit when starter prompt is clicked', () => {
    const mockOnSubmit = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    render(<ChatWindowWrapped persona={mockPersona} />);
    fireEvent.click(screen.getByText('Starter'));
    expect(mockOnSubmit).toHaveBeenCalledWith({ message: 'starter prompt' });
  });

  it('shows loading indicator when streaming without final message', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [
        {
          messageId: 1,
          message: 'Hello',
          type: 'user',
          packets: [],
          files: [],
          toolCall: null,
          parentNodeId: null,
          nodeId: 1,
          isFinalMessageComing: false,
        },
      ],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    const { container } = render(<ChatWindowWrapped persona={mockPersona} />);
    expect(container.querySelector('.loader')).toBeInTheDocument();
  });

  // Auto-submit from URL parameter tests
  it('initialQuery triggers auto-submit on mount', () => {
    const mockOnSubmit = vi.fn();
    const mockSetIsDeepResearchEnabled = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: mockSetIsDeepResearchEnabled,
      isDeepResearchEnabled: false,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
    });

    render(
      <ChatWindowWrapped persona={mockPersona} initialQuery="auto question" />,
    );

    expect(mockOnSubmit).toHaveBeenCalledWith({ message: 'auto question' });
  });

  it('initialDeepResearch sets deep research toggle state', () => {
    const mockOnSubmit = vi.fn();
    const mockSetIsDeepResearchEnabled = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: mockSetIsDeepResearchEnabled,
      isDeepResearchEnabled: false,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialQuery="test"
        initialDeepResearch="true"
      />,
    );

    expect(mockSetIsDeepResearchEnabled).toHaveBeenCalledWith(true);
  });

  it('URL is cleaned after auto-submit via history.replace', () => {
    const mockOnSubmit = vi.fn();
    const mockSetIsDeepResearchEnabled = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: mockSetIsDeepResearchEnabled,
      isDeepResearchEnabled: false,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
    });

    render(<ChatWindowWrapped persona={mockPersona} initialQuery="clean me" />);

    expect(mockHistory.replace).toHaveBeenCalledWith('/assistant-page');
  });

  it('no auto-submit if messages already exist', () => {
    const mockOnSubmit = vi.fn();
    const mockSetIsDeepResearchEnabled = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [
        {
          messageId: 1,
          message: 'Existing message',
          type: 'user',
          packets: [],
          files: [],
          toolCall: null,
          parentNodeId: null,
          nodeId: 1,
        },
      ],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: mockSetIsDeepResearchEnabled,
      isDeepResearchEnabled: false,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialQuery="should not submit"
      />,
    );

    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('no auto-submit if streaming is in progress', () => {
    const mockOnSubmit = vi.fn();
    const mockSetIsDeepResearchEnabled = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: mockSetIsDeepResearchEnabled,
      isDeepResearchEnabled: false,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialQuery="should not submit"
      />,
    );

    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('initialDeepResearch=false sets toggle to false', () => {
    const mockOnSubmit = vi.fn();
    const mockSetIsDeepResearchEnabled = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: mockOnSubmit,
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      setIsDeepResearchEnabled: mockSetIsDeepResearchEnabled,
      isDeepResearchEnabled: true,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialQuery="test"
        initialDeepResearch="false"
      />,
    );

    expect(mockSetIsDeepResearchEnabled).toHaveBeenCalledWith(false);
  });

  it('passes cancelStreaming to AutoResizeTextarea and triggers it when stopButton is input', () => {
    const mockCancel = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: mockCancel,
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    render(<ChatWindowWrapped persona={mockPersona} stopButton="input" />);
    const stopBtn = screen.getByTestId('mock-stop-button');
    expect(stopBtn).toBeInTheDocument();
    fireEvent.click(stopBtn);
    expect(mockCancel).toHaveBeenCalled();
  });

  it('renders floating stop button and triggers cancelStreaming when stopButton is floating', () => {
    const mockCancel = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: mockCancel,
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    const { container } = render(
      <ChatWindowWrapped persona={mockPersona} stopButton="floating" />,
    );
    const floatingBtn = container.querySelector('.floating-stop-btn');
    expect(floatingBtn).toBeInTheDocument();
    fireEvent.click(floatingBtn);
    expect(mockCancel).toHaveBeenCalled();
  });

  it('defaults to floating stop button when stopButton is not specified', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    const { container } = render(<ChatWindowWrapped persona={mockPersona} />);
    expect(container.querySelector('.floating-stop-btn')).toBeInTheDocument();
  });

  it('renders message loader stop button and triggers cancelStreaming when stopButton is message_loader', () => {
    const mockCancel = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [
        {
          message: 'Hello',
          messageId: 1,
          type: 'user',
          nodeId: 1,
          isFinalMessageComing: false,
          packets: [],
        },
      ],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: mockCancel,
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    const { container } = render(
      <ChatWindowWrapped persona={mockPersona} stopButton="message_loader" />,
    );
    const loaderBtn = container.querySelector('.message-loader-stop-btn');
    expect(loaderBtn).toBeInTheDocument();
    fireEvent.click(loaderBtn);
    expect(mockCancel).toHaveBeenCalled();
  });

  it('does not render stop buttons when stopButton is disabled', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: true,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
    });

    const { container } = render(
      <ChatWindowWrapped persona={mockPersona} stopButton="disabled" />,
    );
    expect(screen.queryByTestId('mock-stop-button')).not.toBeInTheDocument();
    expect(
      container.querySelector('.floating-stop-btn'),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector('.message-loader-stop-btn'),
    ).not.toBeInTheDocument();
  });

  describe('enableToolSelection gating', () => {
    const toolSelectionTools = [
      { id: 1, name: 'internal_search', display_name: 'Internal Search' },
      {
        id: 10,
        name: 'data',
        display_name: 'Data Connector',
        mcp_server_id: 1,
      },
    ];

    it.each([
      ['omitted', {}],
      ['false', { enableToolSelection: false }],
    ])(
      'hides McpToolSelector, omits composer tool props, and disables controller tool selection when enableToolSelection is %s',
      (_label, flagProp) => {
        const mockEnableTool = vi.fn();
        useChatController.mockReturnValue({
          ...emptyChatController(),
          selectedToolIds: [1],
          availableTools: toolSelectionTools,
          enableTool: mockEnableTool,
        });

        render(<ChatWindowWrapped persona={mockPersona} {...flagProp} />);
        expect(
          screen.queryByRole('button', { name: /Tools/i }),
        ).not.toBeInTheDocument();
        expect(mockComposerProps).toHaveBeenLastCalledWith({
          availableTools: undefined,
          selectedToolIds: undefined,
          onEnableTool: undefined,
        });
        expect(useChatController).toHaveBeenCalledWith(
          expect.objectContaining({ enableToolSelection: false }),
        );
      },
    );

    it('renders McpToolSelector, passes composer tool props, and enables controller tool selection when enableToolSelection is true', () => {
      const mockEnableTool = vi.fn();
      useChatController.mockReturnValue({
        ...emptyChatController(),
        selectedToolIds: [1],
        availableTools: toolSelectionTools,
        enableTool: mockEnableTool,
      });

      render(
        <ChatWindowWrapped persona={mockPersona} enableToolSelection={true} />,
      );
      expect(
        screen.getByRole('button', { name: /Tools/i }),
      ).toBeInTheDocument();
      expect(mockComposerProps).toHaveBeenLastCalledWith({
        availableTools: toolSelectionTools,
        selectedToolIds: [1],
        onEnableTool: mockEnableTool,
      });
      expect(useChatController).toHaveBeenCalledWith(
        expect.objectContaining({ enableToolSelection: true }),
      );
    });
  });

  it('defaults enableDownload and enableShare to false when omitted', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: [{ messageId: 1, type: 'assistant', message: 'Hello' }],
      chatSessionId: 'test-session-123',
    });

    render(<ChatWindowWrapped persona={mockPersona} />);
    const messageEl = screen.getByTestId('chat-message');
    expect(messageEl).toHaveAttribute('data-enable-download', 'false');
    expect(messageEl).toHaveAttribute('data-enable-share', 'false');
  });

  it('passes enableDownload and enableShare as true when explicitly enabled', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: [{ messageId: 1, type: 'assistant', message: 'Hello' }],
      chatSessionId: 'test-session-123',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableDownload={true}
        enableShare={true}
      />,
    );
    const messageEl = screen.getByTestId('chat-message');
    expect(messageEl).toHaveAttribute('data-enable-download', 'true');
    expect(messageEl).toHaveAttribute('data-enable-share', 'true');
  });

  it('honours legacy enableExport when enableDownload is omitted', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: [{ messageId: 1, type: 'assistant', message: 'Hello' }],
      chatSessionId: 'test-session-123',
    });

    render(<ChatWindowWrapped persona={mockPersona} enableExport={true} />);
    expect(screen.getByTestId('chat-message')).toHaveAttribute(
      'data-enable-download',
      'true',
    );
  });

  it('keeps explicit enableDownload=false winning over legacy enableExport=true', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: [{ messageId: 1, type: 'assistant', message: 'Hello' }],
      chatSessionId: 'test-session-123',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableDownload={false}
        enableExport={true}
      />,
    );
    expect(screen.getByTestId('chat-message')).toHaveAttribute(
      'data-enable-download',
      'false',
    );
  });

  it('loads shared session via initialChatSessionId even when enableShare is false', async () => {
    const mockLoadChatSession = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      loadChatSession: mockLoadChatSession,
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-off',
      messages: [{ message_id: 1, message: 'Shared while disabled' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared while disabled' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-off"
        enableShare={false}
      />,
    );

    expect(getSharedChatSession).toHaveBeenCalledWith('shared-uuid-off');
    await waitFor(() => {
      expect(mockLoadChatSession).toHaveBeenCalledWith('shared-uuid-off', [
        { messageId: 1, type: 'assistant', message: 'Shared while disabled' },
      ]);
    });
  });

  it('renders McpToolSelector when availableTools are present', () => {
    useChatController.mockReturnValueOnce({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [1],
      availableTools: [
        { id: 1, name: 'internal_search', display_name: 'Internal Search' },
        {
          id: 10,
          name: 'data',
          display_name: 'Data Connector',
          mcp_server_id: 1,
        },
      ],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    render(
      <ChatWindowWrapped persona={mockPersona} enableToolSelection={true} />,
    );
    expect(screen.getByRole('button', { name: /Tools/i })).toBeInTheDocument();
  });

  it('tracks MCP tool enabling and disabling when toggled', () => {
    const mockTools = [
      { id: 10, name: 'data_connector', display_name: 'EEA Data Connector' },
    ];
    const mockToggle = vi.fn();

    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      chatSessionId: null,
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      resetChatSessionId: vi.fn(),
      loadChatSession: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: mockTools,
      toggleTool: mockToggle,
      enableTool: vi.fn(),
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableToolSelection={true}
        enableMatomoTracking={true}
      />,
    );

    const trigger = screen.getByRole('button', { name: /tools/i });
    fireEvent.click(trigger);

    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);

    expect(mockToggle).toHaveBeenCalledWith(10);
    expect(trackEvent).toHaveBeenCalledWith({
      category: 'Chatbot - Test Assistant',
      action: 'MCP tool enabled',
      name: 'EEA Data Connector',
    });
  });

  it('passes enableDownload and chatSessionId to ChatMessage when messages exist', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [{ messageId: 1, type: 'assistant', message: 'Hello' }],
      chatSessionId: 'test-session-123',
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    render(<ChatWindowWrapped persona={mockPersona} enableDownload={true} />);
    const messageEl = screen.getByTestId('chat-message');
    expect(messageEl).toBeInTheDocument();
    expect(messageEl).toHaveAttribute('data-enable-download', 'true');
    expect(messageEl).toHaveAttribute(
      'data-chat-session-id',
      'test-session-123',
    );
  });

  it('does not render ChatExportDropdown in toolbarRight when enableDownload is false', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [{ messageId: 1, role: 'user', message: 'Hi' }],
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    render(<ChatWindowWrapped persona={mockPersona} enableDownload={false} />);
    expect(screen.getByTestId('chat-message')).toHaveAttribute(
      'data-enable-download',
      'false',
    );
    expect(
      screen.queryByRole('button', { name: /export/i }),
    ).not.toBeInTheDocument();
  });

  it('renders Start a new conversation button when messages exist', () => {
    const mockClearChat = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [
        {
          messageId: 1,
          message: 'Hello',
          type: 'user',
          packets: [],
          files: [],
          toolCall: null,
          parentNodeId: null,
          nodeId: 1,
        },
      ],
      chatSessionId: 'test-session-uuid-1234',
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: mockClearChat,
      resetChatSessionId: vi.fn(),
      loadChatSession: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    render(
      <ChatWindowWrapped persona={mockPersona} enableMatomoTracking={true} />,
    );
    const newChatBtn = screen.getByRole('button', {
      name: /start a new conversation/i,
    });
    expect(newChatBtn).toBeInTheDocument();

    fireEvent.click(newChatBtn);
    expect(mockClearChat).toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith({
      category: 'Chatbot - Test Assistant',
      action: 'Start new conversation',
      name: 'Top toolbar',
    });
  });

  it('loads shared session on mount via initialChatSessionId', async () => {
    const mockLoadChatSession = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      chatSessionId: null,
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      resetChatSessionId: vi.fn(),
      loadChatSession: mockLoadChatSession,
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-5678',
      messages: [{ message_id: 1, message: 'Shared' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-5678"
      />,
    );

    expect(getSharedChatSession).toHaveBeenCalledWith('shared-uuid-5678');
    await waitFor(() => {
      expect(mockLoadChatSession).toHaveBeenCalledWith('shared-uuid-5678', [
        { messageId: 1, type: 'assistant', message: 'Shared' },
      ]);
    });
  });

  it('renders shared conversation notice and input form to allow continuation in shared view', async () => {
    const mockClearChat = vi.fn();
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      chatSessionId: 'shared-uuid-5678',
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: mockClearChat,
      resetChatSessionId: vi.fn(),
      loadChatSession: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-5678',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-5678"
        enableMatomoTracking={true}
      />,
    );

    const banner = await screen.findByText(
      /you are viewing a shared conversation/i,
    );
    expect(banner).toBeInTheDocument();

    // Textarea form is accessible to allow continuing the conversation
    expect(screen.getByTestId('autoresize-textarea')).toBeInTheDocument();

    // Submitting follow-up triggers continuation tracking strictly on the first message
    const submitBtn = screen.getByTestId('mock-submit-button');
    fireEvent.click(submitBtn);

    expect(trackEvent).toHaveBeenCalledWith({
      category: 'Chatbot - Test Assistant',
      action: 'Shared conversation continued',
      name: 'shared-uuid-5678',
    });

    const continuationCalls = trackEvent.mock.calls.filter(
      (c) => c[0]?.action === 'Shared conversation continued',
    );
    expect(continuationCalls).toHaveLength(1);

    // Second message sent must NOT trigger continuation tracking again
    fireEvent.click(submitBtn);
    const continuationCallsAfterSecond = trackEvent.mock.calls.filter(
      (c) => c[0]?.action === 'Shared conversation continued',
    );
    expect(continuationCallsAfterSecond).toHaveLength(1);
  });

  it('renders loading state while shared session is loading and hides the composer', () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      chatSessionId: null,
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      resetChatSessionId: vi.fn(),
      loadChatSession: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    // Unresolved promise simulates in-flight fetch
    getSharedChatSession.mockReturnValueOnce(new Promise(() => {}));

    const { container } = render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="loading-uuid-1234"
      />,
    );

    expect(
      screen.getByText(/loading shared conversation/i),
    ).toBeInTheDocument();
    expect(container.querySelector('.shared-chat-spinner')).toBeInTheDocument();
    // Composer input should be hidden while loading
    expect(screen.queryByTestId('mock-textarea')).not.toBeInTheDocument();
    // The landing page must not paint before the shared session is resolved
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
  });

  it('does not render the bottom landing page while a shared session loads', () => {
    useChatController.mockReturnValue(emptyChatController());

    getSharedChatSession.mockReturnValueOnce(new Promise(() => {}));

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        starterPromptsPosition="bottom"
        initialChatSessionId="loading-uuid-5678"
      />,
    );

    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
  });

  it('does not render the landing page while an initial query is submitted', () => {
    const onSubmit = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      onSubmit,
    });

    render(
      <ChatWindowWrapped persona={mockPersona} initialQuery="air quality" />,
    );

    expect(onSubmit).toHaveBeenCalledWith({ message: 'air quality' });
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
  });

  it('restores the landing page when the shared session URL is left mid-load', () => {
    useChatController.mockReturnValue(emptyChatController());
    getSharedChatSession.mockReturnValue(new Promise(() => {}));

    const { rerender } = render(
      <ChatWindowWrapped persona={mockPersona} initialChatSessionId="uuid-1" />,
    );
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();

    rerender(<ChatWindowWrapped persona={mockPersona} />);

    expect(
      screen.queryByText(/loading shared conversation/i),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
  });

  it('keeps the landing page for a whitespace-only query', () => {
    useChatController.mockReturnValue(emptyChatController());

    // Blank queries are ignored by the controller, so the landing page stays
    render(<ChatWindowWrapped persona={mockPersona} initialQuery="   " />);

    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
  });

  it('renders error state when shared session fails to load', async () => {
    useChatController.mockReturnValue({
      onSubmit: vi.fn(),
      onFetchRelatedQuestions: vi.fn(),
      messages: [],
      chatSessionId: null,
      isStreaming: false,
      isFetchingRelatedQuestions: false,
      clearChat: vi.fn(),
      resetChatSessionId: vi.fn(),
      loadChatSession: vi.fn(),
      cancelStreaming: vi.fn(),
      setIsDeepResearchEnabled: vi.fn(),
      isDeepResearchEnabled: false,
      selectedToolIds: [],
      availableTools: [],
      toggleTool: vi.fn(),
      enableTool: vi.fn(),
    });

    getSharedChatSession.mockRejectedValueOnce(new Error('404 Not Found'));

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="invalid-uuid"
      />,
    );

    const errorMsg = await screen.findByText(
      /this shared conversation could not be found or is private/i,
    );
    expect(errorMsg).toBeInTheDocument();

    const newConvBtn = screen.getByRole('button', {
      name: /start a new conversation/i,
    });
    expect(newConvBtn).toBeInTheDocument();
  });

  it('renders context truncated notice only when contextTruncated is true', () => {
    const sampleMessages = [
      {
        messageId: 1,
        nodeId: 1,
        type: 'user',
        message: 'Hello',
        packets: [],
      },
    ];

    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: sampleMessages,
      contextTruncated: false,
    });

    const { rerender } = render(<ChatWindowWrapped persona={mockPersona} />);
    expect(
      screen.queryByText(/some earlier messages could not be carried over/i),
    ).not.toBeInTheDocument();

    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: sampleMessages,
      contextTruncated: true,
    });

    rerender(<ChatWindowWrapped persona={mockPersona} />);
    const notice = screen.getByText(
      /some earlier messages could not be carried over/i,
    );
    expect(notice).toBeInTheDocument();
    expect(notice.closest('.context-truncated-notice')).toBeInTheDocument();
  });

  it('forwards contextBudgetChars from block data to useChatController', () => {
    useChatController.mockClear();
    useChatController.mockReturnValue(emptyChatController());

    const { rerender } = render(
      <ChatWindowWrapped persona={mockPersona} contextBudgetChars={80000} />,
    );
    expect(useChatController).toHaveBeenCalledWith(
      expect.objectContaining({ contextBudgetChars: 80000 }),
    );

    useChatController.mockClear();
    rerender(<ChatWindowWrapped persona={mockPersona} />);
    expect(useChatController).toHaveBeenCalledWith(
      expect.objectContaining({ contextBudgetChars: undefined }),
    );
  });

  it('auto-submit removes only query and preserves other URL parameters', () => {
    const mockOnSubmit = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      onSubmit: mockOnSubmit,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
      search: '?assistant=7&query=air+quality&deepResearch=true',
    });

    render(
      <ChatWindowWrapped persona={mockPersona} initialQuery="air quality" />,
    );

    expect(mockOnSubmit).toHaveBeenCalledTimes(1);
    expect(mockOnSubmit).toHaveBeenCalledWith({ message: 'air quality' });
    expect(mockHistory.replace).toHaveBeenCalledWith(
      '/assistant-page?assistant=7&deepResearch=true',
    );
  });

  it('auto-submit with query alone replaces URL with bare pathname and no trailing question mark', () => {
    const mockOnSubmit = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      onSubmit: mockOnSubmit,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
      search: '?query=only+query',
    });

    render(
      <ChatWindowWrapped persona={mockPersona} initialQuery="only query" />,
    );

    expect(mockOnSubmit).toHaveBeenCalledTimes(1);
    expect(mockOnSubmit).toHaveBeenCalledWith({ message: 'only query' });
    expect(mockHistory.replace).toHaveBeenCalledWith('/assistant-page');
  });

  it('does not auto-submit when both chat session and query are present, leaves URL untouched, and seeds the textarea', async () => {
    const mockOnSubmit = vi.fn();
    const mockLoadChatSession = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      onSubmit: mockOnSubmit,
      loadChatSession: mockLoadChatSession,
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
      search: '?chat=shared-uuid-1&query=my+draft+question',
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-1',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-1"
        initialQuery="my draft question"
      />,
    );

    const textarea = await screen.findByTestId('autoresize-textarea');
    expect(textarea).toHaveValue('my draft question');
    expect(mockOnSubmit).not.toHaveBeenCalled();
    expect(mockHistory.replace).not.toHaveBeenCalled();
  });

  it('keeps the assistant parameter when a shared session is continued', async () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      chatSessionId: 'shared-uuid-1',
      loadChatSession: vi.fn(),
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
      search: '?assistant=7&chat=shared-uuid-1&query=draft',
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-1',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    const { rerender } = render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-1"
        initialQuery="draft"
      />,
    );

    await screen.findByTestId('autoresize-textarea');
    mockHistory.replace.mockClear();

    useChatController.mockReturnValue({
      ...emptyChatController(),
      chatSessionId: 'new-uuid-2',
      loadChatSession: vi.fn(),
    });

    rerender(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-1"
        initialQuery="draft"
      />,
    );

    await waitFor(() => {
      expect(mockHistory.replace).toHaveBeenCalledWith(
        '/assistant-page?assistant=7',
      );
    });
  });

  it('tells the reader when earlier messages could not be included', async () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      loadChatSession: vi.fn(),
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-1',
      persona_id: 25,
      partial: true,
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-1"
      />,
    );

    expect(
      await screen.findByText(/Some earlier messages could not be included/i),
    ).toBeInTheDocument();
  });

  it('adopts the persona recorded on a shared conversation when it loads', async () => {
    const onAdoptAssistant = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      loadChatSession: vi.fn(),
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-1',
      persona_id: 25,
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-1"
        onAdoptAssistant={onAdoptAssistant}
      />,
    );

    await waitFor(() => {
      expect(onAdoptAssistant).toHaveBeenCalledWith(25);
    });
  });

  it('neither refetches nor loses the shared session when onAdoptAssistant changes identity during loading', async () => {
    let resolveSession;
    const sessionPromise = new Promise((resolve) => {
      resolveSession = resolve;
    });
    const loadChatSession = vi.fn();
    const firstAdopt = vi.fn();
    const secondAdopt = vi.fn();

    useChatController.mockReturnValue({
      ...emptyChatController(),
      loadChatSession,
    });
    getSharedChatSession.mockClear();
    getSharedChatSession.mockReturnValueOnce(sessionPromise);
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    const { rerender } = render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-unstable"
        onAdoptAssistant={firstAdopt}
      />,
    );

    expect(getSharedChatSession).toHaveBeenCalledTimes(1);

    rerender(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-unstable"
        onAdoptAssistant={secondAdopt}
      />,
    );

    expect(getSharedChatSession).toHaveBeenCalledTimes(1);

    resolveSession({
      chat_session_id: 'shared-uuid-unstable',
      persona_id: 25,
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });

    await waitFor(() => {
      expect(loadChatSession).toHaveBeenCalledWith('shared-uuid-unstable', [
        { messageId: 1, type: 'assistant', message: 'Shared answer' },
      ]);
    });
    expect(secondAdopt).toHaveBeenCalledWith(25);
    expect(firstAdopt).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/you are viewing a shared conversation/i),
    ).toBeInTheDocument();
    expect(getSharedChatSession).toHaveBeenCalledTimes(1);
  });

  it('shows the assistant selector once two assistants are available and hands the choice back', () => {
    const onSelectAssistant = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      chatSessionId: 'session-1',
      messages: [
        {
          messageId: 1,
          message: 'Hello',
          type: 'user',
          packets: [],
          files: [],
          toolCall: null,
          parentNodeId: null,
          nodeId: 1,
        },
      ],
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        assistantOptions={[
          { id: '42', name: 'Default Assistant' },
          { id: '7', name: 'Green Guru' },
        ]}
        activeAssistantId="42"
        onSelectAssistant={onSelectAssistant}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Green Guru/ }));

    expect(onSelectAssistant).toHaveBeenCalledWith('7');
    expect(screen.getByTestId('autoresize-textarea')).toHaveFocus();
  });

  it('shows the selector on the landing state, before any message exists', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: [],
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        assistantOptions={[
          { id: '42', name: 'Default Assistant' },
          { id: '7', name: 'Green Guru' },
        ]}
        activeAssistantId="42"
      />,
    );

    expect(
      screen.getByRole('button', { name: /Change assistant/ }),
    ).toBeInTheDocument();
  });

  it('does not render the assistant selector in the editor preview', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      messages: [],
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        isEditMode
        assistantOptions={[
          { id: '42', name: 'Default Assistant' },
          { id: '7', name: 'Green Guru' },
        ]}
        activeAssistantId="42"
      />,
    );

    expect(
      screen.queryByRole('button', { name: /Change assistant/ }),
    ).not.toBeInTheDocument();
  });

  it('does not render the assistant selector when only one assistant is configured', () => {
    useChatController.mockReturnValue({
      ...emptyChatController(),
      chatSessionId: 'session-1',
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        assistantOptions={[{ id: '42', name: 'Default Assistant' }]}
        activeAssistantId="42"
      />,
    );

    expect(
      screen.queryByRole('button', { name: /Change assistant/ }),
    ).not.toBeInTheDocument();
  });

  it('blocks sending while the chosen assistant is still unresolved', () => {
    const mockOnSubmit = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      onSubmit: mockOnSubmit,
      chatSessionId: 'session-1',
      messages: [
        {
          messageId: 1,
          message: 'Hello',
          type: 'user',
          packets: [],
          files: [],
          toolCall: null,
          parentNodeId: null,
          nodeId: 1,
        },
      ],
    });

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        canSubmitForSelection={false}
        assistantOptions={[
          { id: '42', name: 'Default Assistant' },
          { id: '7', name: 'Green Guru' },
        ]}
        activeAssistantId="7"
      />,
    );

    expect(screen.getByRole('button', { name: /Send/ })).toBeDisabled();
    expect(mockOnSubmit).not.toHaveBeenCalled();
  });

  it('keeps the assistant parameter when a shared conversation is cleared', async () => {
    const mockClearChat = vi.fn();
    useChatController.mockReturnValue({
      ...emptyChatController(),
      clearChat: mockClearChat,
      chatSessionId: 'shared-uuid-1',
      loadChatSession: vi.fn(),
    });

    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/assistant-page',
      search: '?assistant=7&chat=shared-uuid-1&query=draft',
    });

    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-uuid-1',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        initialChatSessionId="shared-uuid-1"
        initialQuery="draft"
      />,
    );

    const newChatButton = await screen.findByLabelText(
      'Start a new conversation',
    );
    mockHistory.replace.mockClear();
    newChatButton.click();

    expect(mockClearChat).toHaveBeenCalled();
    expect(mockHistory.replace).toHaveBeenCalledWith(
      '/assistant-page?assistant=7',
    );
  });
});
