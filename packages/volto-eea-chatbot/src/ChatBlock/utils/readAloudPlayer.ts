import { normaliseBcp47 } from './readAloudVoices';

const CANCEL_SPEAK_DELAY_MS = 50;

export type ReadAloudStatus = 'idle' | 'playing';

export interface ReadAloudSnapshot {
  status: ReadAloudStatus;
  activeId: string | null;
  currentIndex: number;
}

export interface ReadAloudPlayOptions {
  lang: string;
  voice: SpeechSynthesisVoice;
}

export interface ReadAloudPlayer {
  beginStartRequest: () => number;
  isStartRequestCurrent: (token: number) => boolean;
  play: (
    id: string,
    chunks: readonly string[],
    options: ReadAloudPlayOptions,
    requestToken?: number,
  ) => boolean;
  stop: () => void;
  stopIfActive: (id: string) => void;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ReadAloudSnapshot;
  getServerSnapshot: () => ReadAloudSnapshot;
}

const SERVER_SNAPSHOT: ReadAloudSnapshot = Object.freeze({
  status: 'idle',
  activeId: null,
  currentIndex: 0,
});

function getSynthesis(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  const synth = window.speechSynthesis;
  if (
    !synth ||
    typeof synth.speak !== 'function' ||
    typeof synth.cancel !== 'function'
  ) {
    return null;
  }
  return synth;
}

function getUtteranceCtor(): typeof SpeechSynthesisUtterance | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.SpeechSynthesisUtterance;
  return typeof Ctor === 'function' ? Ctor : null;
}

/**
 * Framework-free speech synthesis player.
 *
 * Manages one active playback run at a time, using a monotonic run id so late
 * `error`/`end` events from cancelled utterances cannot advance or reset a
 * newer run, and a start-request token so the newest async click wins. Never
 * uses remote or browser-default voices.
 */
export function createReadAloudPlayer(): ReadAloudPlayer {
  let snapshot: ReadAloudSnapshot = {
    status: 'idle',
    activeId: null,
    currentIndex: 0,
  };

  let chunks: string[] = [];
  let lang = '';
  let voice: SpeechSynthesisVoice | null = null;
  let runId = 0;
  let startRequestToken = 0;
  let pendingStartToken: number | null = null;
  // Kept referenced so Chrome does not garbage-collect the utterance and drop its end event.
  let currentUtterance: SpeechSynthesisUtterance | null = null;
  let speakTimer: ReturnType<typeof setTimeout> | null = null;
  let lastCancelAt = 0;
  let lastCancelledSynth: SpeechSynthesis | null = null;
  let pageHideAttached = false;
  const listeners = new Set<() => void>();

  const notify = () => {
    listeners.forEach((listener) => listener());
  };

  const setSnapshot = (next: Partial<ReadAloudSnapshot>) => {
    snapshot = { ...snapshot, ...next };
    notify();
  };

  const clearSpeakTimer = () => {
    if (speakTimer !== null) {
      clearTimeout(speakTimer);
      speakTimer = null;
    }
  };

  const isInCancelCooldown = (synth: SpeechSynthesis): boolean =>
    lastCancelledSynth === synth &&
    Date.now() - lastCancelAt < CANCEL_SPEAK_DELAY_MS;

  const markCancelCooldown = (synth: SpeechSynthesis) => {
    lastCancelledSynth = synth;
    lastCancelAt = Date.now();
  };

  const handlePageHide = () => {
    stop();
  };

  const attachPageHide = () => {
    if (pageHideAttached || typeof window === 'undefined') return;
    window.addEventListener('pagehide', handlePageHide);
    pageHideAttached = true;
  };

  const detachPageHide = () => {
    if (!pageHideAttached || typeof window === 'undefined') return;
    window.removeEventListener('pagehide', handlePageHide);
    pageHideAttached = false;
  };

  const resetToIdle = () => {
    clearSpeakTimer();
    if (pendingStartToken === null) {
      detachPageHide();
    }
    currentUtterance = null;
    chunks = [];
    lang = '';
    voice = null;
    setSnapshot({
      status: 'idle',
      activeId: null,
      currentIndex: 0,
    });
  };

  const speakCurrent = (expectedRunId: number) => {
    if (expectedRunId !== runId || snapshot.status !== 'playing') {
      return;
    }

    const synth = getSynthesis();
    const UtteranceCtor = getUtteranceCtor();
    const text = chunks[snapshot.currentIndex];
    if (
      !synth ||
      !UtteranceCtor ||
      !voice ||
      voice.localService !== true ||
      !text
    ) {
      resetToIdle();
      return;
    }

    const utterance = new UtteranceCtor(text);
    utterance.voice = voice;
    utterance.lang = normaliseBcp47(voice.lang) || normaliseBcp47(lang);

    utterance.onend = () => {
      if (expectedRunId !== runId) return;
      if (currentUtterance === utterance) {
        currentUtterance = null;
      }
      const nextIndex = snapshot.currentIndex + 1;
      if (nextIndex < chunks.length) {
        setSnapshot({ currentIndex: nextIndex });
        speakCurrent(expectedRunId);
      } else {
        resetToIdle();
      }
    };

    utterance.onerror = () => {
      if (expectedRunId !== runId) return;
      resetToIdle();
    };

    currentUtterance = utterance;

    try {
      synth.speak(utterance);
    } catch {
      if (expectedRunId === runId) {
        resetToIdle();
      }
    }
  };

  const scheduleSpeak = (expectedRunId: number) => {
    clearSpeakTimer();
    speakTimer = setTimeout(() => {
      speakTimer = null;
      speakCurrent(expectedRunId);
    }, CANCEL_SPEAK_DELAY_MS);
  };

  const cancelSynth = (synth: SpeechSynthesis) => {
    currentUtterance = null;
    markCancelCooldown(synth);
    synth.cancel();
  };

  const beginStartRequest = (): number => {
    startRequestToken += 1;
    pendingStartToken = startRequestToken;
    attachPageHide();
    return startRequestToken;
  };

  const isStartRequestCurrent = (token: number): boolean =>
    token === startRequestToken;

  const play = (
    id: string,
    nextChunks: readonly string[],
    options: ReadAloudPlayOptions,
    requestToken?: number,
  ): boolean => {
    if (requestToken !== undefined && requestToken !== startRequestToken) {
      return false;
    }

    const synth = getSynthesis();
    const UtteranceCtor = getUtteranceCtor();
    const cleaned = nextChunks.filter((chunk) =>
      Boolean(chunk && chunk.trim()),
    );
    if (
      !synth ||
      !UtteranceCtor ||
      cleaned.length === 0 ||
      !options.voice ||
      options.voice.localService !== true
    ) {
      return false;
    }

    const needsCancel =
      snapshot.status === 'playing' ||
      speakTimer !== null ||
      Boolean(synth.speaking) ||
      Boolean(synth.pending);

    if (requestToken === undefined) {
      startRequestToken += 1;
    }
    pendingStartToken = null;

    runId += 1;
    const activeRunId = runId;
    clearSpeakTimer();

    chunks = cleaned;
    lang = normaliseBcp47(options.voice.lang) || normaliseBcp47(options.lang);
    voice = options.voice;

    attachPageHide();
    setSnapshot({
      status: 'playing',
      activeId: id,
      currentIndex: 0,
    });

    if (needsCancel) {
      cancelSynth(synth);
      scheduleSpeak(activeRunId);
    } else if (isInCancelCooldown(synth)) {
      scheduleSpeak(activeRunId);
    } else {
      // First speak while idle: call synchronously in the gesture for iOS.
      speakCurrent(activeRunId);
    }

    return true;
  };

  const stop = () => {
    startRequestToken += 1;
    pendingStartToken = null;
    if (snapshot.status === 'idle' && speakTimer === null) {
      detachPageHide();
      return;
    }

    const wasPlaying = snapshot.status === 'playing';
    runId += 1;
    clearSpeakTimer();

    const synth = getSynthesis();
    if (
      synth &&
      (wasPlaying || Boolean(synth.speaking) || Boolean(synth.pending))
    ) {
      cancelSynth(synth);
    }

    resetToIdle();
  };

  const stopIfActive = (id: string) => {
    if (snapshot.activeId === id) {
      stop();
    }
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => snapshot;
  const getServerSnapshot = () => SERVER_SNAPSHOT;

  return {
    beginStartRequest,
    isStartRequestCurrent,
    play,
    stop,
    stopIfActive,
    subscribe,
    getSnapshot,
    getServerSnapshot,
  };
}

/** Module-level singleton shared across all chat blocks on the page. */
export const readAloudPlayer: ReadAloudPlayer = createReadAloudPlayer();

export const stopReadAloud = (): void => {
  readAloudPlayer.stop();
};
