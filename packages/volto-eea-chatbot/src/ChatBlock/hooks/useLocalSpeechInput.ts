/**
 * On-device speech recognition for the chatbot composer.
 *
 * Everything here is gated on the browser being able to process speech
 * **locally**: the composer offers no microphone where recognition would leave
 * the device. Availability is a four-valued status, not a boolean, and the
 * recogniser is never started on a language whose model is missing — that
 * failure arrives a millisecond later with no `end` event to recover from.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type SpeechAvailability =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable';

const AVAILABILITY_VALUES: SpeechAvailability[] = [
  'available',
  'downloadable',
  'downloading',
  'unavailable',
];

/** Failures the visitor can act on; everything else is an ordinary stop. */
const ACTIONABLE_ERRORS = ['not-allowed', 'audio-capture'];

/** Bounded wait for a download someone else started. */
const MAX_PROGRESS_POLLS = 60;

interface RecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
}

interface RecognitionErrorLike {
  error?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: RecognitionErrorLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
  available?: (options: {
    langs: string[];
    processLocally: boolean;
  }) => Promise<string>;
  install?: (options: {
    langs: string[];
    processLocally: boolean;
  }) => Promise<boolean>;
}

/**
 * The recognition constructor, but only when the browser can genuinely
 * recognize speech on this device. Anything less is treated as "cannot do this
 * locally", so no recording is ever offered that might be uploaded.
 */
export function getLocalSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') {
    return null;
  }

  const speechWindow = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    isSecureContext?: boolean;
  };
  const recognition = speechWindow.SpeechRecognition;

  if (!recognition) {
    return null;
  }
  if (!('processLocally' in recognition.prototype)) {
    return null;
  }
  if (typeof recognition.available !== 'function') {
    return null;
  }
  if (typeof recognition.install !== 'function') {
    return null;
  }
  // Fail closed: an unknown secure-context flag is not a yes.
  if (speechWindow.isSecureContext !== true) {
    return null;
  }

  return recognition;
}

const normaliseAvailability = (status: unknown): SpeechAvailability =>
  AVAILABILITY_VALUES.includes(status as SpeechAvailability)
    ? (status as SpeechAvailability)
    : 'unavailable';

const isActionable = (code: string): boolean =>
  ACTIONABLE_ERRORS.includes(code);

export interface UseLocalSpeechInputOptions {
  /** BCP-47 tag; the language of the page. */
  lang: string;
  onFinalTranscript?: (transcript: string) => void;
  onInterimTranscript?: (transcript: string) => void;
  onModelInstalled?: () => void;
  /** Fires when a session actually starts, after the browser's start event. */
  onStart?: () => void;
  /** Fires once when a session ends for any reason: stop, failure or abort. */
  onEnd?: () => void;
  /** When false nothing is queried, installed or started. */
  enabled?: boolean;
  /** How often to re-read availability while a download is in progress. */
  progressPollMs?: number;
}

export interface UseLocalSpeechInputResult {
  isSupported: boolean;
  availability: SpeechAvailability | null;
  isPreparing: boolean;
  isListening: boolean;
  hasOpenSession: boolean;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  abort: () => void;
  dismissError: () => void;
}

export function useLocalSpeechInput({
  lang,
  onFinalTranscript,
  onInterimTranscript,
  onModelInstalled,
  onStart,
  onEnd,
  enabled = true,
  progressPollMs = 1000,
}: UseLocalSpeechInputOptions): UseLocalSpeechInputResult {
  const recognitionCtor = useMemo(getLocalSpeechRecognition, []);
  // Capability is a property of the browser, not of the editor's toggle, so it
  // stays true when `enabled` is false and the toggle can be flipped back.
  const [isSupported, setIsSupported] = useState(Boolean(recognitionCtor));
  const [availability, setAvailability] = useState<SpeechAvailability | null>(
    null,
  );
  const [isPreparing, setIsPreparing] = useState(false);
  const [isListening, setIsListening] = useState(false);
  /**
   * True from construction until the browser ends the session. A graceful stop
   * clears `isListening` immediately but keeps this true, because a final
   * result can still arrive and must not be able to overwrite typed text.
   */
  const [hasOpenSession, setHasOpenSession] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const langRef = useRef(lang);
  langRef.current = lang;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const installRef = useRef<{ lang: string; promise: Promise<void> } | null>(
    null,
  );
  // Whether the pending wait for a model should end in a recording.
  const autoStartRef = useRef(false);
  // "Stopped" is only honest for a session that actually started.
  const startedRef = useRef(false);
  const onFinalRef = useRef(onFinalTranscript);
  const onInterimRef = useRef(onInterimTranscript);
  const onModelInstalledRef = useRef(onModelInstalled);
  const onStartRef = useRef(onStart);
  const onEndRef = useRef(onEnd);
  onFinalRef.current = onFinalTranscript;
  onInterimRef.current = onInterimTranscript;
  onModelInstalledRef.current = onModelInstalled;
  onStartRef.current = onStart;
  onEndRef.current = onEnd;

  const readAvailability =
    useCallback(async (): Promise<SpeechAvailability | null> => {
      if (!enabled || !recognitionCtor?.available) {
        return null;
      }

      try {
        const status = await recognitionCtor.available({
          langs: [lang],
          processLocally: true,
        });
        const resolved = normaliseAvailability(status);
        // A late answer for a language the page has moved away from must not
        // be written over the current one.
        if (langRef.current !== lang) {
          return null;
        }
        if (mountedRef.current) {
          setAvailability(resolved);
        }
        return resolved;
      } catch {
        // Cannot verify local processing: offer nothing.
        if (mountedRef.current) {
          setAvailability(null);
          setIsSupported(false);
        }
        return null;
      }
    }, [enabled, lang, recognitionCtor]);

  const detach = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (!recognition) {
      return;
    }
    recognition.onstart = null;
    recognition.onend = null;
    recognition.onresult = null;
    recognition.onerror = null;
  }, []);

  const handleResult = useCallback((event: RecognitionEventLike) => {
    const finals: string[] = [];
    let interim = '';

    for (
      let index = event.resultIndex;
      index < event.results.length;
      index += 1
    ) {
      const result = event.results[index];
      const transcript = result?.[0]?.transcript ?? '';
      if (result?.isFinal) {
        finals.push(transcript);
      } else {
        interim += transcript;
      }
    }

    if (finals.length) {
      onFinalRef.current?.(finals.join(' ').trim());
    }
    onInterimRef.current?.(interim.trim());
  }, []);

  const handleError = useCallback((event: RecognitionErrorLike) => {
    // An error can arrive before `start`, and then no `end` ever follows, so
    // the listening state must not depend on the end event.
    const code = event?.error ?? '';
    if (isActionable(code) && mountedRef.current) {
      setError(code);
    }
  }, []);

  const startRecognition = useCallback(() => {
    if (!recognitionCtor) {
      return;
    }
    // One session at a time: a rapid second press must not leak a recogniser.
    if (recognitionRef.current) {
      return;
    }

    const recognition = new recognitionCtor();
    recognition.lang = lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.processLocally = true;
    recognition.onstart = () => {
      if (!mountedRef.current) {
        return;
      }
      startedRef.current = true;
      setIsListening(true);
      onStartRef.current?.();
    };
    recognition.onend = () => {
      const started = startedRef.current;
      startedRef.current = false;
      detach();
      if (!mountedRef.current) {
        return;
      }
      setIsListening(false);
      setHasOpenSession(false);
      if (started) {
        onEndRef.current?.();
      }
    };
    recognition.onresult = handleResult;
    recognition.onerror = (event) => {
      const started = startedRef.current;
      startedRef.current = false;
      detach();
      if (!mountedRef.current) {
        return;
      }
      setIsListening(false);
      setHasOpenSession(false);
      handleError(event);
      // A failure can arrive before `start` and then no `end` follows, so the
      // end of the session is reported here too — but only if it had started.
      if (started) {
        onEndRef.current?.();
      }
    };

    recognitionRef.current = recognition;
    setHasOpenSession(true);

    try {
      recognition.start();
    } catch {
      startedRef.current = false;
      detach();
      setIsListening(false);
      setHasOpenSession(false);
    }
  }, [detach, handleError, handleResult, lang, recognitionCtor]);

  const cancelAutoStart = useCallback(() => {
    autoStartRef.current = false;
    setIsPreparing(false);
  }, []);

  const prepareAndStart = useCallback(() => {
    if (!recognitionCtor?.install) {
      return;
    }

    autoStartRef.current = true;
    setIsPreparing(true);

    // One install stays in flight for this language; a later press re-arms
    // the same wait rather than starting a second download.
    if (installRef.current?.lang === lang) {
      return;
    }

    // The call must happen inside the visitor's gesture, with the local flag
    // passed explicitly: without it the browser resolves `false` in a
    // millisecond and installs nothing at all.
    const promise = Promise.resolve(
      recognitionCtor.install({ langs: [lang], processLocally: true }),
    )
      .then(async (installed) => (installed ? await readAvailability() : null))
      .then((status) => status === 'available')
      .catch(() => false)
      .then((ready) => {
        // A completion from a language the visitor has moved away from must
        // not clear the wait for the new one, nor report its model.
        if (langRef.current !== lang || installRef.current?.lang !== lang) {
          return;
        }
        installRef.current = null;
        if (!mountedRef.current) {
          return;
        }
        if (ready) {
          onModelInstalledRef.current?.();
          return;
        }
        cancelAutoStart();
      });

    installRef.current = { lang, promise };
  }, [cancelAutoStart, lang, readAvailability, recognitionCtor]);

  // A download in progress is waited out on a bounded interval, whether it was
  // started here or by another tab.
  useEffect(() => {
    if (!enabled || availability !== 'downloading') {
      return undefined;
    }

    setIsPreparing(true);
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (attempts > MAX_PROGRESS_POLLS) {
        clearInterval(timer);
        cancelAutoStart();
        return;
      }
      readAvailability();
    }, progressPollMs);

    return () => clearInterval(timer);
  }, [
    availability,
    cancelAutoStart,
    enabled,
    progressPollMs,
    readAvailability,
  ]);

  // The model is in place and the visitor asked for it: record. Leaving the
  // waiting state for any other reason must still release the control, or a
  // download watched from the side would leave the microphone busy forever.
  useEffect(() => {
    if (availability === null || availability === 'downloading') {
      return;
    }

    if (availability === 'available' && autoStartRef.current) {
      autoStartRef.current = false;
      setIsPreparing(false);
      startRecognition();
      return;
    }

    setIsPreparing(false);
  }, [availability, startRecognition]);

  const start = useCallback(async () => {
    if (!enabled || !recognitionCtor || !isSupported) {
      return;
    }

    if (isPreparing) {
      // Second press cancels the wait the visitor asked for; a wait that was
      // already running before the first press is only now armed.
      if (autoStartRef.current) {
        cancelAutoStart();
      } else {
        autoStartRef.current = true;
      }
      return;
    }

    setError(null);

    const status = availability ?? (await readAvailability());

    if (status === 'available') {
      startRecognition();
      return;
    }

    if (status === 'downloading') {
      autoStartRef.current = true;
      setIsPreparing(true);
      return;
    }

    if (status === 'downloadable') {
      prepareAndStart();
    }
  }, [
    availability,
    cancelAutoStart,
    enabled,
    isPreparing,
    isSupported,
    prepareAndStart,
    readAvailability,
    recognitionCtor,
    startRecognition,
  ]);

  const stop = useCallback(() => {
    if (isPreparing) {
      cancelAutoStart();
    }

    const recognition = recognitionRef.current;
    if (!recognition) {
      return;
    }
    // Handlers stay attached: a graceful stop can still flush one final
    // transcript, which onend then detaches. Only abort drops them at once.
    setIsListening(false);
    recognition.stop();
  }, [cancelAutoStart, isPreparing]);

  const abort = useCallback(() => {
    cancelAutoStart();
    const recognition = recognitionRef.current;
    const started = startedRef.current;
    startedRef.current = false;
    detach();
    if (mountedRef.current) {
      setIsListening(false);
      setHasOpenSession(false);
    }
    recognition?.abort();
    if (started && mountedRef.current) {
      onEndRef.current?.();
    }
  }, [cancelAutoStart, detach]);

  const dismissError = useCallback(() => setError(null), []);

  const abortRef = useRef(abort);
  abortRef.current = abort;

  useEffect(() => {
    mountedRef.current = true;

    if (enabled && recognitionCtor) {
      readAvailability();
    }

    return () => {
      mountedRef.current = false;
      abortRef.current();
    };
  }, [enabled, readAvailability, recognitionCtor]);

  return {
    isSupported: enabled && isSupported,
    availability,
    isPreparing,
    isListening,
    hasOpenSession,
    error,
    start,
    stop,
    abort,
    dismissError,
  };
}
