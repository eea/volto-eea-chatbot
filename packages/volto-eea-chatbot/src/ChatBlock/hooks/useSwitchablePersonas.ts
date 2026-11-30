import { useEffect, useMemo, useRef, useState } from 'react';
import type { Persona } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';

export interface UseSwitchablePersonasOptions {
  personaIds?: (string | number | null | undefined)[];
  enabled?: boolean;
}

export interface UseSwitchablePersonasResult {
  personasById: Record<string, Persona>;
  loading: boolean;
  failedIds: string[];
}

function normalizePersonaIds(
  personaIds?: (string | number | null | undefined)[],
): string[] {
  if (!Array.isArray(personaIds)) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of personaIds) {
    if (raw === null || raw === undefined) {
      continue;
    }
    const trimmed = String(raw).trim();
    if (!/^\d+$/.test(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

/**
 * Deferred persona loader for switchable assistants.
 *
 * Fetches each numeric persona id in parallel via GET /_da/persona/{id},
 * skips ids already resolved or in flight, never refetches on re-render for
 * the same id set, isolates individual failures into `failedIds`, and does
 * nothing when `enabled` is false (e.g. editor preview).
 */
export function useSwitchablePersonas({
  personaIds = [],
  enabled = true,
}: UseSwitchablePersonasOptions = {}): UseSwitchablePersonasResult {
  const idsKey = normalizePersonaIds(personaIds).join(',');
  const normalizedIds = useMemo(
    () => (idsKey ? idsKey.split(',') : []),
    [idsKey],
  );

  const resolvedRef = useRef<Record<string, Persona>>({});
  const failedRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  const [resolvedMap, setResolvedMap] = useState<Record<string, Persona>>({});
  const [failedSet, setFailedSet] = useState<Set<string>>(() => new Set());
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || normalizedIds.length === 0) {
      return;
    }

    const toFetch = normalizedIds.filter(
      (id) =>
        !(id in resolvedRef.current) &&
        !failedRef.current.has(id) &&
        !inFlightRef.current.has(id),
    );

    if (toFetch.length === 0) {
      return;
    }

    toFetch.forEach((id) => inFlightRef.current.add(id));
    setIsLoading(true);

    toFetch.forEach((id) => {
      (async () => {
        try {
          const response = await fetch(`/_da/persona/${id}`, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
            },
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          const persona: Persona = await response.json();
          if (!persona || typeof persona !== 'object') {
            throw new Error('Invalid persona response');
          }
          resolvedRef.current = {
            ...resolvedRef.current,
            [id]: persona,
          };
        } catch {
          failedRef.current.add(id);
        } finally {
          inFlightRef.current.delete(id);
          if (mountedRef.current) {
            setResolvedMap({ ...resolvedRef.current });
            setFailedSet(new Set(failedRef.current));
            setIsLoading(inFlightRef.current.size > 0);
          }
        }
      })();
    });
  }, [enabled, normalizedIds]);

  const personasById = useMemo(() => {
    if (!enabled) {
      return {};
    }
    const subset: Record<string, Persona> = {};
    for (const id of normalizedIds) {
      if (id in resolvedMap) {
        subset[id] = resolvedMap[id];
      }
    }
    return subset;
  }, [enabled, normalizedIds, resolvedMap]);

  const failedIds = useMemo(() => {
    if (!enabled) {
      return [];
    }
    return normalizedIds.filter((id) => failedSet.has(id));
  }, [enabled, normalizedIds, failedSet]);

  return {
    personasById,
    loading: enabled && isLoading,
    failedIds,
  };
}
