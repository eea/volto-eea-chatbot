import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  detectLanguageWithTimeout,
  getLanguageDetectorApi,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudLanguage';
import {
  readAloudPlayer,
  type ReadAloudPlayer,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudPlayer';
import {
  markdownToPlainText,
  markdownToSentences,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudText';
import {
  getLocalVoices,
  normaliseBcp47,
  pickLocalVoice,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudVoices';
import { toSpeechLanguage } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/speechLanguages';

function getSpeechSynthesisApi(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  const synth = window.speechSynthesis;
  if (
    !synth ||
    typeof synth.getVoices !== 'function' ||
    typeof synth.speak !== 'function' ||
    typeof synth.cancel !== 'function' ||
    typeof window.SpeechSynthesisUtterance !== 'function'
  ) {
    return null;
  }
  return synth;
}

export interface UseReadAloudOptions {
  id: string;
  text: string;
  pageLocale?: string;
  onStart?: (lang: string) => void;
  player?: ReadAloudPlayer;
}

export interface UseReadAloudResult {
  isAvailable: boolean;
  isPlaying: boolean;
  noVoiceForLanguage: boolean;
  start: () => void;
  stop: () => void;
}

export function useReadAloud({
  id,
  text,
  pageLocale,
  onStart,
  player = readAloudPlayer,
}: UseReadAloudOptions): UseReadAloudResult {
  // Always starts empty so SSR and initial hydration render match.
  const [localVoices, setLocalVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [noVoiceForLanguage, setNoVoiceForLanguage] = useState(false);

  const snapshot = useSyncExternalStore(
    player.subscribe,
    player.getSnapshot,
    player.getServerSnapshot,
  );

  const mountedRef = useRef(true);
  const localVoicesRef = useRef(localVoices);
  localVoicesRef.current = localVoices;
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;

  const plainText = useMemo(() => markdownToPlainText(text || ''), [text]);

  useEffect(() => {
    mountedRef.current = true;

    const synth = getSpeechSynthesisApi();
    if (!synth) {
      setLocalVoices([]);
      return () => {
        mountedRef.current = false;
      };
    }

    const updateVoices = () => {
      if (!mountedRef.current) return;
      const nextLocal = getLocalVoices(synth.getVoices());
      setLocalVoices(nextLocal);
      if (nextLocal.length > 0) {
        setNoVoiceForLanguage(false);
      }
    };

    updateVoices();

    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', updateVoices);
    }

    return () => {
      mountedRef.current = false;
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', updateVoices);
      }
      player.stopIfActive(id);
    };
  }, [id, player]);

  useEffect(() => {
    setNoVoiceForLanguage(false);
  }, [text, pageLocale]);

  const startWithLanguage = useCallback(
    (
      targetLang: string,
      voices: readonly SpeechSynthesisVoice[],
      requestToken?: number,
    ) => {
      const voice = pickLocalVoice(voices, targetLang);
      if (!voice) {
        if (mountedRef.current) {
          setNoVoiceForLanguage(true);
        }
        return;
      }

      if (mountedRef.current) {
        setNoVoiceForLanguage(false);
      }

      const resolvedLang = normaliseBcp47(voice.lang) || targetLang;
      const sentences = markdownToSentences(text || '', {
        locale: resolvedLang,
      });
      if (sentences.length === 0) {
        return;
      }

      const started = player.play(
        id,
        sentences,
        {
          lang: resolvedLang,
          voice,
        },
        requestToken,
      );
      if (started) {
        onStartRef.current?.(resolvedLang);
      }
    },
    [id, player, text],
  );

  const start = useCallback(() => {
    if (!plainText) return;

    const synth = getSpeechSynthesisApi();
    if (!synth) return;

    const freshLocal = getLocalVoices(synth.getVoices());
    const voicesToUse =
      freshLocal.length > 0 ? freshLocal : localVoicesRef.current;
    const pageLang = toSpeechLanguage(pageLocale);
    const detectorApi = getLanguageDetectorApi();

    // iOS/Safari path: when LanguageDetector is absent, reach speak()
    // synchronously inside the click handler with no await and no timer.
    if (!detectorApi) {
      startWithLanguage(pageLang, voicesToUse);
      return;
    }

    const requestToken = player.beginStartRequest();

    detectLanguageWithTimeout(detectorApi, plainText, pageLang).then(
      (resolvedLang) => {
        if (
          !mountedRef.current ||
          !player.isStartRequestCurrent(requestToken)
        ) {
          return;
        }
        const latestLocal = getLocalVoices(synth.getVoices());
        const availableVoices =
          latestLocal.length > 0 ? latestLocal : localVoicesRef.current;
        startWithLanguage(resolvedLang, availableVoices, requestToken);
      },
    );
  }, [pageLocale, plainText, player, startWithLanguage]);

  const stop = useCallback(() => {
    player.stopIfActive(id);
  }, [id, player]);

  const isPlaying = snapshot.activeId === id && snapshot.status === 'playing';
  const isAvailable = localVoices.length > 0 && Boolean(plainText);

  return {
    isAvailable,
    isPlaying,
    noVoiceForLanguage,
    start,
    stop,
  };
}
