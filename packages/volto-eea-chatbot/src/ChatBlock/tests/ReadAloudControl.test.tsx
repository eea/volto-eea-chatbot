import React from 'react';
import {
  render,
  fireEvent,
  screen,
  act,
  cleanup,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import ReadAloudControl from '@eeacms/volto-eea-chatbot/ChatBlock/components/ReadAloudControl';
import { readAloudPlayer } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudPlayer';
import { trackEvent } from '@eeacms/volto-matomo/utils';
import {
  installFakeSpeechSynthesis,
  makeVoice,
} from './helpers/fakeSpeechSynthesis';

vi.mock('@eeacms/volto-matomo/utils', () => ({ trackEvent: vi.fn() }));

let mockLocale = 'en';
vi.mock('react-intl', () => ({
  useIntl: () => ({
    locale: mockLocale,
    formatMessage: ({ defaultMessage }: { defaultMessage: string }) =>
      defaultMessage,
  }),
  defineMessages: <T,>(msgs: T) => msgs,
  FormattedMessage: ({ defaultMessage }: { defaultMessage: string }) => (
    <span>{defaultMessage}</span>
  ),
}));

describe('ReadAloudControl', () => {
  const localEn = makeVoice({
    name: 'Daniel',
    lang: 'en-GB',
    localService: true,
  });
  const localDe = makeVoice({
    name: 'Anna',
    lang: 'de-DE',
    localService: true,
  });
  const remoteEn = makeVoice({
    name: 'Google UK',
    lang: 'en-GB',
    localService: false,
  });

  let fake: ReturnType<typeof installFakeSpeechSynthesis>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockLocale = 'en';
    readAloudPlayer.stop();
    fake = installFakeSpeechSynthesis([localEn, localDe, remoteEn]);
    delete (window as unknown as Record<string, unknown>).LanguageDetector;
  });

  afterEach(() => {
    cleanup();
    readAloudPlayer.stop();
    fake.restore();
    delete (window as unknown as Record<string, unknown>).LanguageDetector;
    vi.useRealTimers();
  });

  it('renders no button when only remote voices are available', () => {
    fake.setVoices([remoteEn], false);

    render(<ReadAloudControl text="Hello world." />);

    expect(
      screen.queryByRole('button', { name: 'Read aloud' }),
    ).not.toBeInTheDocument();
  });

  it('toggles label and icon in place on the same button DOM node (no aria-pressed), keeps focus on start/Stop/natural end, and cancels on Stop', async () => {
    vi.useFakeTimers();
    render(<ReadAloudControl text="First sentence. Second sentence." />);

    const button = screen.getByRole('button', { name: 'Read aloud' });
    expect(button).not.toHaveAttribute('aria-pressed');
    const idleIconHtml = button.innerHTML;

    button.focus();
    fireEvent.click(button);

    // Same DOM node toggles to Stop reading with a different icon and keeps focus
    const stopButton = screen.getByRole('button', { name: 'Stop reading' });
    expect(stopButton).toBe(button);
    expect(stopButton).not.toHaveAttribute('aria-pressed');
    expect(stopButton.innerHTML).not.toBe(idleIconHtml);
    expect(stopButton).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('');

    // Clicking Stop cancels speech, returns to Read aloud, and keeps focus
    fireEvent.click(stopButton);
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    const afterStop = screen.getByRole('button', { name: 'Read aloud' });
    expect(afterStop).toBe(button);
    expect(afterStop.innerHTML).toBe(idleIconHtml);
    expect(afterStop).toHaveFocus();

    // Advance past cancel cooldown, play again, and let it end naturally -> focus stays on the same button
    act(() => {
      vi.advanceTimersByTime(60);
    });
    fireEvent.click(afterStop);
    expect(screen.getByRole('button', { name: 'Stop reading' })).toBe(button);

    await act(async () => {
      const done1 = fake.finishCurrent();
      vi.advanceTimersByTime(0);
      await done1;
    });
    await act(async () => {
      const done2 = fake.finishCurrent();
      vi.advanceTimersByTime(0);
      await done2;
    });

    const afterNaturalEnd = screen.getByRole('button', { name: 'Read aloud' });
    expect(afterNaturalEnd).toBe(button);
    expect(afterNaturalEnd).toHaveFocus();
  });

  it('starting another answer returns the first button to Read aloud', () => {
    vi.useFakeTimers();
    render(
      <div>
        <ReadAloudControl text="First answer." />
        <ReadAloudControl text="Second answer." />
      </div>,
    );

    const [firstBtn, secondBtn] = screen.getAllByRole('button', {
      name: 'Read aloud',
    });

    fireEvent.click(firstBtn);
    expect(firstBtn).toHaveAccessibleName('Stop reading');
    expect(secondBtn).toHaveAccessibleName('Read aloud');

    fireEvent.click(secondBtn);
    act(() => {
      vi.advanceTimersByTime(60);
    });

    expect(firstBtn).toHaveAccessibleName('Read aloud');
    expect(secondBtn).toHaveAccessibleName('Stop reading');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[1].text).toBe('Second answer.');
  });

  it('keeps showing Read aloud while language detection is pending and lets a second click win', async () => {
    const resolvers: Array<
      (v: Array<{ detectedLanguage: string; confidence: number }>) => void
    > = [];
    const detect = vi.fn(
      () =>
        new Promise<Array<{ detectedLanguage: string; confidence: number }>>(
          (resolve) => {
            resolvers.push(resolve);
          },
        ),
    );
    (window as unknown as Record<string, unknown>).LanguageDetector = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ detect })),
    };

    render(<ReadAloudControl text="Delayed answer." />);

    const button = screen.getByRole('button', { name: 'Read aloud' });
    fireEvent.click(button);
    await waitFor(() => expect(resolvers).toHaveLength(1));

    // Still showing Read aloud while detection is pending
    expect(button).toHaveAccessibleName('Read aloud');

    // Second click restarts the request (newest wins)
    fireEvent.click(button);
    await waitFor(() => expect(resolvers).toHaveLength(2));

    // First request resolves -> ignored
    await act(async () => {
      resolvers[0]([{ detectedLanguage: 'en', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(fake.speakSpy).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName('Read aloud');

    // Second request resolves -> plays with German voice and toggles to Stop reading
    await act(async () => {
      resolvers[1]([{ detectedLanguage: 'de', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[0].voice).toBe(localDe);
    expect(button).toHaveAccessibleName('Stop reading');
  });

  it('pre-renders an empty polite status region while the button is shown and fills the same node when no voice matches', () => {
    mockLocale = 'ro';
    render(<ReadAloudControl text="Bună ziua." />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('');

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));

    expect(fake.speakSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('No voice available for this language');
  });

  it('keeps player ids isolated across two controls on the same page', () => {
    render(
      <div>
        <ReadAloudControl text="Block one answer." />
        <ReadAloudControl text="Block two answer." />
      </div>,
    );

    const buttons = screen.getAllByRole('button', { name: 'Read aloud' });
    expect(buttons).toHaveLength(2);

    fireEvent.click(buttons[0]);

    expect(
      screen.getAllByRole('button', { name: 'Stop reading' }),
    ).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Read aloud' })).toHaveLength(
      1,
    );
  });

  it('keeps the button visible as Stop reading if local voices disappear mid-playback', () => {
    render(<ReadAloudControl text="Still playing." />);

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));
    expect(
      screen.getByRole('button', { name: 'Stop reading' }),
    ).toBeInTheDocument();

    act(() => {
      fake.setVoices([], true);
    });

    const stopBtn = screen.getByRole('button', { name: 'Stop reading' });
    expect(stopBtn).toBeInTheDocument();

    fireEvent.click(stopBtn);
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole('button', { name: 'Read aloud' }),
    ).not.toBeInTheDocument();
  });

  it('sends Matomo event on start without answer text and respects enableMatomoTracking', () => {
    const secretText = 'Confidential answer body text should never be tracked.';
    const { rerender } = render(
      <ReadAloudControl
        text={secretText}
        enableMatomoTracking={true}
        persona={{ id: 1, name: 'Climate' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));

    expect(trackEvent).toHaveBeenCalledTimes(1);
    const payload = (trackEvent as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(payload).toEqual({
      category: 'Chatbot - Climate',
      action: 'Chatbot: Read aloud started',
      name: 'en-GB',
    });
    expect(JSON.stringify(payload)).not.toContain(secretText);

    fireEvent.click(screen.getByRole('button', { name: 'Stop reading' }));
    vi.clearAllMocks();

    rerender(
      <ReadAloudControl
        text={secretText}
        enableMatomoTracking={false}
        persona={{ id: 1, name: 'Climate' }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
