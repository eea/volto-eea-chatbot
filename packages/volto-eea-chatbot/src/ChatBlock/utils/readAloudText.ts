import { marked } from 'marked';
import type { Token, Tokens } from 'marked';
import { decodeHtmlEntities } from './htmlEntities';
import { canonicaliseLanguageSubtag } from './readAloudVoices';

export const MAX_SENTENCE_LENGTH = 240;

const CITATION_LABEL_RE = /^\[\d+(?:\s*,\s*\d+)*\]$/;
const URL_ONLY_RE = /^(?:https?:\/\/|www\.|mailto:)\S+$/i;
const INLINE_CITATION_RE = /\[\d+(?:\s*,\s*\d+)*\]|\{\{\s*\d+\s*\}\}/g;
const BARE_URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)]+$/;
const BR_TAG_RE = /^<br\s*\/?>$/i;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;

function stripUrls(text: string): string {
  return text.replace(BARE_URL_RE, (match) => {
    const trailing = match.match(TRAILING_PUNCT_RE);
    return trailing ? trailing[0] : '';
  });
}

function cleanText(raw: string): string {
  const withoutCitations = decodeHtmlEntities(raw).replace(
    INLINE_CITATION_RE,
    '',
  );
  const withoutUrls = stripUrls(withoutCitations);
  const cleaned = withoutUrls
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\[\s+/g, '[')
    .replace(/\s+\]/g, ']')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?)])/g, '$1')
    .trim();

  return HAS_ALNUM_RE.test(cleaned) ? cleaned : '';
}

function extractInlineText(tokens?: Token[]): string {
  if (!tokens || tokens.length === 0) return '';

  const parts: string[] = [];

  for (const token of tokens) {
    switch (token.type) {
      case 'text': {
        const textToken = token as Tokens.Text;
        if (textToken.tokens && textToken.tokens.length > 0) {
          parts.push(extractInlineText(textToken.tokens));
        } else {
          parts.push(textToken.text || '');
        }
        break;
      }

      case 'escape':
      case 'codespan': {
        const value = (token as Tokens.Codespan | Tokens.Escape).text || '';
        if (!URL_ONLY_RE.test(value.trim())) {
          parts.push(value);
        }
        break;
      }

      case 'strong':
      case 'em':
      case 'del': {
        const formatted = token as Tokens.Strong | Tokens.Em | Tokens.Del;
        parts.push(extractInlineText(formatted.tokens));
        break;
      }

      case 'link': {
        const linkToken = token as Tokens.Link;
        const label = (
          linkToken.tokens && linkToken.tokens.length > 0
            ? extractInlineText(linkToken.tokens)
            : linkToken.text || ''
        ).trim();

        if (
          !label ||
          CITATION_LABEL_RE.test(label) ||
          URL_ONLY_RE.test(label)
        ) {
          break;
        }
        parts.push(label);
        break;
      }

      case 'br':
        parts.push(' ');
        break;

      case 'html': {
        const htmlToken = token as Tokens.HTML;
        if (BR_TAG_RE.test((htmlToken.text || '').trim())) {
          parts.push(' ');
        }
        break;
      }

      case 'image':
        // Images are dropped for read-aloud.
        break;

      default: {
        const generic = token as { tokens?: Token[]; text?: string };
        if (generic.tokens && generic.tokens.length > 0) {
          parts.push(extractInlineText(generic.tokens));
        } else if (generic.text) {
          parts.push(generic.text);
        }
        break;
      }
    }
  }

  return parts.join('');
}

function extractBlocks(tokens: Token[], out: string[]): void {
  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        const text = cleanText(extractInlineText(heading.tokens));
        if (text) out.push(text);
        break;
      }

      case 'paragraph': {
        const para = token as Tokens.Paragraph;
        const text = cleanText(extractInlineText(para.tokens));
        if (text) out.push(text);
        break;
      }

      case 'blockquote': {
        const quote = token as Tokens.Blockquote;
        if (quote.tokens) {
          extractBlocks(quote.tokens, out);
        }
        break;
      }

      case 'list': {
        const list = token as Tokens.List;
        for (const item of list.items || []) {
          if (item.tokens && item.tokens.length > 0) {
            extractBlocks(item.tokens, out);
          } else {
            const fallback = cleanText(item.text || '');
            if (fallback) out.push(fallback);
          }
        }
        break;
      }

      case 'text': {
        const textToken = token as Tokens.Text;
        const text = cleanText(
          textToken.tokens
            ? extractInlineText(textToken.tokens)
            : textToken.text || '',
        );
        if (text) out.push(text);
        break;
      }

      case 'table': {
        const table = token as Tokens.Table;
        const headerCells = (table.header || [])
          .map((cell) => cleanText(extractInlineText(cell.tokens)))
          .filter(Boolean);
        if (headerCells.length > 0) {
          out.push(headerCells.join(', '));
        }
        for (const row of table.rows || []) {
          const cells = row
            .map((cell) => cleanText(extractInlineText(cell.tokens)))
            .filter(Boolean);
          if (cells.length > 0) {
            out.push(cells.join(', '));
          }
        }
        break;
      }

      case 'code':
      case 'html':
      case 'hr':
      case 'space':
      case 'def':
        // Dropped for read-aloud.
        break;

      default:
        break;
    }
  }
}

function safeSegmenterLocale(locale?: string): string {
  const canonical = canonicaliseLanguageSubtag(locale);
  return /^[a-z]{2,3}$/.test(canonical) ? canonical : 'en';
}

function splitRawSentences(text: string, locale?: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const safeLocale = safeSegmenterLocale(locale);
    let segmenter: Intl.Segmenter;
    try {
      segmenter = new Intl.Segmenter(safeLocale, {
        granularity: 'sentence',
      });
    } catch {
      segmenter = new Intl.Segmenter('en', {
        granularity: 'sentence',
      });
    }
    const segments: string[] = [];
    for (const { segment } of segmenter.segment(text)) {
      const trimmed = segment.trim();
      if (trimmed && HAS_ALNUM_RE.test(trimmed)) {
        segments.push(trimmed);
      }
    }
    return segments;
  }

  // Fallback when Intl.Segmenter is unavailable: split only when sentence-ending
  // punctuation is followed by whitespace or end-of-text so decimals like PM2.5
  // or 3.4% stay intact. Avoids regex lookbehind for Safari <16.4 compatibility.
  const sentences: string[] = [];
  const endPunctRe = /[.!?…]+["')\]]*(?:\s+|$)/g;
  let start = 0;
  let match = endPunctRe.exec(text);
  while (match !== null) {
    const end = match.index + match[0].length;
    const chunk = text.slice(start, end).trim();
    if (chunk && HAS_ALNUM_RE.test(chunk)) {
      sentences.push(chunk);
    }
    start = end;
    match = endPunctRe.exec(text);
  }
  const tail = text.slice(start).trim();
  if (tail && HAS_ALNUM_RE.test(tail)) {
    sentences.push(tail);
  }
  return sentences;
}

function capSentenceLength(sentence: string, maxLength: number): string[] {
  if (sentence.length <= maxLength) {
    return [sentence];
  }

  const chunks: string[] = [];
  let remaining = sentence.trim();
  const minClauseOffset = Math.floor(maxLength * 0.4);

  while (remaining.length > maxLength) {
    const windowText = remaining.slice(0, maxLength);

    // Prefer splitting after a comma/semicolon/colon in the latter portion of the window.
    let splitIndex = -1;
    for (let i = windowText.length - 1; i >= minClauseOffset; i -= 1) {
      const ch = windowText[i];
      if (
        (ch === ',' || ch === ';' || ch === ':') &&
        (i + 1 === remaining.length || /\s/.test(remaining[i + 1]))
      ) {
        splitIndex = i + 1;
        break;
      }
    }

    // Otherwise split at the last word boundary within maxLength.
    if (splitIndex === -1) {
      const lastSpace = windowText.lastIndexOf(' ');
      if (lastSpace > 0) {
        splitIndex = lastSpace;
      } else {
        splitIndex = maxLength;
      }
    }

    const head = remaining.slice(0, splitIndex).trim();
    if (head) {
      chunks.push(head);
    }
    remaining = remaining.slice(splitIndex).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }

  return chunks;
}

export interface ReadAloudTextOptions {
  locale?: string;
  maxLength?: number;
}

/**
 * Converts markdown into clean spoken plain text (blocks separated by newlines)
 * suitable for on-device language detection.
 */
export function markdownToPlainText(markdown: string): string {
  if (!markdown || !markdown.trim()) return '';
  const tokens = marked.lexer(markdown);
  const blocks: string[] = [];
  extractBlocks(tokens, blocks);
  return blocks.join('\n');
}

/**
 * Converts markdown into sentence-sized chunks ready for speechSynthesis utterances.
 */
export function markdownToSentences(
  markdown: string,
  options: ReadAloudTextOptions = {},
): string[] {
  if (!markdown || !markdown.trim()) return [];
  const maxLength = options.maxLength ?? MAX_SENTENCE_LENGTH;
  const tokens = marked.lexer(markdown);
  const blocks: string[] = [];
  extractBlocks(tokens, blocks);

  const sentences: string[] = [];
  for (const block of blocks) {
    const raw = splitRawSentences(block, options.locale);
    for (const sentence of raw) {
      sentences.push(...capSentenceLength(sentence, maxLength));
    }
  }
  return sentences;
}
