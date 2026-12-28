import React, {
  useRef,
  useEffect,
  useState,
  useMemo,
  useCallback,
} from 'react';
import { useHistory } from 'react-router-dom';
import type { Persona } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import { Button, Form } from 'semantic-ui-react';
import { injectLazyLibs } from '@plone/volto/helpers/Loadable';
import { trackEvent } from '@eeacms/volto-matomo/utils';
import { FormattedMessage, defineMessages, useIntl } from 'react-intl';

import { ChatMessage } from '.';
import AutoResizeTextarea from '@eeacms/volto-eea-chatbot/ChatBlock/components/AutoResizeTextarea';
import QualityCheckToggle from '@eeacms/volto-eea-chatbot/ChatBlock/components/QualityCheckToggle';
import EmptyState from '@eeacms/volto-eea-chatbot/ChatBlock/components/EmptyState';
import { useChatController } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks';
import McpToolSelector from '@eeacms/volto-eea-chatbot/ChatBlock/components/McpToolSelector';
import AssistantSelector from '@eeacms/volto-eea-chatbot/ChatBlock/components/AssistantSelector';
import DeepResearchButton from '@eeacms/volto-eea-chatbot/ChatBlock/components/DeepResearchButton';
import SpeechInputButton from '@eeacms/volto-eea-chatbot/ChatBlock/components/SpeechInputButton';
import SpeechInputNotice from '@eeacms/volto-eea-chatbot/ChatBlock/components/SpeechInputNotice';
import { useLocalSpeechInput } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks/useLocalSpeechInput';
import {
  appendCommitted,
  composeSpeechDraft,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/speechDraft';
import type { SpeechDraftParts } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/speechDraft';
import { toSpeechLanguage } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/speechLanguages';
import {
  readAloudPlayer,
  stopReadAloud,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudPlayer';
import { prepareLanguageDetector } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/readAloudLanguage';
import SVGIcon from '@eeacms/volto-eea-chatbot/ChatBlock/components/Icon';
import PenIcon from '@eeacms/volto-eea-chatbot/icons/square-pen.svg';
import StopIcon from '@eeacms/volto-eea-chatbot/icons/stop.svg';
import ExternalLinkIcon from '@eeacms/volto-eea-chatbot/icons/external-link.svg';
import {
  getSharedChatSession,
  deserializeChatSession,
} from '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService';
import { urlWithoutParams } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/urlParams';

import '@eeacms/volto-eea-chatbot/ChatBlock/style.less';

interface ChatWindowProps {
  block_id?: string;
  persona: Persona;
  assistantOptions?: { id: string; name: string }[];
  activeAssistantId?: string | null;
  canSubmitForSelection?: boolean;
  onSelectAssistant?: (id: string) => void;
  onAdoptAssistant?: (id: string | number | null | undefined) => void;
  rehypePrism?: any;
  remarkGfm?: any;
  placeholderPrompt?: string;
  isEditMode?: boolean;
  height?: string;
  qgenAsistantId?: number;
  enableQgen?: boolean;
  enableFeedback?: boolean;
  stopButton?: 'disabled' | 'input' | 'floating' | 'message_loader';
  enableStopButton?: boolean;
  scrollToInput?: boolean;
  feedbackReasons?: string[];
  qualityCheck?: string;
  qualityCheckStages?: string[];
  qualityCheckContext?: string;
  noSupportDocumentsMessage?: string;
  totalFailMessage?: string;
  enableShowTotalFailMessage?: boolean;
  deepResearch?: string;
  showAssistantTitle?: boolean;
  showAssistantDescription?: boolean;
  starterPromptsPosition?: 'top' | 'bottom';
  enableMatomoTracking?: boolean;
  onDemandInputToggle?: boolean;
  maxContextSegments?: number;
  batchSize?: number;
  chunkEvidenceWindow?: number;
  onyxVersion?: '2' | '3';
  enableDownload?: boolean;
  enableExport?: boolean;
  enableShare?: boolean;
  enableSpeechInput?: boolean;
  enableReadAloud?: boolean;
  enableToolSelection?: boolean;
  allowedTools?: (number | string)[];
  defaultEnabledTools?: (number | string)[];
  contextBudgetChars?: number | string;
  isPlaywrightTest?: boolean;
  initialQuery?: string | null;
  initialDeepResearch?: string | null;
  initialChatSessionId?: string | null;
  [key: string]: any;
}

const speechMessages = defineMessages({
  disclosure: {
    id: 'Voice input is transcribed on your device by your browser. Your recording is not sent to EEA. The first time you use it, your browser downloads a small speech model for your language.',
    defaultMessage:
      'Voice input is transcribed on your device by your browser. Your recording is not sent to EEA. The first time you use it, your browser downloads a small speech model for your language.',
  },
  blocked: {
    id: 'Microphone access is blocked. Allow microphone access in your browser to use voice input.',
    defaultMessage:
      'Microphone access is blocked. Allow microphone access in your browser to use voice input.',
  },
  noDevice: {
    id: 'No microphone was found on this device.',
    defaultMessage: 'No microphone was found on this device.',
  },
  installing: {
    id: 'Downloading the on-device speech model (one-time)…',
    defaultMessage: 'Downloading the on-device speech model (one-time)…',
  },
});

// Only these two codes are actionable, and each has its own explanation: an
// unknown code must not be reported as a missing microphone.
const SPEECH_ERROR_COPY = {
  'not-allowed': speechMessages.blocked,
  'audio-capture': speechMessages.noDevice,
};

const getSpeechButtonState = ({
  availability,
  isPreparing,
  isListening,
}: {
  availability: string | null;
  isPreparing: boolean;
  isListening: boolean;
}): 'idle' | 'preparing' | 'recording' | 'unavailable' => {
  if (isPreparing) {
    return 'preparing';
  }
  if (isListening) {
    return 'recording';
  }
  if (availability === 'unavailable') {
    return 'unavailable';
  }
  return 'idle';
};

function ChatWindow({
  block_id,
  persona,
  rehypePrism,
  remarkGfm,
  placeholderPrompt = 'Ask a question',
  isEditMode,
  isPlaywrightTest,
  initialQuery,
  initialDeepResearch,
  initialChatSessionId,
  assistantOptions = [],
  activeAssistantId,
  canSubmitForSelection = true,
  onSelectAssistant,
  onAdoptAssistant,
  ...data
}: ChatWindowProps) {
  const {
    height,
    qgenAsistantId,
    enableQgen,
    enableFeedback = true,
    stopButton,
    enableStopButton = true,
    scrollToInput,
    feedbackReasons,
    qualityCheck = 'disabled',
    qualityCheckStages = [],
    qualityCheckContext = 'citations',
    noSupportDocumentsMessage,
    totalFailMessage,
    enableShowTotalFailMessage,
    deepResearch,
    showAssistantTitle,
    showAssistantDescription,
    starterPromptsPosition = 'top',
    enableMatomoTracking = true,
    onDemandInputToggle = true,
    maxContextSegments = 0,
    batchSize,
    chunkEvidenceWindow,
    onyxVersion = '3',
    enableToolSelection = false,
    allowedTools,
    defaultEnabledTools,
    contextBudgetChars,
    hideSourcesTab,
    extraRemarkPlugins,
    extraMarkdownComponents,
    extraRehypePlugins,
  } = data;

  const isDownloadEnabled = Boolean(data.enableDownload ?? data.enableExport);

  const isShareEnabled = Boolean(data.enableShare);

  const isReadAloudEnabled = Boolean(data.enableReadAloud);

  const stopButtonSetting:
    | 'disabled'
    | 'input'
    | 'floating'
    | 'message_loader' =
    stopButton || (enableStopButton === false ? 'disabled' : 'floating');

  const [qualityCheckEnabled, setQualityCheckEnabled] = useState(
    onDemandInputToggle ?? true,
  );

  const showDeepResearchToggle =
    deepResearch === 'user_on' || deepResearch === 'user_off';

  useEffect(() => {
    if (isEditMode && qualityCheck === 'ondemand_toggle') {
      setQualityCheckEnabled(onDemandInputToggle ?? true);
    }
  }, [onDemandInputToggle, qualityCheck, isEditMode]);

  // Memoize libs object to prevent recreation on every render
  const libs = useMemo(
    () => ({ rehypePrism, remarkGfm }),
    [rehypePrism, remarkGfm],
  );

  const {
    onSubmit,
    onFetchRelatedQuestions,
    messages,
    isStreaming,
    isFetchingRelatedQuestions,
    clearChat,
    loadChatSession,
    cancelStreaming,
    setIsDeepResearchEnabled,
    isDeepResearchEnabled,
    chatSessionId,
    selectedToolIds,
    toggleTool,
    enableTool,
    availableTools,
    contextTruncated,
  } = useChatController({
    personaId: persona.id,
    persona,
    qgenAsistantId,
    enableQgen,
    deepResearch,
    onyxVersion,
    enableToolSelection: Boolean(enableToolSelection),
    allowedToolIds: allowedTools,
    defaultEnabledToolIds: defaultEnabledTools,
    contextBudgetChars,
  });

  // Start on the right screen when the URL already carries a session or query,
  // so the landing page never paints for a frame before the effect takes over
  const hasInitialQuery = Boolean(initialQuery?.trim());
  const urlStatePendingRef = useRef(
    Boolean(initialChatSessionId) || hasInitialQuery,
  );
  const [showLandingPage, setShowLandingPage] = useState(
    !initialChatSessionId && !hasInitialQuery,
  );
  // Tells "navigated away from a shared session" apart from "plain mount"
  const previousSessionIdRef = useRef(initialChatSessionId);
  const [isSharedView, setIsSharedView] = useState(false);
  const [sharedSessionLoading, setSharedSessionLoading] = useState(
    Boolean(initialChatSessionId),
  );
  const [sharedSessionError, setSharedSessionError] = useState(false);
  const [sharedPartial, setSharedPartial] = useState(false);

  const history = useHistory();
  const intl = useIntl();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // The composer is controlled from here so dictation can write into it: text
  // arriving from the recogniser has nowhere to go in an uncontrolled field.
  const [draft, setDraft] = useState<string>(() =>
    initialChatSessionId && hasInitialQuery ? initialQuery || '' : '',
  );

  const isSpeechInputEnabled = Boolean(data.enableSpeechInput);

  // Dictation contributes to the draft instead of owning it: the base is what
  // was already typed, and the recogniser composes on top of that.
  const speechDraftRef = useRef<SpeechDraftParts>({
    base: '',
    committed: '',
  });
  // Read at the moment a session starts, which can be seconds after the press.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [hasShownSpeechDisclosure, setHasShownSpeechDisclosure] =
    useState(false);
  const [isSpeechDisclosureDismissed, setIsSpeechDisclosureDismissed] =
    useState(false);
  const speechLang = toSpeechLanguage(intl.locale);

  const composeSpeechInput = useCallback((interim: string = '') => {
    setDraft(composeSpeechDraft({ ...speechDraftRef.current, interim }));
  }, []);

  const trackSpeech = useCallback(
    (action: string) => {
      if (!enableMatomoTracking) {
        return;
      }
      trackEvent({
        category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
        action,
        name: speechLang,
      });
    },
    [enableMatomoTracking, persona?.name, speechLang],
  );

  const {
    isSupported: isSpeechInputSupported,
    availability: speechAvailability,
    isPreparing: isSpeechPreparing,
    isListening: isSpeechListening,
    hasOpenSession: isSpeechSessionOpen,
    error: speechError,
    start: startSpeechInput,
    stop: stopSpeechInput,
    abort: abortSpeechInput,
    dismissError: dismissSpeechError,
  } = useLocalSpeechInput({
    lang: speechLang,
    enabled: isSpeechInputEnabled && !isEditMode,
    onStart: () => {
      speechDraftRef.current = { base: draftRef.current.trim(), committed: '' };
      setHasShownSpeechDisclosure(true);
      trackSpeech('Chatbot: Voice input started');
    },
    onFinalTranscript: (transcript: string) => {
      speechDraftRef.current = appendCommitted(
        speechDraftRef.current,
        transcript,
      );
      composeSpeechInput();
    },
    onInterimTranscript: (transcript: string) => composeSpeechInput(transcript),
    onModelInstalled: () => trackSpeech('Chatbot: Speech model downloaded'),
    onEnd: () => trackSpeech('Chatbot: Voice input stopped'),
  });

  const resetSpeechDraft = useCallback(() => {
    speechDraftRef.current = { base: '', committed: '' };
  }, []);

  const stopAllSpeech = useCallback(() => {
    abortSpeechInput();
    resetSpeechDraft();
    stopReadAloud();
  }, [abortSpeechInput, resetSpeechDraft]);

  const handleSpeechPress = useCallback(() => {
    if (isSpeechListening) {
      stopSpeechInput();
      return;
    }

    stopReadAloud();
    startSpeechInput();
  }, [isSpeechListening, startSpeechInput, stopSpeechInput]);

  const handleDraftChange = useCallback(
    (next: string) => {
      if (isSpeechSessionOpen || isSpeechPreparing) {
        // Aborting rather than stopping: a graceful stop can still deliver one
        // final result, which would recompose the draft over what was typed.
        abortSpeechInput();
        resetSpeechDraft();
      }
      setDraft(next);
    },
    [
      abortSpeechInput,
      isSpeechPreparing,
      isSpeechSessionOpen,
      resetSpeechDraft,
    ],
  );

  useEffect(() => {
    if (isStreaming) {
      stopAllSpeech();
    }
  }, [isStreaming, stopAllSpeech]);

  const previousPersonaIdRef = useRef(persona?.id);
  useEffect(() => {
    if (previousPersonaIdRef.current !== persona?.id) {
      previousPersonaIdRef.current = persona?.id;
      stopReadAloud();
    }
  }, [persona?.id]);

  useEffect(() => {
    return history.listen(() => {
      stopReadAloud();
    });
  }, [history]);

  const speechActiveRef = useRef(false);
  speechActiveRef.current = isSpeechSessionOpen || isSpeechPreparing;

  useEffect(() => {
    if (!isSpeechInputEnabled || isEditMode) {
      return undefined;
    }
    return readAloudPlayer.subscribe(() => {
      if (
        readAloudPlayer.getSnapshot().status === 'playing' &&
        speechActiveRef.current
      ) {
        abortSpeechInput();
        resetSpeechDraft();
      }
    });
  }, [abortSpeechInput, isEditMode, isSpeechInputEnabled, resetSpeechDraft]);

  useEffect(() => {
    return () => {
      stopReadAloud();
    };
  }, []);

  const speechButtonState = getSpeechButtonState({
    availability: speechAvailability,
    isPreparing: isSpeechPreparing,
    isListening: isSpeechListening,
  });
  // Absent where the capability is missing or the editor turned it off;
  // present but disabled where only this language has no model.
  const showSpeechInput =
    isSpeechInputEnabled &&
    !isEditMode &&
    isSpeechInputSupported &&
    speechAvailability !== null;
  const chatWindowRef = useRef(null);
  const chatWindowEndRef = useRef(null);
  const hasTrackedContinuationRef = useRef(false);
  // Kept out of the load effect's deps: a new identity would cancel an
  // in-flight shared conversation.
  const onAdoptAssistantRef = useRef(onAdoptAssistant);

  useEffect(() => {
    onAdoptAssistantRef.current = onAdoptAssistant;
  }, [onAdoptAssistant]);

  // Load shared session from URL parameter on mount
  useEffect(() => {
    let isMounted = true;

    // Leaving a shared session URL (e.g. back navigation) must not strand the
    // loading state, and must bring the landing page back
    if (!initialChatSessionId) {
      setSharedSessionLoading(false);
      setSharedSessionError(false);
      setSharedPartial(false);
      if (!hasInitialQuery) {
        urlStatePendingRef.current = false;
        if (previousSessionIdRef.current) {
          setShowLandingPage(messages.length === 0);
        }
      }
      return () => {
        isMounted = false;
      };
    }

    if (messages.length === 0) {
      setSharedSessionLoading(true);
      setSharedSessionError(false);
      setSharedPartial(false);
      setShowLandingPage(false);

      getSharedChatSession(initialChatSessionId)
        .then((detail) => {
          if (!isMounted) return;
          urlStatePendingRef.current = false;
          const deserialized = deserializeChatSession(detail);
          loadChatSession(initialChatSessionId, deserialized);
          setSharedPartial(Boolean(detail?.partial));
          // The conversation belongs to whoever actually answered it, whatever
          // the URL asked for.
          onAdoptAssistantRef.current?.(detail?.persona_id);
          setIsSharedView(true);
          setSharedSessionLoading(false);
        })
        .catch((err) => {
          if (!isMounted) return;
          urlStatePendingRef.current = false;
          // eslint-disable-next-line no-console
          console.error('Failed to load shared conversation:', err);
          setSharedSessionError(true);
          setSharedPartial(false);
          setSharedSessionLoading(false);
        });
    }

    return () => {
      isMounted = false;
    };
  }, [initialChatSessionId, hasInitialQuery, loadChatSession, messages.length]);

  useEffect(() => {
    previousSessionIdRef.current = initialChatSessionId;
  }, [initialChatSessionId]);

  // Track when a shared session is continued into a new session
  useEffect(() => {
    if (
      isSharedView &&
      chatSessionId &&
      initialChatSessionId &&
      chatSessionId !== initialChatSessionId
    ) {
      setIsSharedView(false);
      if (
        typeof window !== 'undefined' &&
        (window.location?.search?.includes('chat=') ||
          window.location?.search?.includes('session='))
      ) {
        history.replace(
          urlWithoutParams(window.location, ['chat', 'session', 'query']),
        );
      }
    }
  }, [chatSessionId, isSharedView, initialChatSessionId, history]);

  const handleClearChat = useCallback(() => {
    hasTrackedContinuationRef.current = false;
    stopAllSpeech();
    dismissSpeechError();
    setHasShownSpeechDisclosure(false);
    setIsSpeechDisclosureDismissed(false);
    if (enableMatomoTracking) {
      trackEvent({
        category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
        action: 'Start new conversation',
        name: 'Top toolbar',
      });
    }
    clearChat();
    setIsSharedView(false);
    setSharedSessionError(false);
    setSharedPartial(false);
    setShowLandingPage(true);
    if (
      typeof window !== 'undefined' &&
      (window.location?.search?.includes('chat=') ||
        window.location?.search?.includes('session='))
    ) {
      history.replace(
        urlWithoutParams(window.location, ['chat', 'session', 'query']),
      );
    }
  }, [
    clearChat,
    dismissSpeechError,
    enableMatomoTracking,
    history,
    persona?.name,
    stopAllSpeech,
  ]);

  const handleFormSubmit = useCallback(
    async ({ message }: { message: string }): Promise<boolean> => {
      if (!canSubmitForSelection) {
        return false;
      }

      stopAllSpeech();

      if (isReadAloudEnabled && !isEditMode) {
        prepareLanguageDetector();
      }

      const isContinuation = isSharedView && !hasTrackedContinuationRef.current;
      if (isContinuation) {
        hasTrackedContinuationRef.current = true;
        if (enableMatomoTracking) {
          trackEvent({
            category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
            action: 'Shared conversation continued',
            name: initialChatSessionId || 'Continuation',
          });
        }
      }

      const accepted = (await onSubmit({ message })) !== false;

      if (accepted) {
        setShowLandingPage(false);
        if (isContinuation) {
          // A continuation is a new conversation, so the disclosure returns.
          // Not gated on analytics: it is a privacy notice, not a metric.
          setHasShownSpeechDisclosure(false);
          setIsSpeechDisclosureDismissed(false);
        }
      }

      return accepted;
    },
    [
      onSubmit,
      isSharedView,
      enableMatomoTracking,
      persona,
      initialChatSessionId,
      canSubmitForSelection,
      isEditMode,
      isReadAloudEnabled,
      stopAllSpeech,
    ],
  );

  useEffect(() => {
    if (urlStatePendingRef.current) return;
    setShowLandingPage(messages.length === 0);
  }, [messages]);

  // Set deep research state from URL parameter
  useEffect(() => {
    if (initialDeepResearch !== null && initialDeepResearch !== undefined) {
      const enabled = initialDeepResearch.toLowerCase() === 'true';
      setIsDeepResearchEnabled(enabled);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-submit query from URL parameter on mount (suppressed when opening a shared session)
  useEffect(() => {
    if (
      hasInitialQuery &&
      !initialChatSessionId &&
      messages.length === 0 &&
      !isStreaming
    ) {
      urlStatePendingRef.current = false;
      if (isReadAloudEnabled && !isEditMode) {
        prepareLanguageDetector();
      }
      onSubmit({ message: initialQuery });
      setShowLandingPage(false);
      history.replace(urlWithoutParams(window.location, ['query']));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStarterPromptChoice = useCallback(
    (message: string) => {
      if (enableMatomoTracking) {
        trackEvent({
          category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
          action: 'Chatbot: Starter prompt click',
          name: 'Message submitted',
        });
      }
      handleFormSubmit({ message });
    },
    [persona, enableMatomoTracking, handleFormSubmit],
  );

  return (
    <div
      className="chat-window"
      data-playwright-block-id={isPlaywrightTest ? block_id : undefined}
    >
      <div className="messages">
        {sharedSessionLoading ? (
          <div className="shared-chat-loading" role="status" aria-live="polite">
            <div className="shared-chat-spinner" />
            <p>
              <FormattedMessage
                id="Loading shared conversation..."
                defaultMessage="Loading shared conversation..."
              />
            </p>
          </div>
        ) : sharedSessionError ? (
          <div className="shared-chat-error" role="alert">
            <p>
              <FormattedMessage
                id="This shared conversation could not be found or is private."
                defaultMessage="This shared conversation could not be found or is private."
              />
            </p>
            <Button onClick={handleClearChat} primary>
              <FormattedMessage
                id="Start a new conversation"
                defaultMessage="Start a new conversation"
              />
            </Button>
          </div>
        ) : showLandingPage ? (
          <>
            {showAssistantTitle && <h2>{persona.name}</h2>}
            {showAssistantDescription && <p>{persona.description}</p>}

            {starterPromptsPosition === 'top' && (
              <EmptyState
                {...data}
                block_id={block_id}
                persona={persona}
                onChoice={handleStarterPromptChoice}
              />
            )}
          </>
        ) : (
          <>
            <div className="chat-window-top-toolbar">
              <Button
                onClick={handleClearChat}
                disabled={isStreaming}
                className="start-new-chat-btn"
                aria-label={intl.formatMessage({
                  id: 'Start a new conversation',
                  defaultMessage: 'Start a new conversation',
                })}
              >
                <SVGIcon name={PenIcon} size={14} />{' '}
                <FormattedMessage
                  id="Start a new conversation"
                  defaultMessage="Start a new conversation"
                />
              </Button>
            </div>

            <div
              ref={chatWindowRef}
              className={`conversation ${height ? 'include-scrollbar' : ''}`}
              style={{ maxHeight: height }}
            >
              {messages.map((message, index) => (
                <React.Fragment key={message.messageId}>
                  <ChatMessage
                    prevMessage={messages[index - 1]}
                    message={message}
                    isLoading={isStreaming}
                    chatSessionId={chatSessionId}
                    onNewChat={handleClearChat}
                    enableDownload={isDownloadEnabled}
                    enableShare={isShareEnabled}
                    enableReadAloud={isReadAloudEnabled}
                    allMessages={messages}
                    isDeepResearchEnabled={isDeepResearchEnabled}
                    libs={libs}
                    onChoice={
                      isSharedView
                        ? undefined
                        : (message) => handleFormSubmit({ message })
                    }
                    onFetchRelatedQuestions={
                      isSharedView ? undefined : onFetchRelatedQuestions
                    }
                    enableFeedback={enableFeedback}
                    scrollToInput={scrollToInput}
                    feedbackReasons={feedbackReasons}
                    qualityCheck={qualityCheck}
                    qualityCheckStages={qualityCheckStages}
                    qualityCheckContext={qualityCheckContext}
                    qualityCheckEnabled={qualityCheckEnabled}
                    noSupportDocumentsMessage={noSupportDocumentsMessage}
                    totalFailMessage={totalFailMessage}
                    isFetchingRelatedQuestions={isFetchingRelatedQuestions}
                    enableShowTotalFailMessage={enableShowTotalFailMessage}
                    enableMatomoTracking={enableMatomoTracking}
                    persona={persona}
                    maxContextSegments={maxContextSegments}
                    batchSize={batchSize}
                    chunkEvidenceWindow={chunkEvidenceWindow}
                    isLastMessage={index === messages.length - 1}
                    className={
                      index === messages.length - 1 ? 'most-recent' : ''
                    }
                    chatWindowRef={chatWindowRef}
                    chatWindowEndRef={chatWindowEndRef}
                    hideSourcesTab={hideSourcesTab}
                    extraRemarkPlugins={extraRemarkPlugins}
                    extraMarkdownComponents={extraMarkdownComponents}
                    extraRehypePlugins={extraRehypePlugins}
                    stopButton={stopButtonSetting}
                    onCancel={cancelStreaming}
                  />
                </React.Fragment>
              ))}

              {isStreaming &&
                !isFetchingRelatedQuestions &&
                messages[messages.length - 1]?.type === 'user' && (
                  <div className="comment">
                    <div className="circle assistant placeholder"></div>
                    <div className="comment-content">
                      <div className="loader-container">
                        <div className="loader" />
                        {stopButtonSetting === 'message_loader' && (
                          <div className="message-loader-stop">
                            <Button
                              className="message-loader-stop-btn"
                              type="button"
                              aria-label="Stop generating"
                              onClick={() => {
                                if (enableMatomoTracking) {
                                  trackEvent({
                                    category: persona?.name
                                      ? `Chatbot - ${persona.name}`
                                      : 'Chatbot',
                                    action: 'Chatbot: Stop generating',
                                    name: 'Message generation stopped',
                                  });
                                }
                                cancelStreaming();
                              }}
                            >
                              <div className="stop-btn-inner">
                                <div className="stop-icon-circle">
                                  <SVGIcon
                                    name={StopIcon}
                                    size={8}
                                    color="#fff"
                                  />
                                </div>
                                <span>
                                  <FormattedMessage
                                    id="Stop generating"
                                    defaultMessage="Stop generating"
                                  />
                                </span>
                              </div>
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
            </div>

            {contextTruncated && (
              <div className="context-truncated-notice" role="status">
                <FormattedMessage
                  id="Some earlier messages could not be carried over"
                  defaultMessage="Some earlier messages could not be carried over"
                />
              </div>
            )}
          </>
        )}
      </div>

      <div className="chat-form">
        {stopButtonSetting === 'floating' && isStreaming && (
          <div className="chat-floating-stop">
            <Button
              className="floating-stop-btn"
              type="button"
              aria-label="Stop generating"
              onClick={() => {
                if (enableMatomoTracking) {
                  trackEvent({
                    category: persona?.name
                      ? `Chatbot - ${persona.name}`
                      : 'Chatbot',
                    action: 'Chatbot: Stop generating',
                    name: 'Message generation stopped',
                  });
                }
                cancelStreaming();
              }}
            >
              <div className="stop-btn-inner">
                <div className="stop-icon-circle">
                  <SVGIcon name={StopIcon} size={8} color="#fff" />
                </div>
                <span>
                  <FormattedMessage
                    id="Stop generating"
                    defaultMessage="Stop generating"
                  />
                </span>
              </div>
            </Button>
          </div>
        )}
        {/* @ts-ignore */}
        {sharedSessionLoading || sharedSessionError ? null : (
          <>
            {isSharedView && sharedPartial && (
              <div
                className="shared-chat-notice shared-partial-notice"
                role="status"
              >
                <span className="shared-chat-notice-text">
                  <FormattedMessage
                    id="Some earlier messages could not be included"
                    defaultMessage="Some earlier messages could not be included"
                  />
                </span>
              </div>
            )}
            {isSharedView && (
              <div className="shared-chat-notice">
                <span className="shared-chat-notice-text">
                  <SVGIcon name={ExternalLinkIcon} size={14} />{' '}
                  <FormattedMessage
                    id="You are viewing a shared conversation. Ask a follow-up to continue in your own chat."
                    defaultMessage="You are viewing a shared conversation. Ask a follow-up to continue in your own chat."
                  />
                </span>
              </div>
            )}
            <Form>
              <AutoResizeTextarea
                // @ts-ignore TODO: convert AutoResizeTextarea to TypeScript
                maxRows={8}
                minRows={1}
                ref={textareaRef}
                value={draft}
                onChange={handleDraftChange}
                isRecording={isSpeechListening}
                placeholder={
                  messages.length > 0 ? 'Ask follow-up...' : placeholderPrompt
                }
                isStreaming={isStreaming}
                stopButton={stopButtonSetting}
                onCancel={cancelStreaming}
                enableMatomoTracking={enableMatomoTracking}
                persona={persona}
                canSubmit={canSubmitForSelection}
                sendLeading={
                  <>
                    {!isEditMode && (
                      <AssistantSelector
                        options={assistantOptions}
                        activeId={activeAssistantId ?? null}
                        disabled={isStreaming}
                        onSelect={(id: string) => {
                          stopAllSpeech();
                          onSelectAssistant?.(id);
                          textareaRef.current?.focus();
                        }}
                      />
                    )}
                    {showSpeechInput && (
                      <SpeechInputButton
                        state={speechButtonState}
                        disabled={isStreaming}
                        onPress={handleSpeechPress}
                      />
                    )}
                  </>
                }
                onSubmit={handleFormSubmit}
                {...(enableToolSelection
                  ? {
                      availableTools,
                      selectedToolIds,
                      onEnableTool: enableTool,
                    }
                  : {})}
                toolbarLeft={
                  <>
                    {enableToolSelection && availableTools?.length > 0 && (
                      <McpToolSelector
                        availableTools={availableTools}
                        selectedToolIds={selectedToolIds}
                        onToggleTool={(toolId: number) => {
                          if (enableMatomoTracking) {
                            const tool = availableTools.find(
                              (t) => t.id === toolId,
                            );
                            const isCurrentlySelected =
                              selectedToolIds.includes(toolId);
                            if (tool) {
                              trackEvent({
                                category: persona?.name
                                  ? `Chatbot - ${persona.name}`
                                  : 'Chatbot',
                                action: isCurrentlySelected
                                  ? 'MCP tool disabled'
                                  : 'MCP tool enabled',
                                name: (
                                  tool.display_name ||
                                  tool.name ||
                                  ''
                                ).trim(),
                              });
                            }
                          }
                          toggleTool(toolId);
                        }}
                        disabled={isStreaming}
                      />
                    )}

                    {showDeepResearchToggle && (
                      <DeepResearchButton
                        enabled={isDeepResearchEnabled}
                        onToggle={() => {
                          setIsDeepResearchEnabled((prev) => !prev);
                          textareaRef.current?.focus();
                        }}
                        disabled={isStreaming}
                      />
                    )}

                    {deepResearch === 'always_on' && (
                      <DeepResearchButton
                        enabled={true}
                        disabled={true}
                        alwaysOn={true}
                      />
                    )}

                    {qualityCheck === 'ondemand_toggle' && (
                      <QualityCheckToggle
                        isEditMode={isEditMode}
                        enabled={qualityCheckEnabled}
                        setEnabled={setQualityCheckEnabled}
                      />
                    )}
                  </>
                }
              />
              {showSpeechInput && isSpeechPreparing && (
                <SpeechInputNotice
                  message={intl.formatMessage(speechMessages.installing)}
                />
              )}
              {showSpeechInput &&
                hasShownSpeechDisclosure &&
                !isSpeechDisclosureDismissed && (
                  <SpeechInputNotice
                    message={intl.formatMessage(speechMessages.disclosure)}
                    onDismiss={() => setIsSpeechDisclosureDismissed(true)}
                  />
                )}
              {showSpeechInput &&
                speechError &&
                SPEECH_ERROR_COPY[speechError] && (
                  <SpeechInputNotice
                    kind="alert"
                    message={intl.formatMessage(SPEECH_ERROR_COPY[speechError])}
                    onDismiss={dismissSpeechError}
                  />
                )}
            </Form>
          </>
        )}
        <div ref={chatWindowEndRef} /> {/* End div to mark the bottom */}
      </div>

      {showLandingPage &&
        starterPromptsPosition === 'bottom' &&
        !sharedSessionLoading &&
        !sharedSessionError && (
          <EmptyState
            {...data}
            block_id={block_id}
            persona={persona}
            onChoice={handleStarterPromptChoice}
          />
        )}
    </div>
  );
}

export default injectLazyLibs(['rehypePrism', 'remarkGfm'])(ChatWindow);
