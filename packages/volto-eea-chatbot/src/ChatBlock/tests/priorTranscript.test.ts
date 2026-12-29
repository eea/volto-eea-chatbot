import {
  buildPriorTranscript,
  measureTranscriptLength,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/priorTranscript';
import type { Message } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import { PacketType } from '@eeacms/volto-eea-chatbot/ChatBlock/types/streamingModels';

function makeMessage(
  overrides: Partial<Message> & Pick<Message, 'type' | 'message'>,
): Message {
  return {
    messageId: 1,
    nodeId: 1,
    parentNodeId: null,
    packets: [],
    files: [],
    toolCall: null,
    ...overrides,
  };
}

describe('buildPriorTranscript', () => {
  it('formats user and assistant messages separated by a blank line and ignores other message types', () => {
    const messages: Message[] = [
      makeMessage({ type: 'system', message: 'System note' }),
      makeMessage({ type: 'user', message: 'What is air quality?' }),
      makeMessage({
        type: 'assistant',
        message: 'Air quality measures pollutants.',
      }),
      makeMessage({ type: 'error', message: 'Transient error banner' }),
    ];

    const result = buildPriorTranscript(messages, 1000);

    expect(result).toEqual({
      text: 'User: What is air quality?\n\nAssistant: Air quality measures pollutants.',
      truncated: false,
    });
  });

  it('excludes an exchange whose assistant message ended with PacketType.ERROR along with its user message', () => {
    const messages: Message[] = [
      makeMessage({ type: 'user', message: 'First question' }),
      makeMessage({
        type: 'assistant',
        message: 'First answer',
        packets: [{ ind: 1, obj: { type: PacketType.STOP } }],
      }),
      makeMessage({ type: 'user', message: 'Broken question' }),
      makeMessage({
        type: 'assistant',
        message: 'Partial output',
        packets: [
          {
            ind: 1,
            obj: { type: PacketType.MESSAGE_DELTA, content: 'Partial' },
          },
          { ind: 2, obj: { type: PacketType.ERROR, error: 'Model failed' } },
        ],
      }),
      makeMessage({ type: 'user', message: 'Third question' }),
      makeMessage({ type: 'assistant', message: 'Third answer' }),
    ];

    const result = buildPriorTranscript(messages, 1000);

    expect(result).toEqual({
      text: [
        'User: First question',
        'Assistant: First answer',
        'User: Third question',
        'Assistant: Third answer',
      ].join('\n\n'),
      truncated: false,
    });
  });

  it('does not truncate when total length is at or under maxChars', () => {
    const messages: Message[] = [
      makeMessage({ type: 'user', message: 'Q1' }),
      makeMessage({ type: 'assistant', message: 'A1' }),
      makeMessage({ type: 'user', message: 'Q2' }),
      makeMessage({ type: 'assistant', message: 'A2' }),
    ];

    const expectedText =
      'User: Q1\n\nAssistant: A1\n\nUser: Q2\n\nAssistant: A2';
    expect(
      measureTranscriptLength([
        'User: Q1\n\nAssistant: A1',
        'User: Q2\n\nAssistant: A2',
      ]),
    ).toBe(expectedText.length);

    expect(buildPriorTranscript(messages, expectedText.length)).toEqual({
      text: expectedText,
      truncated: false,
    });
  });

  it('truncates from the oldest end at a whole-exchange boundary', () => {
    const messages: Message[] = [
      makeMessage({ type: 'user', message: 'Old question one' }),
      makeMessage({ type: 'assistant', message: 'Old answer one' }),
      makeMessage({ type: 'user', message: 'Middle question two' }),
      makeMessage({ type: 'assistant', message: 'Middle answer two' }),
      makeMessage({ type: 'user', message: 'Newest question three' }),
      makeMessage({ type: 'assistant', message: 'Newest answer three' }),
    ];

    const newestTwo = [
      'User: Middle question two',
      'Assistant: Middle answer two',
      'User: Newest question three',
      'Assistant: Newest answer three',
    ].join('\n\n');

    const result = buildPriorTranscript(messages, newestTwo.length + 5);

    expect(result).toEqual({
      text: newestTwo,
      truncated: true,
    });
    expect(result.text.startsWith('User: ')).toBe(true);
  });

  it('returns empty text with truncated true when the newest exchange alone exceeds maxChars', () => {
    const messages: Message[] = [
      makeMessage({ type: 'user', message: 'Short' }),
      makeMessage({ type: 'assistant', message: 'Short reply' }),
      makeMessage({
        type: 'user',
        message: 'A very long newest question that cannot fit',
      }),
      makeMessage({
        type: 'assistant',
        message: 'A very long newest answer that also cannot fit',
      }),
    ];

    const result = buildPriorTranscript(messages, 20);

    expect(result).toEqual({
      text: '',
      truncated: true,
    });
  });

  it('never begins mid-exchange even with leading orphan assistant messages or multi-assistant exchanges', () => {
    const messages: Message[] = [
      makeMessage({ type: 'assistant', message: 'Orphan leading assistant' }),
      makeMessage({ type: 'user', message: 'First user' }),
      makeMessage({ type: 'assistant', message: 'First assistant part 1' }),
      makeMessage({ type: 'assistant', message: 'First assistant part 2' }),
      makeMessage({ type: 'user', message: 'Second user' }),
      makeMessage({ type: 'assistant', message: 'Second assistant' }),
    ];

    const full = buildPriorTranscript(messages, 1000);
    expect(full.truncated).toBe(false);
    expect(full.text.startsWith('User: First user')).toBe(true);
    expect(full.text).not.toContain('Orphan leading assistant');

    const secondExchange = 'User: Second user\n\nAssistant: Second assistant';
    // Bound allows secondExchange plus one assistant line, but not the full first exchange
    const partial = buildPriorTranscript(messages, secondExchange.length + 30);
    expect(partial).toEqual({
      text: secondExchange,
      truncated: true,
    });
    expect(partial.text.startsWith('User: Second user')).toBe(true);
  });
});
