/**
 * The composer draft while dictating.
 *
 * A dictation session never owns the composer: it contributes text to whatever
 * the visitor has already typed. The draft is therefore modelled as three parts
 * so that a provisional transcript can be *replaced* rather than appended to.
 */

export interface SpeechDraftParts {
  /** Text present in the composer when the session started. */
  base?: string;
  /** Transcript that has already been finalised, joined with spaces. */
  committed?: string;
  /** Provisional tail, thrown away and rewritten on every interim event. */
  interim?: string;
}

const clean = (part?: string): string => (part ?? '').trim();

/** Compose the string the composer should show right now. */
export function composeSpeechDraft({
  base = '',
  committed = '',
  interim = '',
}: SpeechDraftParts = {}): string {
  return [base, committed, interim].map(clean).filter(Boolean).join(' ');
}

/**
 * Finalise a dictated chunk, leaving the base text untouched.
 *
 * A blank chunk changes nothing and keeps the provisional tail intact. A chunk
 * that carries text replaces the provisional tail, which is why `interim` is
 * not carried over in that case.
 */
export function appendCommitted(
  parts: SpeechDraftParts,
  chunk: string,
): SpeechDraftParts {
  const cleaned = clean(chunk);

  if (!cleaned) {
    return { ...parts };
  }

  return {
    base: parts.base ?? '',
    committed: [parts.committed ?? '', cleaned].filter(Boolean).join(' '),
  };
}
