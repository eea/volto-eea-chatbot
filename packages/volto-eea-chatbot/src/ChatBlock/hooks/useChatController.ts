import type {
  Message,
  Persona,
  ToolSnapshot,
} from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useDeepCompareMemoize } from './useDeepCompareMemoize';
import { useChatStreaming } from './useChatStreaming';
import { createChatSession } from '@eeacms/volto-eea-chatbot/ChatBlock/services/streamingService';
import {
  getConfiguredContextBudget,
  resolveContextBudgetChars,
} from '@eeacms/volto-eea-chatbot/ChatBlock/services/contextBudget';
import { planFork } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/conversationFork';
import {
  PacketType,
  type Packet,
} from '@eeacms/volto-eea-chatbot/ChatBlock/types/streamingModels';
import { ResearchType } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';

interface UseChatControllerProps {
  personaId: number;
  persona?: Persona;
  enableQgen?: boolean;
  qgenAsistantId?: number;
  deepResearch?: string;
  onyxVersion?: '2' | '3';
  enableToolSelection?: boolean;
  defaultEnabledToolIds?: (number | string)[];
  allowedToolIds?: (number | string)[];
  contextBudgetChars?: number | string;
}

interface RelatedQuestion {
  question: string;
}

// Fetch related questions using the qgen assistant
async function fetchRelatedQuestions(
  query: string,
  answer: string,
  qgenAsistantId: number,
): Promise<RelatedQuestion[]> {
  try {
    const res = await fetch('/_rq/questions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        assistantId: qgenAsistantId,
        query,
        answer,
      }),
    });

    if (!res.ok) {
      return [];
    }

    const data = await res.json();
    if (Array.isArray(data?.questions)) {
      return data.questions.map((q: string) => ({ question: q }));
    }
    return [];
  } catch (error) {
    console.error('Error fetching related questions:', error);
    return [];
  }
}

export function useChatController({
  personaId,
  persona,
  enableQgen = false,
  qgenAsistantId,
  deepResearch,
  onyxVersion = '3',
  enableToolSelection = false,
  defaultEnabledToolIds,
  allowedToolIds,
  contextBudgetChars,
}: UseChatControllerProps) {
  const memoizedAllowedToolIds = useDeepCompareMemoize(allowedToolIds);
  const memoizedDefaultEnabledToolIds = useDeepCompareMemoize(
    defaultEnabledToolIds,
  );

  const isSearchTool = useCallback(
    (
      t:
        | ToolSnapshot
        | { name?: string; in_code_tool_id?: string; id?: number },
    ) =>
      t.in_code_tool_id === 'SearchTool' ||
      t.name === 'internal_search' ||
      t.id === 1,
    [],
  );

  const availableTools: ToolSnapshot[] = useMemo(() => {
    const rawTools = persona?.tools || [];
    return rawTools.filter((t) => {
      if (t.chat_selectable === false) return false;
      if (t.enabled === false) return false;
      if (memoizedAllowedToolIds && memoizedAllowedToolIds.length > 0) {
        return memoizedAllowedToolIds.some((id) => String(id) === String(t.id));
      }
      return true;
    });
  }, [persona?.tools, memoizedAllowedToolIds]);

  const searchTool = useMemo(
    () => availableTools.find((tool) => isSearchTool(tool)),
    [availableTools, isSearchTool],
  );

  const searchToolId = searchTool ? searchTool.id : 1;

  const initialToolIds = useMemo(() => {
    if (
      memoizedDefaultEnabledToolIds &&
      memoizedDefaultEnabledToolIds.length > 0
    ) {
      const mapped = memoizedDefaultEnabledToolIds.map((id) => Number(id));
      const matched = mapped.filter((id) =>
        availableTools.some((t) => t.id === id),
      );
      if (matched.length > 0) {
        return searchTool && !matched.includes(searchTool.id)
          ? [searchTool.id, ...matched]
          : matched;
      }
    }
    const defaultEnabled = availableTools
      .filter((t) => t.default_enabled)
      .map((t) => t.id);
    if (defaultEnabled.length > 0) {
      return searchTool && !defaultEnabled.includes(searchTool.id)
        ? [searchTool.id, ...defaultEnabled]
        : defaultEnabled;
    }
    // Default to the primary internal search tool so standard queries work out
    // of the box, but keep specialized tools (Code Interpreter, Image Generation,
    // Coding Agent, MCP connectors) disabled by default so they can be enabled
    // on demand or suggested when relevant questions are typed.
    const searchTools = availableTools
      .filter(
        (t) =>
          t.in_code_tool_id === 'SearchTool' ||
          t.name === 'internal_search' ||
          t.id === 1,
      )
      .map((t) => t.id);
    if (searchTools.length > 0) {
      return searchTools;
    }
    return [];
  }, [availableTools, memoizedDefaultEnabledToolIds, searchTool]);

  const [selectedToolIds, setSelectedToolIds] =
    useState<number[]>(initialToolIds);
  const [forcedToolId, setForcedToolId] = useState<number | null>(null);

  // A persona change is not a configuration change: the visitor keeps exactly
  // the tools both personas offer, and is never handed the new persona's
  // defaults. The initial-tool fallback therefore applies to mounts and block
  // config changes only.
  const personaIdRef = useRef<number | null>(null);

  useEffect(() => {
    const personaChanged =
      personaIdRef.current !== null && personaIdRef.current !== personaId;
    personaIdRef.current = personaId;

    setSelectedToolIds((prev) => {
      const filtered = prev.filter((id) =>
        availableTools.some((t) => t.id === id),
      );
      const next = personaChanged
        ? filtered
        : filtered.length > 0
          ? filtered
          : initialToolIds;

      if (
        prev.length === next.length &&
        prev.every((val, idx) => val === next[idx])
      ) {
        return prev;
      }
      return next;
    });

    if (personaChanged) {
      setForcedToolId((prev) =>
        prev !== null && availableTools.some((t) => t.id === prev)
          ? prev
          : null,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaId, initialToolIds, availableTools]);

  const toggleTool = useCallback(
    (toolId: number) => {
      // Internal search is untoggleable: always keep it active
      if (searchTool && toolId === searchTool.id) return;
      setSelectedToolIds((prev) =>
        prev.includes(toolId)
          ? prev.filter((id) => id !== toolId)
          : [...prev, toolId],
      );
    },
    [searchTool],
  );

  const enableTool = useCallback((toolId: number) => {
    setSelectedToolIds((prev) =>
      prev.includes(toolId) ? prev : [...prev, toolId],
    );
  }, []);

  const disableTool = useCallback(
    (toolId: number) => {
      // Internal search is untoggleable: cannot be disabled
      if (searchTool && toolId === searchTool.id) return;
      setSelectedToolIds((prev) => prev.filter((id) => id !== toolId));
    },
    [searchTool],
  );

  const [messages, setMessages] = useState<Message[]>([]);
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [sharedParentSessionId, setSharedParentSessionId] = useState<
    string | null
  >(null);
  const [chatSessionLoading, setChatSessionLoading] = useState(false);
  const [isDeepResearchEnabled, setIsDeepResearchEnabled] = useState(
    deepResearch === 'always_on' || deepResearch === 'user_on',
  );
  const [isFetchingRelatedQuestions, setIsFetchingRelatedQuestions] =
    useState(false);
  const [isCancelled, setIsCancelled] = useState(false);
  const [contextTruncated, setContextTruncated] = useState(false);

  const messagesRef = useRef(messages);
  const nodeIdCounter = useRef(1);
  const isCancelledRef = useRef(isCancelled);
  const inheritedContextRef = useRef<string | null>(null);
  const sessionPersonaIdRef = useRef<number | null>(null);
  const forkedSessionMessageIdsRef = useRef<Set<number>>(new Set());

  // Keep ref in sync with state
  useEffect(() => {
    isCancelledRef.current = isCancelled;
  }, [isCancelled]);

  const { isStreaming, startStreaming, cancelStreaming } = useChatStreaming({
    onMessageUpdate: (message) => {
      forkedSessionMessageIdsRef.current.add(message.nodeId);
      setMessages((prev) => {
        const existingIndex = prev.findIndex(
          (m) => m.nodeId === message.nodeId,
        );

        if (existingIndex >= 0) {
          const updated = [...prev];
          updated[existingIndex] = { ...message };
          return updated;
        }
        messagesRef.current = [...prev, message];
        return messagesRef.current;
      });
    },
    onComplete: (completedMessage, processor) => {
      // Get real database IDs from backend
      const { userMessageId, assistantMessageId } = processor.messageIds;

      // Update messages with real IDs
      if (userMessageId || assistantMessageId) {
        setMessages((prev) => {
          const updatedMessages = prev.map((msg) => {
            // Update user message with real ID
            if (
              userMessageId &&
              msg.type === 'user' &&
              msg.nodeId === completedMessage.parentNodeId
            ) {
              return { ...msg, messageId: userMessageId };
            }

            // Update assistant message with real ID
            if (
              assistantMessageId &&
              msg.type === 'assistant' &&
              msg.nodeId === completedMessage.nodeId
            ) {
              return { ...msg, messageId: assistantMessageId };
            }

            return msg;
          });
          messagesRef.current = updatedMessages;
          return updatedMessages;
        });
      }
    },
    onError: (error) => {
      const errorMessage: Message = {
        messageId: Date.now(),
        nodeId: nodeIdCounter.current++,
        message: '',
        error: `Error: ${error.message}`,
        type: 'error',
        parentNodeId:
          messages.length > 0 ? messages[messages.length - 1].nodeId : null,
        packets: [],
        groupedPackets: [],
        toolPackets: [],
        displayPackets: [],
        files: [],
        toolCall: null,
      };

      setMessages((prev) => [...prev, errorMessage]);
    },
  });

  const markMessageFailed = useCallback(
    (nodeId: number, error: Packet | Error) => {
      const errorPacket: Packet =
        error instanceof Error
          ? {
              ind: -1,
              obj: { type: PacketType.ERROR, error: error.message },
            }
          : error;

      setMessages((prev) =>
        prev.map((msg) =>
          msg.nodeId === nodeId
            ? { ...msg, packets: [...msg.packets, errorPacket] }
            : msg,
        ),
      );
    },
    [],
  );

  const onSubmit = useCallback(
    async ({
      message,
      enabledToolIds: customToolIds,
      forcedToolId: customForcedId,
    }: {
      message?: string;
      enabledToolIds?: number[];
      forcedToolId?: number | null;
    } = {}) => {
      const messageText = message?.trim();
      if (!messageText || isStreaming || chatSessionLoading) return false;

      const priorMessages = messages;
      let sessionId = chatSessionId;
      let additionalContext: string | null = null;
      let parentNodeId: number | null = null;
      let parentMessageId: number | null = null;

      if (!sharedParentSessionId && sessionId) {
        // Retain inherited parent context across subsequent turns
        additionalContext = inheritedContextRef.current;

        // For new messages on active session, set parent to the last assistant message
        const lastMessage = priorMessages
          .filter((m) => m.type === 'assistant')
          .pop();

        const lastPacket =
          lastMessage?.packets?.[lastMessage.packets.length - 1];

        if (lastMessage && lastPacket?.obj?.type !== PacketType.ERROR) {
          parentNodeId = lastMessage.nodeId;
          // Only send parentMessageId if this assistant message belongs to the current session
          if (
            !inheritedContextRef.current ||
            forkedSessionMessageIdsRef.current.has(lastMessage.nodeId)
          ) {
            parentMessageId = lastMessage.messageId || null;
          } else {
            parentMessageId = null;
          }
        }
      }

      // Append user message and set loading before any await
      const userNodeId = nodeIdCounter.current++;
      forkedSessionMessageIdsRef.current.add(userNodeId);
      const userMessage: Message = {
        messageId: Date.now(),
        nodeId: userNodeId,
        message: messageText,
        type: 'user',
        parentNodeId,
        packets: [],
        time_sent: new Date().toISOString(),
        files: [],
        toolCall: null,
        researchType: isDeepResearchEnabled
          ? ResearchType.Deep
          : ResearchType.Fast,
      };

      setMessages((prev) => [...prev, userMessage]);
      setChatSessionLoading(true);

      try {
        // Three ways to obtain the session this message belongs to: continue a
        // shared conversation, fork because the visitor switched assistant, or
        // keep the session we already have. Nothing is created at switch time.
        const switchedAssistant =
          Boolean(sessionId) &&
          sessionPersonaIdRef.current !== null &&
          String(sessionPersonaIdRef.current) !== String(personaId);
        const forkParentId = sharedParentSessionId
          ? sharedParentSessionId
          : switchedAssistant
            ? sessionId
            : null;

        if (forkParentId) {
          const plan = planFork({
            message: messageText,
            parentSessionId: forkParentId,
            messages: priorMessages,
            budgetChars: resolveContextBudgetChars(
              contextBudgetChars,
              getConfiguredContextBudget(),
            ),
          });

          sessionId = await createChatSession(personaId, plan.title);
          setChatSessionId(sessionId);
          sessionPersonaIdRef.current = personaId;
          // The new session owns only the message being sent; ids from the
          // previous session would be invalid parents for it.
          forkedSessionMessageIdsRef.current = new Set([userNodeId]);
          if (sharedParentSessionId) {
            setSharedParentSessionId(null);
          }

          inheritedContextRef.current = plan.additionalContext;
          setContextTruncated(plan.truncated);
          additionalContext = plan.additionalContext;
          parentMessageId = null;
        } else if (!sessionId) {
          sessionId = await createChatSession(personaId, 'Chat session');
          setChatSessionId(sessionId);
          sessionPersonaIdRef.current = personaId;
        }

        const effectiveToolIds =
          customToolIds !== undefined ? customToolIds : selectedToolIds;
        const effectiveForcedId =
          customForcedId !== undefined ? customForcedId : forcedToolId;

        // A new fork's truncation notice has already been set from its plan;
        // a plain send means nothing is being carried over any more.
        if (!forkParentId) {
          setContextTruncated(false);
        }

        // Acceptance means "the request is on its way", so it is decided before
        // the stream finishes: the composer must clear as soon as the answer
        // starts, not when it ends.
        const assistantNodeId = nodeIdCounter.current++;
        const streamingPromise = startStreaming(
          {
            message: messageText,
            chatSessionId: sessionId,
            parentMessageId: parentMessageId || null,
            useAgentSearch: isDeepResearchEnabled,
            regenerate: false,
            filters: null,
            selectedDocumentIds: [],
            onyxVersion,
            ...(enableToolSelection
              ? {
                  enabledToolIds: effectiveToolIds,
                  forcedToolIds:
                    effectiveForcedId != null ? [effectiveForcedId] : undefined,
                }
              : {}),
            additionalContext,
          },
          assistantNodeId,
          userNodeId,
        );

        streamingPromise.catch((error) => {
          console.error('Failed to stream answer:', error);
          markMessageFailed(userNodeId, error);
        });

        return true;
      } catch (error) {
        console.error('Failed to submit message:', error);
        const errorPacket: Packet = {
          ind: -1,
          obj: {
            type: PacketType.ERROR,
            error: error instanceof Error ? error.message : String(error),
          },
        };
        markMessageFailed(userNodeId, errorPacket);
        return false;
      } finally {
        setChatSessionLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      chatSessionId,
      sharedParentSessionId,
      chatSessionLoading,
      personaId,
      isStreaming,
      isDeepResearchEnabled,
      startStreaming,
      messages,
      selectedToolIds,
      forcedToolId,
      enableToolSelection,
      onyxVersion,
      contextBudgetChars,
    ],
  );

  const onFetchRelatedQuestions = useCallback(async () => {
    console.log('[RQ] onFetchRelatedQuestions triggered');
    const latestAssistantMessage = messages
      .filter((m) => m.type === 'assistant')
      .pop();

    if (
      enableQgen &&
      qgenAsistantId &&
      latestAssistantMessage?.type === 'assistant'
    ) {
      console.log(
        `[RQ] Criteria met: assistantNodeId=${latestAssistantMessage.nodeId}, qgenAssistant=${qgenAsistantId}`,
      );
      if (isDeepResearchEnabled) {
        setMessages((prev) => {
          return prev.map((m) =>
            m.nodeId === latestAssistantMessage.nodeId
              ? { ...m, relatedQuestions: null }
              : m,
          );
        });
        return;
      }

      let relatedQuestions: RelatedQuestion[] | null = null;
      setIsFetchingRelatedQuestions(true);

      try {
        // Get the parent user message directly from the latest assistant message
        const userMessage = messages.find(
          (m) => m.nodeId === latestAssistantMessage.parentNodeId,
        );

        if (userMessage && latestAssistantMessage.message) {
          relatedQuestions = await fetchRelatedQuestions(
            userMessage.message,
            latestAssistantMessage.message,
            qgenAsistantId,
          );
        }
      } catch (error) {
        console.error('Failed to fetch related questions:', error);
      } finally {
        setMessages((prev) => {
          return prev.map((m) =>
            m.nodeId === latestAssistantMessage.nodeId
              ? { ...m, relatedQuestions }
              : m,
          );
        });
        setIsFetchingRelatedQuestions(false);
      }
    }
  }, [messages, enableQgen, qgenAsistantId, isDeepResearchEnabled]);

  const clearChat = useCallback(() => {
    setMessages([]);
    setChatSessionId(null);
    setSharedParentSessionId(null);
    setContextTruncated(false);
    inheritedContextRef.current = null;
    sessionPersonaIdRef.current = null;
    forkedSessionMessageIdsRef.current.clear();
    nodeIdCounter.current = 1;
    setIsCancelled(false);
  }, []);

  const resetChatSessionId = useCallback(() => {
    setChatSessionId(null);
    setSharedParentSessionId(null);
    setContextTruncated(false);
    inheritedContextRef.current = null;
    sessionPersonaIdRef.current = null;
    forkedSessionMessageIdsRef.current.clear();
  }, []);

  const loadChatSession = useCallback(
    (
      sessionId: string,
      loadedMessages: Message[],
      isShared: boolean = true,
    ) => {
      setChatSessionId(sessionId);
      if (isShared) {
        setSharedParentSessionId(sessionId);
      } else {
        setSharedParentSessionId(null);
      }
      setContextTruncated(false);
      inheritedContextRef.current = null;
      sessionPersonaIdRef.current = null;
      forkedSessionMessageIdsRef.current.clear();
      setMessages(loadedMessages);
      messagesRef.current = loadedMessages;
      const maxId = loadedMessages.reduce(
        (max, m) => Math.max(max, m.nodeId || 0),
        0,
      );
      nodeIdCounter.current = maxId + 1;
    },
    [],
  );

  const handleCancel = useCallback(() => {
    setIsCancelled(true);
    cancelStreaming();
  }, [cancelStreaming]);

  return {
    messages,
    isStreaming: isStreaming || chatSessionLoading,
    isCancelled,
    isFetchingRelatedQuestions,
    onSubmit,
    onFetchRelatedQuestions,
    clearChat,
    resetChatSessionId,
    loadChatSession,
    cancelStreaming: handleCancel,
    isDeepResearchEnabled,
    setIsDeepResearchEnabled,
    chatSessionId,
    selectedToolIds,
    setSelectedToolIds,
    forcedToolId,
    setForcedToolId,
    toggleTool,
    enableTool,
    disableTool,
    availableTools,
    searchToolId,
    sharedParentSessionId,
    contextTruncated,
  };
}
