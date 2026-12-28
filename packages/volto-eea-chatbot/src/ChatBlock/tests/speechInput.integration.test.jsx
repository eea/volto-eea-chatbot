import React from 'react';
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from '@testing-library/react';
import '@testing-library/jest-dom';

import ChatWindowWrapped from '@eeacms/volto-eea-chatbot/ChatBlock/chat/ChatWindow';
import { useChatController } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks';
import {
  getSharedChatSession,
  deserializeChatSession,
} from '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService';
import { trackEvent } from '@eeacms/volto-matomo/utils';

// The composer is the seam here, so it stays real. Only the network, the chat
// controller and the collaborators that pull in Volto machinery are mocked.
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

const mockHistory = {
  push: vi.fn(),
  replace: vi.fn(),
  listen: vi.fn(() => vi.fn()),
};
vi.mock('react-router-dom', () => ({ useHistory: () => mockHistory }));

vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService',
  () => ({
    getSharedChatSession: vi.fn(),
    deserializeChatSession: vi.fn(),
    copyShareLink: vi.fn().mockResolvedValue(true),
  }),
);

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/hooks', () => ({
  useChatController: vi.fn(),
}));

vi.mock('@eeacms/volto-eea-chatbot/ChatBlock/chat', () => ({
  ChatMessage: () => <div data-testid="chat-message" />,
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
        Assistant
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

  start = vi.fn();
  // The browser terminates the session after a stop or an abort.
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn(() => this.onend?.());

  constructor() {
    FakeRecognition.instances.push(this);
  }

  emitStart() {
    this.onstart?.();
  }

  emitError(error) {
    this.onerror?.({ error });
  }

  emitResult(results, resultIndex = 0) {
    this.onresult?.({
      resultIndex,
      results: results.map((result) =>
        Object.assign([{ transcript: result.text }], {
          isFinal: result.isFinal,
        }),
      ),
    });
  }
}

Object.defineProperty(FakeRecognition.prototype, 'processLocally', {
  value: false,
  writable: true,
});

const DISCLOSURE =
  'Voice input is transcribed on your device by your browser. Your recording is not sent to EEA. The first time you use it, your browser downloads a small speech model for your language.';

const blockedCopy =
  'Microphone access is blocked. Allow microphone access in your browser to use voice input.';
const noDeviceCopy = 'No microphone was found on this device.';
const unavailableCopy =
  "Voice input isn't available for this language on this device.";

const mockPersona = { id: 1, name: 'Test Assistant', description: 'Test' };

const chatController = (overrides = {}) => ({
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
  ...overrides,
});

const renderChat = (props = {}) =>
  render(
    <ChatWindowWrapped
      persona={mockPersona}
      assistantOptions={[{ id: '1', name: 'Assistant one' }]}
      activeAssistantId="1"
      enableSpeechInput
      {...props}
    />,
  );

const findMicrophone = async () =>
  screen.findByRole('button', { name: 'Start voice input' });

const pressMicrophone = async () => {
  const before = FakeRecognition.instances.length;
  fireEvent.click(await findMicrophone());
  await waitFor(() =>
    expect(FakeRecognition.instances.length).toBeGreaterThan(before),
  );
  return FakeRecognition.instances[FakeRecognition.instances.length - 1];
};

describe('ChatWindow voice input', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeRecognition.instances = [];
    FakeRecognition.available = vi.fn(async () => 'available');
    FakeRecognition.install = vi.fn(async () => true);
    window.SpeechRecognition = FakeRecognition;
    window.isSecureContext = true;
    useChatController.mockReturnValue(chatController());
  });

  afterEach(() => {
    delete window.SpeechRecognition;
  });

  it('places the microphone between the assistant selector and the send button', async () => {
    renderChat();

    const microphone = await findMicrophone();
    const selector = screen.getByTestId('assistant-selector');
    const send = screen.getByRole('button', { name: 'Send' });
    const actions = microphone.closest('.chat-right-actions');
    const children = Array.from(actions.children);

    expect(children.indexOf(microphone)).toBeGreaterThan(
      children.indexOf(selector),
    );
    expect(children.indexOf(microphone)).toBeLessThan(children.indexOf(send));
  });

  it('keeps the microphone out of an unsupported browser', async () => {
    delete window.SpeechRecognition;

    renderChat();

    expect(screen.queryByRole('button', { name: 'Start voice input' })).toBe(
      null,
    );
  });

  it('keeps the microphone out and does not query speech support when enableSpeechInput is omitted', async () => {
    render(
      <ChatWindowWrapped
        persona={mockPersona}
        assistantOptions={[{ id: '1', name: 'Assistant one' }]}
        activeAssistantId="1"
      />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(FakeRecognition.available).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Start voice input' })).toBe(
      null,
    );
  });

  it('honours the block setting that turns voice input off', async () => {
    renderChat({ enableSpeechInput: false });

    expect(screen.queryByRole('button', { name: 'Start voice input' })).toBe(
      null,
    );
  });

  it('renders a disabled microphone that explains a missing language model', async () => {
    FakeRecognition.available = vi.fn(async () => 'unavailable');

    renderChat();

    const microphone = await screen.findByRole('button', {
      name: unavailableCopy,
    });
    expect(microphone).toBeDisabled();
  });

  it('writes the transcript after what was already typed, replacing the provisional tail', async () => {
    renderChat();
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Summarise' } });

    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());
    act(() =>
      recognition.emitResult([{ text: 'climate priorities', isFinal: false }]),
    );

    await waitFor(() =>
      expect(screen.getByRole('textbox')).toHaveValue(
        'Summarise climate priorities',
      ),
    );

    act(() =>
      recognition.emitResult([{ text: 'climate priorities', isFinal: true }]),
    );

    await waitFor(() =>
      expect(screen.getByRole('textbox')).toHaveValue(
        'Summarise climate priorities',
      ),
    );
  });

  it('aborts the recording as soon as the visitor types, keeping the typed text', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'my own words' },
    });

    expect(recognition.abort).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('textbox')).toHaveValue('my own words'),
    );
  });

  it('stops recording when the message is sent', async () => {
    renderChat();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'ask this' },
    });
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(recognition.abort).toHaveBeenCalled());
  });

  it('stops recording when the assistant changes', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    fireEvent.click(screen.getByTestId('assistant-selector'));

    await waitFor(() => expect(recognition.abort).toHaveBeenCalled());
  });

  it('stops recording when the conversation is cleared', async () => {
    useChatController.mockReturnValue(
      chatController({
        messages: [{ messageId: 1, type: 'assistant', message: 'Hello' }],
      }),
    );
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    fireEvent.click(
      await screen.findByRole('button', { name: 'Start a new conversation' }),
    );

    await waitFor(() => expect(recognition.abort).toHaveBeenCalled());
  });

  it('disables the microphone while an answer streams', async () => {
    useChatController.mockReturnValue(chatController({ isStreaming: true }));

    renderChat();

    const microphone = await findMicrophone();
    expect(microphone).toBeDisabled();
  });

  it('discloses on-device processing the first time dictation starts, once', async () => {
    renderChat();
    expect(screen.queryByText(DISCLOSURE)).toBe(null);

    const recognition = await pressMicrophone();
    expect(screen.queryByText(DISCLOSURE)).toBe(null);

    act(() => recognition.emitStart());

    const disclosure = await screen.findByText(DISCLOSURE);
    expect(disclosure).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(DISCLOSURE)).toBe(null);

    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start voice input' }));
    await waitFor(() =>
      expect(FakeRecognition.instances.length).toBeGreaterThan(1),
    );

    expect(screen.queryByText(DISCLOSURE)).toBe(null);
  });

  it('announces a blocked microphone as an alert and stays quiet for a pause', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    act(() => recognition.emitError('not-allowed'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(blockedCopy);

    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBe(null);

    const second = await pressMicrophone();
    act(() => second.emitStart());
    act(() => second.emitError('no-speech'));
    expect(screen.queryByRole('alert')).toBe(null);
  });

  it('reports a missing device with its own message', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    act(() => recognition.emitError('audio-capture'));

    expect(await screen.findByRole('alert')).toHaveTextContent(noDeviceCopy);
  });

  it('never queries speech support when the editor turned voice input off', async () => {
    renderChat({ enableSpeechInput: false });

    await waitFor(() => expect(trackEvent).not.toHaveBeenCalled());
    expect(FakeRecognition.available).not.toHaveBeenCalled();
  });

  it('never queries speech support in edit mode', async () => {
    renderChat({ isEditMode: true });

    expect(screen.queryByRole('button', { name: 'Start voice input' })).toBe(
      null,
    );
    expect(FakeRecognition.available).not.toHaveBeenCalled();
  });

  it('offers dictation in a shared conversation that can be continued', async () => {
    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-1',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    renderChat({ initialChatSessionId: 'shared-1' });

    expect(await findMicrophone()).toBeInTheDocument();
  });

  it('says what it is downloading while the model is being prepared', async () => {
    let status = 'downloadable';
    let finish = () => {};
    FakeRecognition.available = vi.fn(async () => status);
    FakeRecognition.install = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = (value) => {
            status = 'available';
            resolve(value);
          };
        }),
    );

    renderChat();
    const microphone = await screen.findByRole('button', {
      name: 'Start voice input',
    });

    fireEvent.click(microphone);

    const status$ = await screen.findByRole('status');
    expect(status$).toHaveTextContent(
      'Downloading the on-device speech model (one-time)…',
    );
    expect(within(status$).queryByRole('button', { name: 'Dismiss' })).toBe(
      null,
    );

    await act(async () => {
      finish(true);
    });
    await waitFor(() =>
      expect(FakeRecognition.instances.length).toBeGreaterThan(0),
    );
  });

  it('aborts an open session when the visitor types before the engine has ended it', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());
    // A real engine flushes its last result asynchronously after a stop.
    recognition.stop = vi.fn();

    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'typed after stop' },
    });

    expect(recognition.abort).toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('textbox')).toHaveValue('typed after stop'),
    );
  });

  it('reports the end of a session that ended on its own', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    act(() => recognition.emitError('no-speech'));

    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Chatbot: Voice input stopped' }),
    );
  });

  it('stays silent for an actionable code it does not know', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    act(() => recognition.emitStart());

    act(() => recognition.emitError('service-not-allowed'));

    expect(screen.queryByRole('alert')).toBe(null);
  });

  it('discloses again in a conversation continued from a shared link', async () => {
    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-1',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    renderChat({ initialChatSessionId: 'shared-1' });

    const first = await pressMicrophone();
    act(() => first.emitStart());
    fireEvent.click(
      within(await screen.findByRole('status')).getByRole('button', {
        name: 'Dismiss',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'a follow-up' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const second = await pressMicrophone();
    act(() => second.emitStart());

    expect(await screen.findByText(DISCLOSURE)).toBeInTheDocument();
  });

  it('discloses again in a continued conversation even with analytics off', async () => {
    getSharedChatSession.mockResolvedValueOnce({
      chat_session_id: 'shared-1',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValueOnce([
      { messageId: 1, type: 'assistant', message: 'Shared answer' },
    ]);

    renderChat({
      initialChatSessionId: 'shared-1',
      enableMatomoTracking: false,
    });

    const first = await pressMicrophone();
    act(() => first.emitStart());
    fireEvent.click(
      within(await screen.findByRole('status')).getByRole('button', {
        name: 'Dismiss',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'a follow-up' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    const second = await pressMicrophone();
    act(() => second.emitStart());

    expect(await screen.findByText(DISCLOSURE)).toBeInTheDocument();
  });

  it('does not report a stop for a session that never started', async () => {
    renderChat();
    const recognition = await pressMicrophone();

    // A permission failure arrives before the browser's start event.
    act(() => recognition.emitError('not-allowed'));

    expect(trackEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Chatbot: Voice input stopped' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(blockedCopy);
  });

  it('tracks dictation without ever sending the transcript', async () => {
    renderChat();
    const recognition = await pressMicrophone();
    expect(trackEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Chatbot: Voice input started' }),
    );

    act(() => recognition.emitStart());

    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'Chatbot: Voice input started',
        name: 'en-GB',
      }),
    );

    act(() =>
      recognition.emitResult([{ text: 'a private question', isFinal: true }]),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop voice input' }));

    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Chatbot: Voice input stopped' }),
    );
    expect(JSON.stringify(trackEvent.mock.calls)).not.toContain(
      'a private question',
    );
  });
});
