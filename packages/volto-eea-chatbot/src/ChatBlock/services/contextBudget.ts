export const CONTEXT_BUDGET_FALLBACK_CHARS = 150000;
// Hard ceiling: the deployment variable and the block field are both writable by
// whoever configures the site, and an unbounded value would defeat truncation.
export const CONTEXT_BUDGET_MAX_CHARS = 1500000;

export function parseBudgetChars(value: unknown): number | null {
  const parsed = (() => {
    if (typeof value === 'number') {
      return Number.isSafeInteger(value) && value > 0 ? value : null;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!/^\d+$/.test(trimmed)) {
        return null;
      }
      const numeric = Number(trimmed);
      return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null;
    }
    return null;
  })();

  return parsed === null ? null : Math.min(parsed, CONTEXT_BUDGET_MAX_CHARS);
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
