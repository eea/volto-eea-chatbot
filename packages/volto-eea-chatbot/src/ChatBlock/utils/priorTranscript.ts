import type { Message } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import { PacketType } from '@eeacms/volto-eea-chatbot/ChatBlock/types/streamingModels';

export interface PriorTranscriptResult {
  text: string;
  truncated: boolean;
}

const SEPARATOR = '\n\n';

function isErrorAssistantMessage(message: Message): boolean {
  const packets = message.packets;
  if (!packets || packets.length === 0) {
    return false;
  }
  return packets[packets.length - 1]?.obj?.type === PacketType.ERROR;
}

function formatMessage(message: Message): string {
  const label = message.type === 'user' ? 'User' : 'Assistant';
  return `${label}: ${message.message}`;
}

function groupValidExchanges(messages: Message[]): Message[][] {
  const exchanges: Message[][] = [];

  for (const message of messages) {
    if (message.type === 'user') {
      exchanges.push([message]);
    } else if (message.type === 'assistant' && exchanges.length > 0) {
      exchanges[exchanges.length - 1].push(message);
    }
  }

  return exchanges.filter((exchange) => {
    const last = exchange[exchange.length - 1];
    return !(last.type === 'assistant' && isErrorAssistantMessage(last));
  });
}

export function measureTranscriptLength(parts: string[]): number {
  if (parts.length === 0) {
    return 0;
  }
  return (
    parts.reduce((sum, part) => sum + part.length, 0) +
    (parts.length - 1) * SEPARATOR.length
  );
}

export function buildPriorTranscript(
  messages: Message[],
  maxChars: number,
): PriorTranscriptResult {
  const exchanges = groupValidExchanges(messages);
  if (exchanges.length === 0) {
    return { text: '', truncated: false };
  }

  const formattedExchanges = exchanges.map((exchange) =>
    exchange.map(formatMessage).join(SEPARATOR),
  );

  if (maxChars <= 0) {
    return { text: '', truncated: true };
  }

  const kept: string[] = [];
  for (let i = formattedExchanges.length - 1; i >= 0; i -= 1) {
    const candidate = [formattedExchanges[i], ...kept];
    if (measureTranscriptLength(candidate) > maxChars) {
      break;
    }
    kept.unshift(formattedExchanges[i]);
  }

  return {
    text: kept.join(SEPARATOR),
    truncated: kept.length < formattedExchanges.length,
  };
}
