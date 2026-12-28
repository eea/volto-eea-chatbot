import { useState, useEffect, useLayoutEffect, useMemo } from 'react';
import { Button } from 'semantic-ui-react';
import { debounce } from '@eeacms/volto-eea-chatbot/ChatBlock/utils';
import {
  DEFAULT_SEED_QUESTIONS_COUNT,
  dedupeQuestions,
  normalizeTopics,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/seedQuestions';

// Runs before paint on the client, so a prop change never flashes the old list
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const PREDEFINED_FALLBACK_TIMEOUT_MS = 2000;
export const GENERATED_QUESTIONS_TIMEOUT_MS = 65000;
export const MAX_STARTER_PLACEHOLDERS = 6;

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
  } = props;

  const topicsList = useMemo(
    () => normalizeTopics(seedQuestionsTopics),
    [seedQuestionsTopics],
  );

  const predefinedPrompts = useMemo(() => {
    if (enableStarterPrompts && starterPrompts?.length > 0) {
      return starterPrompts;
    }
    return persona?.starter_messages || [];
  }, [enableStarterPrompts, starterPrompts, persona?.starter_messages]);

  const personaKey = useMemo(
    () =>
      JSON.stringify([
        persona?.id ?? null,
        persona?.name ?? '',
        persona?.description ?? '',
      ]),
    [persona?.id, persona?.name, persona?.description],
  );

  const [generatedQuestions, setGeneratedQuestions] = useState(null);
  const [isLoading, setIsLoading] = useState(
    Boolean(enableGeneratedSeedQuestions),
  );

  useIsomorphicLayoutEffect(() => {
    if (!enableGeneratedSeedQuestions) {
      setGeneratedQuestions(null);
      setIsLoading(false);
      return undefined;
    }

    setIsLoading(true);
    setGeneratedQuestions(null);

    let isMounted = true;
    let isSettled = false;
    let timeoutId = null;
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;

    const clearTimer = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    // Once something is shown, a later answer never changes the list
    const settle = (questions) => {
      if (!isMounted || isSettled) return;
      isSettled = true;
      clearTimer();
      if (questions.length > 0) {
        setGeneratedQuestions(questions);
      }
      setIsLoading(false);
    };

    const hasPredefined = predefinedPrompts.length > 0;
    timeoutId = setTimeout(
      () => {
        if (!isMounted || isSettled) return;
        isSettled = true;
        clearTimer();
        if (controller) {
          controller.abort();
        }
        setIsLoading(false);
      },
      hasPredefined
        ? PREDEFINED_FALLBACK_TIMEOUT_MS
        : GENERATED_QUESTIONS_TIMEOUT_MS,
    );

    const payload = {
      assistantId: qgenAsistantId,
      topics: topicsList,
      count: seedQuestionsCount,
      persona:
        persona?.name || persona?.description
          ? {
              name: persona.name,
              description: persona.description,
            }
          : undefined,
    };
    if (hasPredefined) {
      payload.wait = false;
    }

    fetch('/_rq/questions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      ...(controller ? { signal: controller.signal } : {}),
    })
      .then((res) =>
        res.ok
          ? res.json().catch(() => ({ questions: [] }))
          : { questions: [] },
      )
      .then((data) => {
        if (!isMounted || isSettled) return;
        settle(dedupeQuestions(data?.questions));
      })
      .catch(() => {
        settle([]);
      });

    return () => {
      isMounted = false;
      clearTimer();
      if (controller) {
        controller.abort();
      }
    };
    // One request per combination of generation switch, question assistant
    // and chat persona; editing other block settings sends no new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableGeneratedSeedQuestions, qgenAsistantId, personaKey]);

  const prompts = useMemo(() => {
    if (enableGeneratedSeedQuestions) {
      if (generatedQuestions?.length > 0) {
        return generatedQuestions.map((q) => ({ name: q, message: q }));
      }
      return predefinedPrompts;
    }
    if (enableStarterPrompts) {
      return starterPrompts;
    }
    if (showAssistantPrompts) {
      return persona?.starter_messages || [];
    }
    return [];
  }, [
    enableGeneratedSeedQuestions,
    generatedQuestions,
    predefinedPrompts,
    enableStarterPrompts,
    starterPrompts,
    showAssistantPrompts,
    persona?.starter_messages,
  ]);

  const showLoading = Boolean(enableGeneratedSeedQuestions) && isLoading;
  const expectedQuestionCount =
    predefinedPrompts.length > 0
      ? predefinedPrompts.length
      : Number(seedQuestionsCount) > 0
        ? Math.floor(Number(seedQuestionsCount))
        : DEFAULT_SEED_QUESTIONS_COUNT;
  const placeholderCount = Math.min(
    expectedQuestionCount,
    MAX_STARTER_PLACEHOLDERS,
  );

  const shouldShowHeading =
    starterPromptsHeading &&
    (showLoading ? predefinedPrompts.length > 0 : prompts.length > 0);

  const containerProps = showLoading ? { 'aria-busy': 'true' } : {};

  return (
    <div className="empty-state">
      {shouldShowHeading && (
        <h4 className="starter-message-heading">{starterPromptsHeading}</h4>
      )}

      <div className="starter-messages-container" {...containerProps}>
        {showLoading
          ? Array.from({ length: placeholderCount }).map((_, idx) => (
              <div
                key={`seed-skeleton-${idx}`}
                className="starter-message starter-message-skeleton"
                aria-hidden="true"
              >
                <span className="starter-message-skeleton-line" />
              </div>
            ))
          : prompts.map((msg, idx) => (
              <StarterMessage
                key={msg.name || `starter-${idx}`}
                msg={msg}
                onClick={() =>
                  debounce(
                    () =>
                      onChoice(
                        msg.message || `${msg.name}\n${msg.description}`,
                      ),
                    click_signal,
                  )
                }
              />
            ))}
      </div>
    </div>
  );
}
