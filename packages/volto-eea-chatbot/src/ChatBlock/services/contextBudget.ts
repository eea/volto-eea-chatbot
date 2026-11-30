export const CONTEXT_BUDGET_FALLBACK_CHARS = 150000;

export function parseBudgetChars(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function isUsableBudgetChars(value: unknown): boolean {
  return parseBudgetChars(value) !== null;
}

// Razzle inlines RAZZLE_* variables into the client bundle at build time.
export function getConfiguredContextBudget(): unknown {
  return typeof process !== 'undefined'
    ? process.env.RAZZLE_CHATBOT_CONTEXT_BUDGET_CHARS
    : undefined;
}

export function resolveContextBudgetChars(
  blockValue?: unknown,
  configuredValue?: unknown,
): number {
  return (
    parseBudgetChars(blockValue) ??
    parseBudgetChars(configuredValue) ??
    CONTEXT_BUDGET_FALLBACK_CHARS
  );
}
