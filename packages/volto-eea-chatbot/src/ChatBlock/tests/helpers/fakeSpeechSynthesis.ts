export interface FakeUtterance {
  text: string;
  lang: string;
  voice: SpeechSynthesisVoice | null;
  rate: number;
  pitch: number;
  volume: number;
  onstart: ((event: Event) => void) | null;
  onend: ((event: Event) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}

export class FakeSpeechSynthesisUtterance implements FakeUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  pitch = 1;
  volume = 1;
  onstart: ((event: Event) => void) | null = null;
  onend: ((event: Event) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;

  constructor(text = '') {
    this.text = text;
  }
}

export interface SynthCall {
  type: 'speak' | 'cancel';
  utterance?: FakeSpeechSynthesisUtterance;
  /** Monotonic counter bumped after each macrotask turn so tests can verify same-task vs next-task. */
  taskId: number;
}

export function makeVoice(
  overrides: Partial<SpeechSynthesisVoice> & { name: string; lang: string },
): SpeechSynthesisVoice {
  return {
    default: false,
    localService: true,
    voiceURI: overrides.name,
    ...overrides,
  } as SpeechSynthesisVoice;
}

export interface FakeSpeechSynthesisController {
  synth: SpeechSynthesis;
  spoken: FakeSpeechSynthesisUtterance[];
  calls: SynthCall[];
  getVoicesSpy: ReturnType<typeof vi.fn>;
  speakSpy: ReturnType<typeof vi.fn>;
  cancelSpy: ReturnType<typeof vi.fn>;
  pauseSpy: ReturnType<typeof vi.fn>;
  resumeSpy: ReturnType<typeof vi.fn>;
  /** Set available voices and optionally dispatch `voiceschanged`. */
  setVoices: (voices: SpeechSynthesisVoice[], emitEvent?: boolean) => void;
  /** Emit `end` asynchronously for the currently active utterance. */
  finishCurrent: () => Promise<void>;
  /** Emit `error` asynchronously for the currently active utterance. */
  failCurrent: (error?: string) => Promise<void>;
  /** Flush any pending late cancel error events immediately (via timer). */
  getCurrentUtterance: () => FakeSpeechSynthesisUtterance | null;
  restore: () => void;
}

/**
 * Installs a realistic fake `window.speechSynthesis` and
 * `window.SpeechSynthesisUtterance` where:
 * - events fire asynchronously (never synchronously inside speak/cancel)
 * - `cancel()` schedules a late `onerror({ error: 'canceled' })` like Chrome
 * - task boundaries are tracked so tests can verify cancel->speak separation
 */
export function installFakeSpeechSynthesis(
  initialVoices: SpeechSynthesisVoice[] = [],
  options: { cancelErrorDelayMs?: number } = {},
): FakeSpeechSynthesisController {
  const cancelErrorDelayMs = options.cancelErrorDelayMs ?? 15;
  const originalSynth = Object.getOwnPropertyDescriptor(
    window,
    'speechSynthesis',
  );
  const originalUtterance = Object.getOwnPropertyDescriptor(
    window,
    'SpeechSynthesisUtterance',
  );

  let voices: SpeechSynthesisVoice[] = [...initialVoices];
  const listeners = new Set<EventListenerOrEventListenerObject>();
  const spoken: FakeSpeechSynthesisUtterance[] = [];
  const calls: SynthCall[] = [];
  let queue: FakeSpeechSynthesisUtterance[] = [];
  let current: FakeSpeechSynthesisUtterance | null = null;
  let speaking = false;
  let pending = false;
  let paused = false;
  let taskId = 0;
  let taskBumpScheduled = false;

  const bumpTaskOnNextMacrotask = () => {
    if (taskBumpScheduled) return;
    taskBumpScheduled = true;
    setTimeout(() => {
      taskId += 1;
      taskBumpScheduled = false;
    }, 0);
  };

  const getVoicesSpy = vi.fn(() => [...voices]);
  const pauseSpy = vi.fn();
  const resumeSpy = vi.fn();

  const startUtterance = (utterance: FakeSpeechSynthesisUtterance) => {
    current = utterance;
    speaking = true;
    pending = queue.length > 0;
    queueMicrotask(() => {
      if (current === utterance) {
        utterance.onstart?.(new Event('start'));
      }
    });
  };

  const speakSpy = vi.fn((utterance: FakeSpeechSynthesisUtterance) => {
    bumpTaskOnNextMacrotask();
    calls.push({ type: 'speak', utterance, taskId });
    spoken.push(utterance);
    if (!current) {
      startUtterance(utterance);
    } else {
      queue.push(utterance);
      pending = true;
    }
  });

  const cancelSpy = vi.fn(() => {
    bumpTaskOnNextMacrotask();
    calls.push({ type: 'cancel', taskId });
    const cancelled: FakeSpeechSynthesisUtterance[] = [];
    if (current) cancelled.push(current);
    cancelled.push(...queue);
    current = null;
    queue = [];
    speaking = false;
    pending = false;
    paused = false;

    // Chrome fires late error('canceled') asynchronously on cancelled utterances.
    for (const utt of cancelled) {
      setTimeout(() => {
        utt.onerror?.({ error: 'canceled' });
      }, cancelErrorDelayMs);
    }
  });

  const synth = {
    get speaking() {
      return speaking;
    },
    get pending() {
      return pending;
    },
    get paused() {
      return paused;
    },
    onvoiceschanged: null as ((this: SpeechSynthesis, ev: Event) => any) | null,
    getVoices: getVoicesSpy,
    speak: speakSpy,
    cancel: cancelSpy,
    pause: pauseSpy,
    resume: resumeSpy,
    addEventListener: vi.fn(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'voiceschanged') {
          listeners.add(listener);
        }
      },
    ),
    removeEventListener: vi.fn(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'voiceschanged') {
          listeners.delete(listener);
        }
      },
    ),
    dispatchEvent: vi.fn((event: Event) => {
      if (event.type === 'voiceschanged') {
        listeners.forEach((listener) => {
          if (typeof listener === 'function') {
            listener(event);
          } else {
            listener.handleEvent(event);
          }
        });
        synth.onvoiceschanged?.call(synth as unknown as SpeechSynthesis, event);
      }
      return true;
    }),
  } as unknown as SpeechSynthesis;

  Object.defineProperty(window, 'speechSynthesis', {
    value: synth,
    configurable: true,
    writable: true,
  });

  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    value: FakeSpeechSynthesisUtterance,
    configurable: true,
    writable: true,
  });

  const setVoices = (nextVoices: SpeechSynthesisVoice[], emitEvent = true) => {
    voices = [...nextVoices];
    if (emitEvent) {
      synth.dispatchEvent(new Event('voiceschanged'));
    }
  };

  const finishCurrent = () =>
    new Promise<void>((resolve) => {
      const target = current;
      if (!target) {
        resolve();
        return;
      }
      current = null;
      speaking = false;
      pending = queue.length > 0;
      setTimeout(() => {
        target.onend?.(new Event('end'));
        if (!current && queue.length > 0) {
          const next = queue.shift()!;
          startUtterance(next);
        }
        resolve();
      }, 0);
    });

  const failCurrent = (error = 'synthesis-failed') =>
    new Promise<void>((resolve) => {
      const target = current;
      if (!target) {
        resolve();
        return;
      }
      current = null;
      speaking = false;
      pending = false;
      queue = [];
      setTimeout(() => {
        target.onerror?.({ error });
        resolve();
      }, 0);
    });

  const restore = () => {
    if (originalSynth) {
      Object.defineProperty(window, 'speechSynthesis', originalSynth);
    } else {
      delete (window as unknown as Record<string, unknown>).speechSynthesis;
    }
    if (originalUtterance) {
      Object.defineProperty(
        window,
        'SpeechSynthesisUtterance',
        originalUtterance,
      );
    } else {
      delete (window as unknown as Record<string, unknown>)
        .SpeechSynthesisUtterance;
    }
  };

  return {
    synth,
    spoken,
    calls,
    getVoicesSpy,
    speakSpy,
    cancelSpy,
    pauseSpy,
    resumeSpy,
    setVoices,
    finishCurrent,
    failCurrent,
    getCurrentUtterance: () => current,
    restore,
  };
}
