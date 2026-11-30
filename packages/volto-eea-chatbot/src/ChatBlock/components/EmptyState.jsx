import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Button } from 'semantic-ui-react';
import { debounce } from '@eeacms/volto-eea-chatbot/ChatBlock/utils';
import {
  DEFAULT_SEED_QUESTIONS_COUNT,
  DEFAULT_SEED_QUESTIONS_CACHE_MINUTES,
  normalizeTopics,
  readCachedSeedQuestions,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/seedQuestions';
import {
  getSeedQuestionsCacheKey,
  prefetchSeedQuestions,
  subscribeSeedQuestions,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/seedQuestionsStore';

// Runs before paint on the client, so cached questions never flash a fallback
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function StarterMessage({ msg, onClick }) {
  if (!(msg.name || msg.message)) return null;

  return (
    <Button onClick={onClick} className="starter-message">
      <span className="starter-message-title">{msg.name}</span>
      {msg.description && (
        <div className="starter-message-desc">{msg.description}</div>
      )}
    </Button>
  );
}

export const click_signal = { current: null };

export default function EmptyState(props) {
  const {
    persona,
    onChoice,
    showAssistantPrompts = true,
    enableStarterPrompts,
    starterPrompts = [],
    starterPromptsHeading,
    enableGeneratedSeedQuestions = false,
    qgenAsistantId,
    seedQuestionsTopics,
    seedQuestionsCount = DEFAULT_SEED_QUESTIONS_COUNT,
    seedQuestionsCacheMinutes = DEFAULT_SEED_QUESTIONS_CACHE_MINUTES,
  } = props;

  const blockId = props.block || props.block_id || persona?.id || '';

  const topicsList = useMemo(
    () => normalizeTopics(seedQuestionsTopics),
    [seedQuestionsTopics],
  );

  const cacheKey = useMemo(
    () => getSeedQuestionsCacheKey({ assistantId: qgenAsistantId, blockId }),
    [qgenAsistantId, blockId],
  );

  // Reading storage during render would break hydration
  const [generatedQuestions, setGeneratedQuestions] = useState(null);

  // Keeps the effect keyed on the cache key, so editing does not refetch
  const latestParamsRef = useRef(null);
  latestParamsRef.current = {
    topicsList,
    seedQuestionsCount,
    seedQuestionsCacheMinutes,
    persona,
    starterPrompts,
    enableStarterPrompts,
  };

  useIsomorphicLayoutEffect(() => {
    if (!enableGeneratedSeedQuestions) {
      setGeneratedQuestions(null);
      return undefined;
    }

    let isMounted = true;

    const readEntry = () =>
      readCachedSeedQuestions(
        cacheKey,
        latestParamsRef.current.seedQuestionsCacheMinutes,
      );

    // Mirrors the fallback order of `prompts` below
    const hasStaticPrompts = () => {
      const {
        starterPrompts: prompts,
        enableStarterPrompts: usePrompts,
        persona: currentPersona,
      } = latestParamsRef.current;
      return Boolean(
        (usePrompts && prompts?.length > 0) ||
          currentPersona?.starter_messages?.length > 0,
      );
    };

    // Expired entries are shown too, while regeneration runs in the background
    const entry = readEntry();
    setGeneratedQuestions(entry ? entry.questions : null);

    if (entry && !entry.isExpired) {
      return undefined;
    }

    // Generated questions may replace what is on screen only when there is
    // nothing else to show, and only once, so the list never changes under the
    // user's cursor afterwards
    let allowReplace = !hasStaticPrompts() && !entry;

    const canReplace = () => allowReplace && !hasStaticPrompts();

    const unsubscribe = subscribeSeedQuestions(cacheKey, () => {
      if (!isMounted || !canReplace()) return;
      const cached = readEntry();
      if (!cached?.questions?.length) return;
      allowReplace = false;
      setGeneratedQuestions(cached.questions);
    });

    // Keeps running after unmount, e.g. when the user starts chatting
    prefetchSeedQuestions({
      cacheKey,
      assistantId: qgenAsistantId,
      topics: latestParamsRef.current.topicsList,
      count: latestParamsRef.current.seedQuestionsCount,
      persona: latestParamsRef.current.persona,
      cacheMinutes: latestParamsRef.current.seedQuestionsCacheMinutes,
    }).then((questions) => {
      if (isMounted && canReplace() && questions?.length > 0) {
        allowReplace = false;
        setGeneratedQuestions(questions);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableGeneratedSeedQuestions, qgenAsistantId, cacheKey]);

  const prompts = useMemo(() => {
    if (enableGeneratedSeedQuestions && generatedQuestions?.length > 0) {
      return generatedQuestions.map((q) => ({ name: q, message: q }));
    }
    if (
      enableStarterPrompts &&
      (!enableGeneratedSeedQuestions || starterPrompts?.length > 0)
    ) {
      return starterPrompts;
    }
    if (enableGeneratedSeedQuestions || showAssistantPrompts) {
      return persona?.starter_messages || [];
    }
    return [];
  }, [
    enableGeneratedSeedQuestions,
    generatedQuestions,
    enableStarterPrompts,
    starterPrompts,
    showAssistantPrompts,
    persona?.starter_messages,
  ]);

  const shouldShowHeading = starterPromptsHeading && prompts.length > 0;

  return (
    <div className="empty-state">
      {shouldShowHeading && (
        <h4 className="starter-message-heading">{starterPromptsHeading}</h4>
      )}

      <div className="starter-messages-container">
        {prompts.map((msg, idx) => (
          <StarterMessage
            key={msg.name || `starter-${idx}`}
            msg={msg}
            onClick={() =>
              debounce(
                () =>
                  onChoice(msg.message || `${msg.name}\n${msg.description}`),
                click_signal,
              )
            }
          />
        ))}
      </div>
    </div>
  );
}
