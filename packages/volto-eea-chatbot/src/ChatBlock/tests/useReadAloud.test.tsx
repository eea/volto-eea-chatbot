import React from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import {
  render,
  fireEvent,
  act,
  waitFor,
  cleanup,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { useReadAloud } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks/useReadAloud';
import { createReadAloudPlayer } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudPlayer';
import {
  installFakeSpeechSynthesis,
  makeVoice,
} from './helpers/fakeSpeechSynthesis';

interface HarnessProps {
  id?: string;
  text?: string;
  pageLocale?: string;
  onStart?: (lang: string) => void;
  player: ReturnType<typeof createReadAloudPlayer>;
}

const Harness: React.FC<HarnessProps> = ({
  id = 'msg-1',
  text = 'Hello world. Second sentence.',
  pageLocale = 'en',
  onStart,
  player,
}) => {
  const state = useReadAloud({
    id,
    text,
    pageLocale,
    onStart,
    player,
  });

  return (
    <div>
      <span data-testid={`available-${id}`}>{String(state.isAvailable)}</span>
      <span data-testid={`playing-${id}`}>{String(state.isPlaying)}</span>
      <span data-testid={`no-voice-${id}`}>
        {String(state.noVoiceForLanguage)}
      </span>
      <button type="button" onClick={state.start}>
        {`Start ${id}`}
      </button>
      <button type="button" onClick={state.stop}>
        {`Stop ${id}`}
      </button>
    </div>
  );
};

describe('useReadAloud', () => {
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
  let player: ReturnType<typeof createReadAloudPlayer>;

  beforeEach(() => {
    fake = installFakeSpeechSynthesis([localEn, localDe, remoteEn]);
    player = createReadAloudPlayer();
    delete (window as unknown as Record<string, unknown>).LanguageDetector;
  });

  afterEach(() => {
    cleanup();
    player.stop();
    fake.restore();
    delete (window as unknown as Record<string, unknown>).LanguageDetector;
    vi.useRealTimers();
  });

  it('is unavailable when device has only remote voices, and becomes available on voiceschanged', () => {
    fake.setVoices([remoteEn], false);
    const { getByTestId } = render(<Harness player={player} />);

    expect(getByTestId('available-msg-1')).toHaveTextContent('false');

    act(() => {
      fake.setVoices([remoteEn, localEn], true);
    });

    expect(getByTestId('available-msg-1')).toHaveTextContent('true');
  });

  it('calls speechSynthesis.speak synchronously in the click when LanguageDetector is absent (iOS path)', () => {
    const onStart = vi.fn();
    const { getByText, getByTestId } = render(
      <Harness player={player} pageLocale="en" onStart={onStart} />,
    );

    fireEvent.click(getByText('Start msg-1'));

    expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[0].text).toBe('Hello world.');
    expect(fake.spoken[0].voice).toBe(localEn);
    expect(fake.spoken[0].lang).toBe('en-GB');
    expect(getByTestId('playing-msg-1')).toHaveTextContent('true');
    expect(onStart).toHaveBeenCalledWith('en-GB');
  });

  it('sets noVoiceForLanguage and speaks nothing when local voices exist but none match the language', () => {
    const onStart = vi.fn();
    const { getByText, getByTestId } = render(
      <Harness player={player} pageLocale="ro" onStart={onStart} />,
    );

    expect(getByTestId('available-msg-1')).toHaveTextContent('true');
    fireEvent.click(getByText('Start msg-1'));

    expect(fake.speakSpy).not.toHaveBeenCalled();
    expect(getByTestId('no-voice-msg-1')).toHaveTextContent('true');
    expect(getByTestId('playing-msg-1')).toHaveTextContent('false');
    expect(onStart).not.toHaveBeenCalled();
  });

  it('uses LanguageDetector when available and confident (>= 0.7) on plain text', async () => {
    const detect = vi.fn(async () => [
      { detectedLanguage: 'de', confidence: 0.92 },
      { detectedLanguage: 'en', confidence: 0.05 },
    ]);
    const create = vi.fn(async () => ({ detect }));
    const availability = vi.fn(async () => 'available');
    (window as unknown as Record<string, unknown>).LanguageDetector = {
      availability,
      create,
    };

    const { getByText } = render(
      <Harness
        player={player}
        pageLocale="en"
        text={'## Bericht\n\nDie Luftqualität ist besser [1].'}
      />,
    );

    fireEvent.click(getByText('Start msg-1'));

    await waitFor(() => {
      expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    });

    expect(detect).toHaveBeenCalledWith(
      'Bericht\nDie Luftqualität ist besser.',
    );
    expect(fake.spoken[0].voice).toBe(localDe);
    expect(fake.spoken[0].lang).toBe('de-DE');
  });

  it('uses LanguageDetector when availability is downloadable and calls create() in the click', async () => {
    const detect = vi.fn(async () => [
      { detectedLanguage: 'de', confidence: 0.85 },
    ]);
    const create = vi.fn(async () => ({ detect }));
    const availability = vi.fn(async () => 'downloadable');
    (window as unknown as Record<string, unknown>).LanguageDetector = {
      availability,
      create,
    };

    const { getByText } = render(
      <Harness
        player={player}
        pageLocale="en"
        text="Guten Tag, das ist ein deutscher Satz."
      />,
    );

    fireEvent.click(getByText('Start msg-1'));

    await waitFor(() => {
      expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(fake.spoken[0].voice).toBe(localDe);
  });

  it('falls back to page language when LanguageDetector confidence is below 0.7', async () => {
    const detect = vi.fn(async () => [
      { detectedLanguage: 'de', confidence: 0.69 },
    ]);
    (window as unknown as Record<string, unknown>).LanguageDetector = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ detect })),
    };

    const { getByText } = render(
      <Harness player={player} pageLocale="en" text="Short text." />,
    );

    fireEvent.click(getByText('Start msg-1'));

    await waitFor(() => {
      expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    });
    expect(fake.spoken[0].voice).toBe(localEn);
    expect(fake.spoken[0].lang).toBe('en-GB');
  });

  it('falls back to page language when LanguageDetector exceeds 1.5s timeout', async () => {
    vi.useFakeTimers();
    const neverResolvingDetect = vi.fn(
      () =>
        new Promise<Array<{ detectedLanguage: string; confidence: number }>>(
          () => {},
        ),
    );
    (window as unknown as Record<string, unknown>).LanguageDetector = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => ({ detect: neverResolvingDetect })),
    };

    const { getByText } = render(
      <Harness player={player} pageLocale="en" text="Fallback sentence." />,
    );

    fireEvent.click(getByText('Start msg-1'));

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(fake.speakSpy).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });

    expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[0].voice).toBe(localEn);
  });

  it.each(['unavailable', 'downloading'])(
    'does not call create() when availability() is %s',
    async (status) => {
      const create = vi.fn();
      (window as unknown as Record<string, unknown>).LanguageDetector = {
        availability: vi.fn(async () => status),
        create,
      };

      const { getByText } = render(
        <Harness player={player} pageLocale="en" text="Plain text." />,
      );

      fireEvent.click(getByText('Start msg-1'));

      await waitFor(() => {
        expect(fake.speakSpy).toHaveBeenCalledTimes(1);
      });
      expect(create).not.toHaveBeenCalled();
      expect(fake.spoken[0].voice).toBe(localEn);
    },
  );

  it('falls back to page language when LanguageDetector throws an error', async () => {
    (window as unknown as Record<string, unknown>).LanguageDetector = {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => {
        throw new Error('Model failed');
      }),
    };

    const { getByText } = render(
      <Harness player={player} pageLocale="en" text="Fallback sentence." />,
    );

    fireEvent.click(getByText('Start msg-1'));

    await waitFor(() => {
      expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    });
    expect(fake.spoken[0].voice).toBe(localEn);
    expect(fake.spoken[0].lang).toBe('en-GB');
  });

  it('newest click wins when clicking A then B while both LanguageDetector calls are pending (even if A resolves first)', async () => {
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

    const { getByText } = render(
      <div>
        <Harness id="A" text="Answer A." player={player} pageLocale="en" />
        <Harness id="B" text="Answer B." player={player} pageLocale="en" />
      </div>,
    );

    fireEvent.click(getByText('Start A'));
    await waitFor(() => expect(resolvers).toHaveLength(1));

    fireEvent.click(getByText('Start B'));
    await waitFor(() => expect(resolvers).toHaveLength(2));

    await act(async () => {
      resolvers[0]([{ detectedLanguage: 'en', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(fake.speakSpy).not.toHaveBeenCalled();

    await act(async () => {
      resolvers[1]([{ detectedLanguage: 'de', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(fake.speakSpy).toHaveBeenCalledTimes(1);
    expect(fake.spoken[0].text).toBe('Answer B.');
    expect(fake.spoken[0].voice).toBe(localDe);
    expect(player.getSnapshot().activeId).toBe('B');
  });

  it('keeps A playing while B detects, then stops A and plays B when B resolves', async () => {
    vi.useFakeTimers();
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

    const { getByText } = render(
      <div>
        <Harness id="A" text="Answer A." player={player} pageLocale="en" />
        <Harness id="B" text="Answer B." player={player} pageLocale="en" />
      </div>,
    );

    fireEvent.click(getByText('Start A'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      resolvers[0]([{ detectedLanguage: 'en', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(player.getSnapshot().activeId).toBe('A');
    expect(fake.spoken[0].text).toBe('Answer A.');

    // Click B while A is playing -> A stays playing until B resolves
    fireEvent.click(getByText('Start B'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(player.getSnapshot().activeId).toBe('A');

    // B resolves -> stops A and speaks B
    await act(async () => {
      resolvers[1]([{ detectedLanguage: 'de', confidence: 0.95 }]);
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(60);
    });

    expect(player.getSnapshot().activeId).toBe('B');
    const lastSpoken = fake.spoken[fake.spoken.length - 1];
    expect(lastSpoken.text).toBe('Answer B.');
  });

  it('discards a pending LanguageDetector result if playback is stopped or pagehide fires before detection finishes', async () => {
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

    const { getByText } = render(
      <Harness player={player} pageLocale="en" text="Pending detection." />,
    );

    fireEvent.click(getByText('Start msg-1'));
    await waitFor(() => expect(resolvers).toHaveLength(1));

    player.stop();
    await act(async () => {
      resolvers[0]([{ detectedLanguage: 'de', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(fake.speakSpy).not.toHaveBeenCalled();

    fireEvent.click(getByText('Start msg-1'));
    await waitFor(() => expect(resolvers).toHaveLength(2));

    window.dispatchEvent(new Event('pagehide'));
    await act(async () => {
      resolvers[1]([{ detectedLanguage: 'de', confidence: 0.95 }]);
      await Promise.resolve();
    });
    expect(fake.speakSpy).not.toHaveBeenCalled();
    expect(player.getSnapshot().status).toBe('idle');
  });

  it('does not touch speechSynthesis during SSR render and hydrates without warnings', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const html = renderToString(<Harness player={player} />);
      expect(html).toContain('data-testid="available-msg-1">false<');
      expect(html).toContain('data-testid="playing-msg-1">false<');
      expect(fake.getVoicesSpy).not.toHaveBeenCalled();

      const container = document.createElement('div');
      container.innerHTML = html;
      document.body.appendChild(container);
      let root: ReturnType<typeof hydrateRoot> | null = null;
      act(() => {
        root = hydrateRoot(container, <Harness player={player} />);
      });
      expect(errorSpy).not.toHaveBeenCalled();
      act(() => {
        root?.unmount();
      });
      container.remove();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('stops playback if the active message component unmounts', () => {
    const { getByText, unmount } = render(
      <Harness id="msg-1" player={player} />,
    );

    fireEvent.click(getByText('Start msg-1'));
    expect(player.getSnapshot().status).toBe('playing');

    unmount();
    expect(player.getSnapshot().status).toBe('idle');
    expect(fake.cancelSpy).toHaveBeenCalledTimes(1);
  });
});
