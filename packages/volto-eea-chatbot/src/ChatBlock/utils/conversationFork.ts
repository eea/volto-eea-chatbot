import type { Message } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import { buildPriorTranscript } from './priorTranscript';

export interface ForkPlan {
  title: string;
  additionalContext: string | null;
  truncated: boolean;
}

export interface PlanForkOptions {
  message: string;
  parentSessionId: string;
  messages: Message[];
  budgetChars: number;
}

const PREVIEW_LENGTH = 40;
const PARENT_TAG_REGEX = /\s*\[parent:[^\]]*\]/g;

/**
 * Session descriptions carry the parent tag at the end; the reader-side chain
 * walker in the middleware matches `[parent:<uuid>]` there.
 */
export function buildParentTag(parentSessionId: string): string {
  return ` [parent:${parentSessionId}]`;
}

export function stripParentTag(description: string): string {
  // Remove to a fixed point: a nested "[pa[parent:x]rent:y]" would otherwise
  // collapse into a live-looking tag after a single pass.
  let current = description || '';
  let previous;
  do {
    previous = current;
    current = current.replace(PARENT_TAG_REGEX, '');
  } while (current !== previous);
  return current.trim();
}

export function buildForkTitle(
  message: string,
  parentSessionId: string,
): string {
  const preview =
    stripParentTag(message).slice(0, PREVIEW_LENGTH).trim() ||
    'Continued conversation';
  return `${preview}${buildParentTag(parentSessionId)}`;
}

/**
 * A fork is "a new session that inherits the conversation so far". Both
 * triggers — continuing a shared conversation and switching assistant — plan it
 * through here, so the title, the parent tag and the carried transcript cannot
 * drift apart.
 */
export function planFork({
  message,
  parentSessionId,
  messages,
  budgetChars,
}: PlanForkOptions): ForkPlan {
  const { text, truncated } = buildPriorTranscript(messages, budgetChars);

  return {
    title: buildForkTitle(message, parentSessionId),
    additionalContext: text || null,
    truncated,
  };
}
