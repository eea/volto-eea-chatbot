import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLocalSpeechInput } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks/useLocalSpeechInput';

type ResultList = Array<{ text: string; isFinal: boolean }>;

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static available = vi.fn(async () => 'available');
  static install = vi.fn(async () => true);

  // The capability gate looks for this on the prototype (see below); a normal
  // field keeps the assertions type-safe without a `declare` the i18n Babel
  // config rejects.
  processLocally = false;

  lang = '';
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onresult: ((event: any) => void) | null = null;
  onerror: ((event: any) => void) | null = null;

  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();

  constructor() {
    FakeRecognition.instances.push(this);
  }

  emitStart() {
    this.onstart?.();
  }

  emitEnd() {
    this.onend?.();
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitResult(results: ResultList, resultIndex = 0) {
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

const installRealisticRecognition = () => {
  (window as any).SpeechRecognition = FakeRecognition;
};

const makeHook = (options: Record<string, unknown> = {}) =>
  renderHook(() => useLocalSpeechInput({ lang: 'en-GB', ...options }));

const startAvailableSession = async (result: any) => {
  await waitFor(() => expect(result.current.availability).toBe('available'));
  await act(async () => {
    await result.current.start();
  });
  return FakeRecognition.instances[FakeRecognition.instances.length - 1];
};

describe('ChatBlock/hooks/useLocalSpeechInput', () => {
  beforeEach(() => {
    FakeRecognition.instances = [];
    FakeRecognition.available = vi.fn(async () => 'available');
    FakeRecognition.install = vi.fn(async () => true);
    delete (window as any).SpeechRecognition;
    (window as any).isSecureContext = true;
  });

  afterEach(() => {
    delete (window as any).SpeechRecognition;
  });

  describe('capability gate', () => {
    it('is unsupported without a recognition constructor', async () => {
      const { result } = makeHook();

      expect(result.current.isSupported).toBe(false);
      await act(async () => {});
      expect(result.current.availability).toBeNull();
    });

    it('is unsupported when the prototype cannot process locally', async () => {
      const WithoutLocal = class {
        start = vi.fn();
        stop = vi.fn();
        abort = vi.fn();
      };
      (WithoutLocal as any).available = vi.fn();
      (WithoutLocal as any).install = vi.fn();
      (window as any).SpeechRecognition = WithoutLocal;

      const { result } = makeHook();

      expect(result.current.isSupported).toBe(false);
      await act(async () => {});
      expect((WithoutLocal as any).available).not.toHaveBeenCalled();
    });

    it('is unsupported when the availability or install helper is missing', async () => {
      const WithoutInstall = class {};
      Object.defineProperty(WithoutInstall.prototype, 'processLocally', {
        value: false,
      });
      (WithoutInstall as any).available = vi.fn();
      (window as any).SpeechRecognition = WithoutInstall;
      expect(makeHook().result.current.isSupported).toBe(false);

      const WithoutAvailable = class {};
      Object.defineProperty(WithoutAvailable.prototype, 'processLocally', {
        value: false,
      });
      (WithoutAvailable as any).install = vi.fn();
      (window as any).SpeechRecognition = WithoutAvailable;
      expect(makeHook().result.current.isSupported).toBe(false);
    });

    it('is unsupported in an insecure context', async () => {
      installRealisticRecognition();
      (window as any).isSecureContext = false;

      const { result } = makeHook();

      expect(result.current.isSupported).toBe(false);
    });

    it('is unsupported when the secure-context flag is unknown', async () => {
      installRealisticRecognition();
      delete (window as any).isSecureContext;

      const { result } = makeHook();

      expect(result.current.isSupported).toBe(false);
    });

    it('fails closed when the availability query rejects', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => {
        throw new Error('no');
      });

      const { result } = makeHook();

      // availability starts as null, so only isSupported shows the rejection
      await waitFor(() => expect(result.current.isSupported).toBe(false));
      expect(result.current.availability).toBeNull();
    });
  });

  describe('availability', () => {
    it('reports the language availability the browser gives for local processing', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'downloadable');

      const { result } = makeHook();

      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );
      expect(FakeRecognition.available).toHaveBeenCalledWith({
        langs: ['en-GB'],
        processLocally: true,
      });
    });

    it('reports an unavailable language instead of treating it as an error', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'unavailable');

      const { result } = makeHook();

      await waitFor(() =>
        expect(result.current.availability).toBe('unavailable'),
      );
      expect(result.current.error).toBeNull();
    });

    it('waits out a download that is already in progress, then records', async () => {
      installRealisticRecognition();
      let status = 'downloading';
      FakeRecognition.available = vi.fn(async () => status);
      const { result } = makeHook({ progressPollMs: 10 });

      await waitFor(() =>
        expect(result.current.availability).toBe('downloading'),
      );
      await waitFor(() => expect(result.current.isPreparing).toBe(true));

      // The visitor presses while someone else's download is still running.
      await act(async () => {
        await result.current.start();
      });
      expect(result.current.isPreparing).toBe(true);
      expect(FakeRecognition.install).not.toHaveBeenCalled();

      status = 'available';
      await waitFor(() =>
        expect(FakeRecognition.instances.length).toBeGreaterThan(0),
      );
      expect(result.current.isPreparing).toBe(false);
    });

    it('releases the control when a watched download ends without a press', async () => {
      installRealisticRecognition();
      let status = 'downloading';
      FakeRecognition.available = vi.fn(async () => status);
      const { result } = makeHook({ progressPollMs: 10 });

      await waitFor(() => expect(result.current.isPreparing).toBe(true));

      status = 'available';
      await waitFor(() =>
        expect(result.current.availability).toBe('available'),
      );

      expect(result.current.isPreparing).toBe(false);
      expect(FakeRecognition.instances).toHaveLength(0);
    });

    it('stops waiting for a download that never finishes', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'downloading');
      const { result } = makeHook({ progressPollMs: 10 });

      await waitFor(() =>
        expect(result.current.availability).toBe('downloading'),
      );

      await waitFor(() => expect(result.current.isPreparing).toBe(false), {
        timeout: 3000,
      });
      expect(FakeRecognition.instances).toHaveLength(0);
    });
  });

  describe('recording', () => {
    it('starts only from an available language and forces local processing', async () => {
      installRealisticRecognition();
      const { result } = makeHook();

      const recognition: FakeRecognition = await startAvailableSession(result);

      expect(recognition.start).toHaveBeenCalled();
      expect(recognition.processLocally).toBe(true);
      expect(recognition.lang).toBe('en-GB');
      expect(recognition.continuous).toBe(true);
      expect(recognition.interimResults).toBe(true);

      act(() => recognition.emitStart());
      expect(result.current.isListening).toBe(true);
    });

    it('does not construct a second session when pressed twice quickly', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('available'),
      );

      await act(async () => {
        await result.current.start();
        await result.current.start();
      });

      expect(FakeRecognition.instances).toHaveLength(1);
    });

    it('never starts while the model is only downloadable', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'downloadable');
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });

      expect(FakeRecognition.install).toHaveBeenCalledTimes(1);
      expect(FakeRecognition.instances).toHaveLength(0);
    });

    it('installs from the press, then records once the language is available', async () => {
      installRealisticRecognition();
      let status = 'downloadable';
      FakeRecognition.available = vi.fn(async () => status);
      FakeRecognition.install = vi.fn(async () => {
        status = 'available';
        return true;
      });
      const onModelInstalled = vi.fn();
      const { result } = makeHook({ onModelInstalled });
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });

      expect(FakeRecognition.install).toHaveBeenCalledWith({
        langs: ['en-GB'],
        processLocally: true,
      });
      await waitFor(() => expect(FakeRecognition.instances).toHaveLength(1));
      expect(FakeRecognition.instances[0].start).toHaveBeenCalled();
      expect(result.current.isPreparing).toBe(false);
      expect(onModelInstalled).toHaveBeenCalledTimes(1);
    });

    it('returns to a pressable state when the install resolves without a model', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'downloadable');
      FakeRecognition.install = vi.fn(async () => false);
      const onModelInstalled = vi.fn();
      const { result } = makeHook({ onModelInstalled });
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });

      await waitFor(() => expect(result.current.isPreparing).toBe(false));
      expect(FakeRecognition.instances).toHaveLength(0);
      expect(result.current.error).toBeNull();
      expect(onModelInstalled).not.toHaveBeenCalled();
    });

    it('swallows an install rejection and stays pressable', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'downloadable');
      FakeRecognition.install = vi.fn(async () => {
        throw new Error('offline');
      });
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });

      await waitFor(() => expect(result.current.isPreparing).toBe(false));
      expect(FakeRecognition.instances).toHaveLength(0);
      expect(result.current.error).toBeNull();
    });

    it('cancels the pending auto-start when pressed again while installing', async () => {
      installRealisticRecognition();
      let release: (value: boolean) => void = () => {};
      let status = 'downloadable';
      FakeRecognition.available = vi.fn(async () => status);
      FakeRecognition.install = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            release = resolve;
          }),
      );
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });
      expect(result.current.isPreparing).toBe(true);

      await act(async () => {
        await result.current.start();
      });
      expect(result.current.isPreparing).toBe(false);

      status = 'available';
      await act(async () => {
        release(true);
        await Promise.resolve();
      });

      expect(FakeRecognition.instances).toHaveLength(0);
      expect(result.current.isPreparing).toBe(false);
    });

    it('re-arms the single in-flight install on a third press without starting twice', async () => {
      installRealisticRecognition();
      let release: (value: boolean) => void = () => {};
      let status = 'downloadable';
      FakeRecognition.available = vi.fn(async () => status);
      FakeRecognition.install = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            release = resolve;
          }),
      );
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });
      await act(async () => {
        await result.current.start();
      });
      expect(result.current.isPreparing).toBe(false);

      await act(async () => {
        await result.current.start();
      });
      expect(result.current.isPreparing).toBe(true);

      status = 'available';
      await act(async () => {
        release(true);
        await Promise.resolve();
      });

      await waitFor(() => expect(FakeRecognition.instances).toHaveLength(1));
      expect(FakeRecognition.install).toHaveBeenCalledTimes(1);
      expect(FakeRecognition.instances[0].start).toHaveBeenCalledTimes(1);
    });

    it("does not resume another language's install after the page language changes", async () => {
      installRealisticRecognition();
      let release: (value: boolean) => void = () => {};
      let status = 'downloadable';
      FakeRecognition.available = vi.fn(async ({ langs }: any) =>
        langs[0] === 'ro-RO' ? 'unavailable' : status,
      );
      FakeRecognition.install = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            release = resolve;
          }),
      );
      const { result, rerender } = renderHook(
        ({ lang }: { lang: string }) =>
          useLocalSpeechInput({ lang, progressPollMs: 10 }),
        { initialProps: { lang: 'en-GB' } },
      );
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });
      expect(result.current.isPreparing).toBe(true);

      rerender({ lang: 'ro-RO' });
      await waitFor(() =>
        expect(result.current.availability).toBe('unavailable'),
      );

      status = 'available';
      await act(async () => {
        release(true);
        await Promise.resolve();
      });

      expect(result.current.availability).toBe('unavailable');
      expect(FakeRecognition.instances).toHaveLength(0);
    });

    it('does nothing for a language that has no local model', async () => {
      installRealisticRecognition();
      FakeRecognition.available = vi.fn(async () => 'unavailable');
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('unavailable'),
      );

      await act(async () => {
        await result.current.start();
      });

      expect(FakeRecognition.install).not.toHaveBeenCalled();
      expect(FakeRecognition.instances).toHaveLength(0);
    });
  });

  describe('transcripts', () => {
    it('forwards finalised chunks and the provisional tail', async () => {
      installRealisticRecognition();
      const onFinalTranscript = vi.fn();
      const onInterimTranscript = vi.fn();
      const { result } = makeHook({ onFinalTranscript, onInterimTranscript });
      const recognition = await startAvailableSession(result);

      act(() => recognition.emitResult([{ text: 'climate', isFinal: false }]));
      expect(onInterimTranscript).toHaveBeenLastCalledWith('climate');

      act(() =>
        recognition.emitResult([
          { text: 'climate', isFinal: true },
          { text: ' priorities', isFinal: false },
        ]),
      );
      expect(onFinalTranscript).toHaveBeenLastCalledWith('climate');
      expect(onInterimTranscript).toHaveBeenLastCalledWith('priorities');
    });
  });

  describe('errors', () => {
    it('surfaces the two failures the visitor can act on', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      const recognition = await startAvailableSession(result);

      act(() => recognition.emitError('not-allowed'));
      expect(result.current.error).toBe('not-allowed');
      expect(result.current.isListening).toBe(false);

      const second = await startAvailableSession(result);
      act(() => second.emitError('audio-capture'));
      expect(result.current.error).toBe('audio-capture');

      act(() => result.current.dismissError());
      expect(result.current.error).toBeNull();
    });

    it('treats silence and abort as ordinary stops, not errors', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      const recognition = await startAvailableSession(result);
      act(() => recognition.emitStart());

      act(() => recognition.emitError('no-speech'));
      expect(result.current.error).toBeNull();
      expect(result.current.isListening).toBe(false);

      const second = await startAvailableSession(result);
      act(() => second.emitError('aborted'));
      expect(result.current.error).toBeNull();
      expect(result.current.isListening).toBe(false);
    });

    it('leaves the listening state even though no end event follows the failure', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      const recognition = await startAvailableSession(result);

      act(() => recognition.emitStart());
      expect(result.current.isListening).toBe(true);

      // A language-not-supported failure arrives without start, and never ends.
      act(() => recognition.emitError('language-not-supported'));
      expect(result.current.isListening).toBe(false);
      expect(result.current.error).toBeNull();
    });
  });

  describe('lifecycle', () => {
    it('aborts the recognition session when the component unmounts', async () => {
      installRealisticRecognition();
      const { result, unmount } = makeHook();
      const recognition = await startAvailableSession(result);

      unmount();

      expect(recognition.abort).toHaveBeenCalled();
    });

    it('stops a running session without treating it as a failure', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      const recognition = await startAvailableSession(result);
      act(() => recognition.emitStart());

      act(() => result.current.stop());

      expect(recognition.stop).toHaveBeenCalled();
      expect(result.current.isListening).toBe(false);
    });

    it('keeps the handlers on a graceful stop so a final transcript can land', async () => {
      installRealisticRecognition();
      const onFinalTranscript = vi.fn();
      const { result } = makeHook({ onFinalTranscript });
      const recognition = await startAvailableSession(result);
      act(() => recognition.emitStart());

      act(() => result.current.stop());
      act(() =>
        recognition.emitResult([{ text: 'last words', isFinal: true }]),
      );
      expect(onFinalTranscript).toHaveBeenCalledWith('last words');

      act(() => recognition.emitEnd());
      act(() => recognition.emitResult([{ text: 'after end', isFinal: true }]));
      expect(onFinalTranscript).toHaveBeenCalledTimes(1);
    });

    it('starts a new session after the previous one ends', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      const recognition = await startAvailableSession(result);
      act(() => recognition.emitStart());
      act(() => recognition.emitEnd());

      await act(async () => {
        await result.current.start();
      });

      expect(FakeRecognition.instances).toHaveLength(2);
      expect(FakeRecognition.instances[1].start).toHaveBeenCalled();
    });

    it('cancels a pending install auto-start when stopped', async () => {
      installRealisticRecognition();
      let release: (value: boolean) => void = () => {};
      let status = 'downloadable';
      FakeRecognition.available = vi.fn(async () => status);
      FakeRecognition.install = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            release = resolve;
          }),
      );
      const { result } = makeHook();
      await waitFor(() =>
        expect(result.current.availability).toBe('downloadable'),
      );

      await act(async () => {
        await result.current.start();
      });
      act(() => result.current.stop());
      expect(result.current.isPreparing).toBe(false);

      status = 'available';
      await act(async () => {
        release(true);
        await Promise.resolve();
      });

      expect(FakeRecognition.instances).toHaveLength(0);
    });

    it('aborts a live session and cancels a pending auto-start', async () => {
      installRealisticRecognition();
      const { result } = makeHook();
      const recognition = await startAvailableSession(result);
      act(() => recognition.emitStart());

      act(() => result.current.abort());

      expect(recognition.abort).toHaveBeenCalled();
      expect(result.current.isListening).toBe(false);
    });
  });
});
