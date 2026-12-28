import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import ChatBlockView from '@eeacms/volto-eea-chatbot/ChatBlock/ChatBlockView';

// Only the transport is mocked here. The blocking loader, the deferred persona
// loader, the selection reducer, the chat controller and the composer are the
// real ones, which is the point: this is the seam that catches "the UI looks
// switched while the wire still talks to the previous assistant".
vi.mock('superagent', () => {
  const get = vi.fn();
  return { default: { get }, get, __esModule: true };
});

// The real chat window renders markdown through ReactMarkdown, which crashes on
// a null plugin, so the injected lazy libs are no-op plugins rather than nulls.
vi.mock('@plone/volto/helpers/Loadable', () => {
  const noopPlugin = () => undefined;
  return {
    injectLazyLibs: () => (Component) => (props) => (
      <Component {...props} rehypePrism={noopPlugin} remarkGfm={noopPlugin} />
    ),
  };
});

vi.mock('react-intl', () => ({
  useIntl: () => ({ formatMessage: ({ defaultMessage }) => defaultMessage }),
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

const mockCreateChatSession = vi.fn();
const mockSendMessage = vi.fn();
vi.mock(
  '@eeacms/volto-eea-chatbot/ChatBlock/services/streamingService',
  () => ({
    createChatSession: (...args) => mockCreateChatSession(...args),
    sendMessage: (...args) => mockSendMessage(...args),
    submitFeedback: vi.fn(),
    regenerateMessage: vi.fn(),
  }),
);

const personaBody = (id, name) => ({ body: { id, name } });

describe('assistant selection, end to end from the URL', () => {
  let superagent;

  beforeEach(async () => {
    vi.clearAllMocks();
    superagent = (await import('superagent')).get;
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/en/ask-ai',
      search: '',
    });
    mockHistory.replace.mockClear();
    mockCreateChatSession.mockResolvedValue('new-session');
    mockSendMessage.mockImplementation(async function* emptyStream() {
      // no packets: the composer clears and stops streaming immediately
    });
    global.fetch = vi.fn().mockImplementation((url) => {
      const id = Number(String(url).split('/').pop());
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ id, name: `Assistant ${id}` }),
      });
    });
  });

  it('opens on the assistant named in the URL, sends the question once to it, and leaves the assistant in the address bar', async () => {
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/en/ask-ai',
      search: '?assistant=7&query=hello+there',
    });
    let resolvePersona;
    superagent.mockReturnValue({
      type: vi.fn().mockReturnValue(
        new Promise((resolve) => {
          resolvePersona = resolve;
        }),
      ),
    });

    render(
      <ChatBlockView
        id="block-1"
        isEditMode={false}
        data={{
          assistant: '42',
          additionalAssistants: ['7', '9'],
          enableGeneratedSeedQuestions: false,
        }}
        location={{ search: '?assistant=7&query=hello+there' }}
      />,
    );

    // The URL-named assistant is the one fetched, and nothing has been sent yet.
    expect(superagent).toHaveBeenCalledWith('/_da/persona/7');
    expect(mockCreateChatSession).not.toHaveBeenCalled();
    expect(mockSendMessage).not.toHaveBeenCalled();

    resolvePersona(personaBody(7, 'Green Guru'));

    await waitFor(() => {
      expect(mockCreateChatSession).toHaveBeenCalledTimes(1);
    });

    expect(mockCreateChatSession.mock.calls[0][0]).toBe(7);

    await waitFor(() => {
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });
    expect(mockSendMessage.mock.calls[0][0]).toEqual(
      expect.objectContaining({ message: 'hello there' }),
    );

    expect(mockHistory.replace).toHaveBeenCalledTimes(1);
    expect(mockHistory.replace.mock.calls[0][0]).toBe('/en/ask-ai?assistant=7');
    // The default is not the active assistant here, so the deferred loader has
    // to fetch it; without it the selector could never offer a way back.
    expect(global.fetch).toHaveBeenCalledWith(
      '/_da/persona/42',
      expect.anything(),
    );
  });

  it('opens on the default assistant when the URL names one the block does not offer', async () => {
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/en/ask-ai',
      search: '?assistant=999&query=hello',
    });
    superagent.mockReturnValue({
      type: vi.fn().mockResolvedValue(personaBody(42, 'Default Assistant')),
    });

    render(
      <ChatBlockView
        id="block-1"
        isEditMode={false}
        data={{
          assistant: '42',
          additionalAssistants: ['7'],
          enableGeneratedSeedQuestions: false,
        }}
        location={{ search: '?assistant=999&query=hello' }}
      />,
    );

    await waitFor(() => {
      expect(mockCreateChatSession).toHaveBeenCalledTimes(1);
    });

    expect(superagent).toHaveBeenCalledWith('/_da/persona/42');
    expect(mockCreateChatSession.mock.calls[0][0]).toBe(42);
  });

  it('creates no session and keeps the question as a draft when the URL opens a shared conversation', async () => {
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      pathname: '/en/ask-ai',
      search: '?chat=shared-uuid&query=draft+question',
    });
    superagent.mockReturnValue({
      type: vi.fn().mockResolvedValue(personaBody(42, 'Default Assistant')),
    });
    const { getSharedChatSession } = await import(
      '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService'
    );
    const { deserializeChatSession } = await import(
      '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService'
    );
    getSharedChatSession.mockResolvedValue({
      chat_session_id: 'shared-uuid',
      messages: [{ message_id: 1, message: 'Shared answer' }],
    });
    deserializeChatSession.mockReturnValue([
      {
        messageId: 1,
        nodeId: 1,
        type: 'assistant',
        message: 'Shared answer',
        packets: [],
        files: [],
        toolCall: null,
        parentNodeId: null,
      },
    ]);

    render(
      <ChatBlockView
        id="block-1"
        isEditMode={false}
        data={{
          assistant: '42',
          additionalAssistants: ['7'],
          enableGeneratedSeedQuestions: false,
        }}
        location={{ search: '?chat=shared-uuid&query=draft+question' }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox')).toHaveValue('draft question');
    });

    expect(mockCreateChatSession).not.toHaveBeenCalled();
    expect(mockSendMessage).not.toHaveBeenCalled();
    expect(mockHistory.replace).not.toHaveBeenCalled();
  });
});
