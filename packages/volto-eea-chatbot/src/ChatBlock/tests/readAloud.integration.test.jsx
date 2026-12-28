import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';

import ChatWindowWrapped from '@eeacms/volto-eea-chatbot/ChatBlock/chat/ChatWindow';
import UserActionsToolbar from '@eeacms/volto-eea-chatbot/ChatBlock/components/UserActionsToolbar';
import { useChatController } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks';
import { readAloudPlayer } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudPlayer';
import {
  installFakeSpeechSynthesis,
  makeVoice,
} from './helpers/fakeSpeechSynthesis';

vi.mock('@plone/volto/helpers/Loadable', () => ({
  injectLazyLibs: () => (Component) => (props) => (
    <Component {...props} rehypePrism={null} remarkGfm={null} />
  ),
}));

vi.mock('react-intl', () => ({
  useIntl: () => ({
    locale: 'en-GB',
    formatMessage: ({ defaultMessage }) => defaultMessage,
  }),
  defineMessages: (msgs) => msgs,
  FormattedMessage: ({ defaultMessage }) => <span>{defaultMessage}</span>,
}));

vi.mock('@eeacms/volto-matomo/utils', () => ({ trackEvent: vi.fn() }));

let historyListeners = [];
const mockHistory = {
  push: vi.fn((path) => {
    historyListeners.forEach((fn) => fn({ pathname: path }, 'PUSH'));
  }),
  replace: vi.fn(),
  listen: vi.fn((fn) => {
    historyListeners.push(fn);
    return () => {
      historyListeners = historyListeners.filter((item) => item !== fn);
    };
  }),
};
vi.mock('react-router-dom', () => ({ useHistory: () => mockHistory }));

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService',
  () => ({
    getSharedChatSession: vi.fn(),
    deserializeChatSession: vi.fn(),
    copyShareLink: vi.fn().mockResolvedValue(true),
    shareChatSession: vi.fn().mockResolvedValue({ ok: true, partial: false }),
  }),
);

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/hooks', () => ({
  useChatController: vi.fn(),
}));

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/chat', () => ({
  ChatMessage: ({ message, isLoading, isLastMessage, enableReadAloud }) => {
    const isAnswerStreaming = Boolean(isLoading) && Boolean(isLastMessage);
    if (message.type !== 'assistant') {
      return (
        <div data-testid={`user-msg-${message.messageId}`}>
          {message.message}
        </div>
      );
    }
    return (
      <div data-testid={`ai-msg-${message.messageId}`}>
        <p>{message.message}</p>
        {!isAnswerStreaming && (
          <UserActionsToolbar
            message={message}
            enableReadAloud={enableReadAloud}
            enableFeedback={false}
          />
        )}
      </div>
    );
  },
}));

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/components/EmptyState', () => ({
  __esModule: true,
  default: () => <div data-testid="empty-state" />,
}));

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/components/AssistantSelector',
  () => ({
    __esModule: true,
    default: ({ onSelect }) => (
      <button
        type="button"
        data-testid="assistant-selector"
        onClick={() => onSelect?.('2')}
      >
        Switch assistant
      </button>
    ),
  }),
);

class FakeRecognition {
  static instances = [];
  static available = vi.fn(async () => 'available');
  static install = vi.fn(async () => true);
  lang = '';
  continuous = false;
  interimResults = false;
  onstart = null;
  onend = null;
  onresult = null;
  onerror = null;
  start = vi.fn(() => this.onstart?.());
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn(() => this.onend?.());

  constructor() {
    FakeRecognition.instances.push(this);
  }

  emitResult(transcript, isFinal = true) {
    this.onresult?.({
      resultIndex: 0,
      results: [Object.assign([{ transcript }], { isFinal })],
    });
  }
}
Object.defineProperty(FakeRecognition.prototype, 'processLocally', {
  value: false,
  writable: true,
});

const mockPersona = { id: 1, name: 'Environment', description: 'EEA' };

const twoTurnConversation = [
  { messageId: 1, nodeId: 1, type: 'user', message: 'Question one' },
  {
    messageId: 2,
    nodeId: 2,
    type: 'assistant',
    message: 'First answer sentence one. First answer sentence two.',
  },
  { messageId: 3, nodeId: 3, type: 'user', message: 'Question two' },
  {
    messageId: 4,
    nodeId: 4,
    type: 'assistant',
    message: 'Second answer sentence one.',
  },
];

const chatController = (overrides = {}) => ({
  onSubmit: vi.fn().mockResolvedValue(true),
  onFetchRelatedQuestions: vi.fn(),
  messages: twoTurnConversation,
  chatSessionId: 'session-1',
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
  ...overrides,
});

describe('Read aloud integration', () => {
  const localEn = makeVoice({
    name: 'Daniel',
    lang: 'en-GB',
    localService: true,
  });

  let fake;

  beforeEach(() => {
    vi.clearAllMocks();
    historyListeners = [];
    FakeRecognition.instances = [];
    FakeRecognition.available = vi.fn(async () => 'available');
    FakeRecognition.install = vi.fn(async () => true);
    readAloudPlayer.stop();
    fake = installFakeSpeechSynthesis([localEn]);
    delete window.LanguageDetector;
    window.SpeechRecognition = FakeRecognition;
    window.isSecureContext = true;
    useChatController.mockReturnValue(chatController());
  });

  afterEach(() => {
    cleanup();
    readAloudPlayer.stop();
    fake.restore();
    delete window.SpeechRecognition;
    delete window.LanguageDetector;
    vi.useRealTimers();
  });

  it('never touches speechSynthesis or LanguageDetector and shows no button when enableReadAloud is omitted or false', () => {
    const availability = vi.fn(async () => 'available');
    window.LanguageDetector = { availability, create: vi.fn() };

    const { rerender } = render(<ChatWindowWrapped persona={mockPersona} />);

    expect(
      screen.queryByRole('button', { name: 'Read aloud' }),
    ).not.toBeInTheDocument();
    expect(fake.getVoicesSpy).not.toHaveBeenCalled();
    expect(fake.speakSpy).not.toHaveBeenCalled();
    expect(fake.cancelSpy).not.toHaveBeenCalled();
    expect(availability).not.toHaveBeenCalled();

    rerender(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={false} />,
    );
    expect(
      screen.queryByRole('button', { name: 'Read aloud' }),
    ).not.toBeInTheDocument();
    expect(fake.getVoicesSpy).not.toHaveBeenCalled();
    expect(availability).not.toHaveBeenCalled();
  });

  it('places Read aloud right after Copy on every finished answer (not only the last), never while streaming, never autoplaying', () => {
    useChatController.mockReturnValue(chatController({ isStreaming: true }));

    const { rerender } = render(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
    );

    // First finished answer has Read aloud; streaming last answer does not.
    expect(screen.getAllByRole('button', { name: 'Read aloud' })).toHaveLength(
      1,
    );
    expect(fake.speakSpy).not.toHaveBeenCalled();

    // Once streaming finishes, BOTH answers have Read aloud right after Copy.
    useChatController.mockReturnValue(chatController({ isStreaming: false }));
    rerender(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
    );

    const readButtons = screen.getAllByRole('button', { name: 'Read aloud' });
    expect(readButtons).toHaveLength(2);
    expect(fake.speakSpy).not.toHaveBeenCalled();

    for (const readBtn of readButtons) {
      const toolbarLeft = readBtn.closest('.message-actions-left');
      const copyBtn = toolbarLeft.querySelector('.chat-copy-btn');
      const children = Array.from(toolbarLeft.children);
      expect(children.indexOf(readBtn)).toBe(children.indexOf(copyBtn) + 1);
    }
  });

  it('starting a second answer stops the first', () => {
    vi.useFakeTimers();
    render(<ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />);

    const [firstBtn, secondBtn] = screen.getAllByRole('button', {
      name: 'Read aloud',
    });

    fireEvent.click(firstBtn);
    expect(fake.spoken[0].text).toBe('First answer sentence one.');
    const firstActiveId = readAloudPlayer.getSnapshot().activeId;
    expect(firstActiveId).toBeTruthy();

    fireEvent.click(secondBtn);
    act(() => {
      vi.advanceTimersByTime(60);
    });

    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[1].text).toBe('Second answer sentence one.');
    expect(readAloudPlayer.getSnapshot().activeId).not.toBe(firstActiveId);
    expect(
      screen.getAllByRole('button', { name: 'Stop reading' }),
    ).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Read aloud' })).toHaveLength(
      1,
    );
  });

  it('stops playback on sending a question', async () => {
    render(<ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    const input = screen.getByPlaceholderText('Ask follow-up...');
    fireEvent.change(input, { target: { value: 'New question' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    });
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback on starting a new conversation', () => {
    render(<ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    fireEvent.click(
      screen.getByRole('button', { name: 'Start a new conversation' }),
    );

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback on assistant switch', () => {
    const onSelectAssistant = vi.fn();
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableReadAloud={true}
        assistantOptions={[
          { id: '1', name: 'One' },
          { id: '2', name: 'Two' },
        ]}
        activeAssistantId="1"
        onSelectAssistant={onSelectAssistant}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    fireEvent.click(screen.getByTestId('assistant-selector'));

    expect(onSelectAssistant).toHaveBeenCalledWith('2');
    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback when streaming starts', () => {
    const { rerender } = render(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    useChatController.mockReturnValue(chatController({ isStreaming: true }));
    rerender(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
    );

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback when persona changes outside the assistant selector', () => {
    const { rerender } = render(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    rerender(
      <ChatWindowWrapped
        persona={{ id: 2, name: 'Water', description: 'EEA' }}
        enableReadAloud={true}
      />,
    );

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback on starting voice input', async () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableReadAloud={true}
        enableSpeechInput={true}
      />,
    );

    const micBtn = await screen.findByRole('button', {
      name: 'Start voice input',
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    fireEvent.click(micBtn);

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('aborts open voice input when read aloud starts, keeping the existing draft text', async () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableReadAloud={true}
        enableSpeechInput={true}
      />,
    );

    const input = screen.getByPlaceholderText('Ask follow-up...');
    fireEvent.change(input, { target: { value: 'Existing note' } });

    const micBtn = await screen.findByRole('button', {
      name: 'Start voice input',
    });
    fireEvent.click(micBtn);

    await waitFor(() => expect(FakeRecognition.instances).toHaveLength(1));
    const recognition = FakeRecognition.instances[0];
    act(() => {
      recognition.emitResult('dictated words', true);
    });
    expect(input).toHaveValue('Existing note dictated words');
    expect(
      screen.getByRole('button', { name: 'Stop voice input' }),
    ).toBeInTheDocument();

    // Starting read aloud must abort the active microphone and keep the draft
    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);

    expect(recognition.abort).toHaveBeenCalledTimes(1);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');
    expect(
      screen.getByRole('button', { name: 'Start voice input' }),
    ).toBeInTheDocument();
    expect(input).toHaveValue('Existing note dictated words');
  });

  it('aborts preparing voice input when read aloud starts, keeping the existing draft text', async () => {
    let resolveInstall;
    FakeRecognition.available = vi.fn(async () => 'downloadable');
    FakeRecognition.install = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveInstall = resolve;
        }),
    );

    render(
      <ChatWindowWrapped
        persona={mockPersona}
        enableReadAloud={true}
        enableSpeechInput={true}
      />,
    );

    const input = screen.getByPlaceholderText('Ask follow-up...');
    fireEvent.change(input, { target: { value: 'Draft before install' } });

    const micBtn = await screen.findByRole('button', {
      name: 'Start voice input',
    });
    fireEvent.click(micBtn);

    await screen.findByRole('button', { name: 'Preparing voice input' });

    // Starting read aloud cancels the preparing state
    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);

    expect(readAloudPlayer.getSnapshot().status).toBe('playing');
    expect(
      screen.getByRole('button', { name: 'Start voice input' }),
    ).toBeInTheDocument();
    expect(input).toHaveValue('Draft before install');

    // Finishing install afterwards must NOT start recording over read aloud
    FakeRecognition.available = vi.fn(async () => 'available');
    await act(async () => {
      resolveInstall(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(input).toHaveValue('Draft before install');
  });

  it('stops playback on unmount', () => {
    const { unmount } = render(
      <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    unmount();

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback on route change', () => {
    render(<ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    act(() => {
      mockHistory.push('/other-page');
    });

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('stops playback on pagehide', () => {
    render(<ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(readAloudPlayer.getSnapshot().status).toBe('playing');

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(readAloudPlayer.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('returns control to idle on utterance error', async () => {
    vi.useFakeTimers();
    render(<ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
    expect(
      screen.getByRole('button', { name: 'Stop reading' }),
    ).toBeInTheDocument();

    await act(async () => {
      const fail = fake.failCurrent('synthesis-failed');
      vi.advanceTimersByTime(0);
      await fail;
    });

    expect(
      screen.queryByRole('button', { name: 'Stop reading' }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Read aloud' })).toHaveLength(
      2,
    );
  });

  describe('early LanguageDetector preparation on submit (Q33)', () => {
    it('prepares LanguageDetector on submit, prepares only once for two questions, and reuses the same instance on Read aloud click', async () => {
      const detect = vi.fn(async () => [
        { detectedLanguage: 'en', confidence: 0.95 },
      ]);
      const create = vi.fn(async () => ({ detect }));
      const availability = vi.fn(async () => 'downloadable');
      window.LanguageDetector = { availability, create };

      const controller = chatController();
      useChatController.mockReturnValue(controller);

      render(
        <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
      );

      // Submit question 1
      const input = screen.getByPlaceholderText('Ask follow-up...');
      fireEvent.change(input, { target: { value: 'Question one' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      expect(availability).toHaveBeenCalledTimes(1);
      expect(controller.onSubmit).toHaveBeenCalledWith({
        message: 'Question one',
      });

      // Submit question 2 -> must NOT call availability() or create() again
      fireEvent.change(input, { target: { value: 'Question two' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(controller.onSubmit).toHaveBeenCalledTimes(2));
      expect(availability).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);

      // Clicking Read aloud reuses the exact same detector instance
      fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
      await waitFor(() => expect(fake.speakSpy).toHaveBeenCalledTimes(1));
      expect(detect).toHaveBeenCalledTimes(1);
      expect(availability).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('does not touch LanguageDetector on submit when setting is off, in edit mode, or only remote voices exist', async () => {
      const availability = vi.fn(async () => 'available');
      const create = vi.fn(async () => ({ detect: vi.fn() }));
      window.LanguageDetector = { availability, create };

      // Case 1: setting off
      const { rerender } = render(
        <ChatWindowWrapped persona={mockPersona} enableReadAloud={false} />,
      );
      const input = screen.getByPlaceholderText('Ask follow-up...');
      fireEvent.change(input, { target: { value: 'Q1' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(availability).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();

      // Case 2: edit mode
      rerender(
        <ChatWindowWrapped
          persona={mockPersona}
          enableReadAloud={true}
          isEditMode={true}
        />,
      );
      fireEvent.change(input, { target: { value: 'Q2' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(availability).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();

      // Case 3: remote voices only
      fake.setVoices(
        [makeVoice({ name: 'Google UK', lang: 'en-GB', localService: false })],
        false,
      );
      rerender(
        <ChatWindowWrapped
          persona={mockPersona}
          enableReadAloud={true}
          isEditMode={false}
        />,
      );
      fireEvent.change(input, { target: { value: 'Q3' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(availability).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it('keeps submit and URL initialQuery unaffected when create() rejects, and retries on the next question or click', async () => {
      const detect = vi.fn(async () => [
        { detectedLanguage: 'en', confidence: 0.9 },
      ]);
      const create = vi
        .fn()
        .mockRejectedValueOnce(new Error('NotAllowedError'))
        .mockResolvedValueOnce({ detect });
      const availability = vi.fn(async () => 'downloadable');
      window.LanguageDetector = { availability, create };

      // Case 1: URL initialQuery without user gesture rejects create(), submit still runs
      const urlController = chatController({ messages: [] });
      useChatController.mockReturnValue(urlController);
      const { unmount } = render(
        <ChatWindowWrapped
          persona={mockPersona}
          enableReadAloud={true}
          initialQuery="from url"
        />,
      );
      await waitFor(() =>
        expect(urlController.onSubmit).toHaveBeenCalledWith({
          message: 'from url',
        }),
      );
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      unmount();

      // Case 2: Next question retries and succeeds
      const interactiveController = chatController();
      useChatController.mockReturnValue(interactiveController);
      render(
        <ChatWindowWrapped persona={mockPersona} enableReadAloud={true} />,
      );
      const input = screen.getByPlaceholderText('Ask follow-up...');
      fireEvent.change(input, { target: { value: 'Follow-up question' } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      expect(interactiveController.onSubmit).toHaveBeenCalledWith({
        message: 'Follow-up question',
      });

      // Read aloud click reuses the succeeded retry instance
      fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0]);
      await waitFor(() => expect(fake.speakSpy).toHaveBeenCalledTimes(1));
      expect(create).toHaveBeenCalledTimes(2);
      expect(detect).toHaveBeenCalledTimes(1);
    });
  });
});
