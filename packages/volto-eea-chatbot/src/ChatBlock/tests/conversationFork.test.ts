import type { Message } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import {
  buildForkTitle,
  buildParentTag,
  planFork,
  stripParentTag,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/conversationFork';

const baseMessage = (
  text: string,
  nodeId: number,
  type: 'user' | 'assistant',
): Message => ({
  messageId: nodeId,
  nodeId,
  type,
  message: text,
  packets: [],
  files: [],
  toolCall: null,
  parentNodeId: null,
});

const userMessage = (text: string, nodeId = 1) =>
  baseMessage(text, nodeId, 'user');

const assistantMessage = (text: string, nodeId = 2) =>
  baseMessage(text, nodeId, 'assistant');

describe('ChatBlock/utils/conversationFork', () => {
  it('tags the session description with the parent uuid', () => {
    expect(buildParentTag('parent-uuid')).toBe(' [parent:parent-uuid]');
    expect(buildForkTitle('A question', 'parent-uuid')).toBe(
      'A question [parent:parent-uuid]',
    );
  });

  it('strips an existing parent tag so forks do not nest tags', () => {
    expect(stripParentTag('A question [parent:older-uuid]')).toBe('A question');
    expect(buildForkTitle('Question [parent:older]', 'newer')).toBe(
      'Question [parent:newer]',
    );
  });

  it('falls back to a readable title when the message is empty', () => {
    expect(buildForkTitle('   ', 'parent-uuid')).toBe(
      'Continued conversation [parent:parent-uuid]',
    );
  });

  it('plans the carried transcript from the displayed messages', () => {
    const plan = planFork({
      message: 'Follow-up',
      parentSessionId: 'parent-uuid',
      messages: [userMessage('First'), assistantMessage('Answer')],
      budgetChars: 150000,
    });

    expect(plan.title).toBe('Follow-up [parent:parent-uuid]');
    expect(plan.additionalContext).toBe('User: First\n\nAssistant: Answer');
    expect(plan.truncated).toBe(false);
  });

  it('reports truncation and still tags the parent', () => {
    const plan = planFork({
      message: 'Follow-up',
      parentSessionId: 'parent-uuid',
      messages: [
        userMessage('Old question that will not fit', 1),
        assistantMessage('Old answer that will not fit', 2),
        userMessage('Recent question', 3),
        assistantMessage('Recent answer', 4),
      ],
      budgetChars: 60,
    });

    expect(plan.truncated).toBe(true);
    expect(plan.additionalContext).toContain('User: Recent question');
    expect(plan.additionalContext).not.toContain('Old question');
    expect(plan.title).toContain('[parent:parent-uuid]');
  });

  it('carries nothing when the newest exchange alone is too large', () => {
    const plan = planFork({
      message: 'Follow-up',
      parentSessionId: 'parent-uuid',
      messages: [
        userMessage('A very long recent question'),
        assistantMessage('A very long recent answer'),
      ],
      budgetChars: 10,
    });

    expect(plan.additionalContext).toBeNull();
    expect(plan.truncated).toBe(true);
  });

  it('sends no context when there is nothing to carry over', () => {
    const plan = planFork({
      message: 'Follow-up',
      parentSessionId: 'parent-uuid',
      messages: [],
      budgetChars: 150000,
    });

    expect(plan.additionalContext).toBeNull();
    expect(plan.truncated).toBe(false);
  });
});
