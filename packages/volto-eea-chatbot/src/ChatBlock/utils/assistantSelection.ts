import { parse } from 'qs';

export interface AssistantBlockData {
  assistant?: unknown;
  additionalAssistants?: unknown;
}

export interface ResolveInitialAssistantOptions {
  data?: AssistantBlockData | null;
  search?: string | null;
  isEditMode?: boolean;
}

export function parseAssistantId(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  const trimmed = String(value).trim();
  return /^\d+$/.test(trimmed) ? trimmed : null;
}

export function normalizeAdditionalAssistants(
  value: unknown,
  defaultAssistantId?: unknown,
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const defaultId = parseAssistantId(defaultAssistantId);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    const id = parseAssistantId(entry);
    if (!id || id === defaultId || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function getOtherAssistantIds(
  data?: AssistantBlockData | null,
): string[] {
  return normalizeAdditionalAssistants(
    data?.additionalAssistants,
    data?.assistant,
  );
}

export function getAvailableAssistantIds(
  data?: AssistantBlockData | null,
): string[] {
  const defaultId = parseAssistantId(data?.assistant);
  if (!defaultId) {
    return [];
  }
  return [defaultId, ...getOtherAssistantIds(data)];
}

export function parseAssistantQuery(search?: string | null): string | null {
  if (typeof search !== 'string' || !search.trim()) {
    return null;
  }
  const parsed = parse(search, { ignoreQueryPrefix: true });
  const raw = parsed?.assistant;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const id = parseAssistantId(item);
      if (id) {
        return id;
      }
    }
    return null;
  }
  return parseAssistantId(raw);
}

export function resolveInitialAssistantId({
  data,
  search,
  isEditMode = false,
}: ResolveInitialAssistantOptions = {}): string | null {
  const availableIds = getAvailableAssistantIds(data);
  if (availableIds.length === 0) {
    return null;
  }

  const defaultId = availableIds[0];
  if (isEditMode) {
    return defaultId;
  }

  const queryId = parseAssistantQuery(search);
  if (!queryId) {
    return defaultId;
  }

  return availableIds.includes(queryId) ? queryId : defaultId;
}

/**
 * Reports the ?assistant= value when it names an assistant the block does not
 * offer, so a caller can warn once per mount instead of once per render.
 */
export function getUnofferedAssistantQuery({
  data,
  search,
  isEditMode = false,
}: ResolveInitialAssistantOptions = {}): string | null {
  if (isEditMode) {
    return null;
  }

  const queryId = parseAssistantQuery(search);
  if (!queryId) {
    return null;
  }

  return getAvailableAssistantIds(data).includes(queryId) ? null : queryId;
}
