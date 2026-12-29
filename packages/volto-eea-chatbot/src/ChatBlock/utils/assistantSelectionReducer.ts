import type { Persona } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';

export interface AssistantSelectionState {
  status: 'resolving' | 'ready';
  availableIds: string[];
  personasById: Record<string, Persona>;
  activeId: string | null;
  deferredLoading: boolean;
}

export type AssistantSelectionAction =
  | {
      type: 'SYNC_PRIMARY';
      primary: Persona;
      availableIds: string[];
      initialId: string | null;
    }
  | { type: 'DEFERRED_UPDATE'; personas: Persona[]; loading: boolean }
  | { type: 'SELECT'; id: string }
  | { type: 'ADOPT'; id: string | number | null | undefined };

export const initialAssistantSelectionState: AssistantSelectionState = {
  status: 'resolving',
  availableIds: [],
  personasById: {},
  activeId: null,
  deferredLoading: false,
};

function normalizeId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return null;
}

function defaultIdOf(state: AssistantSelectionState): string | null {
  return state.availableIds[0] ?? null;
}

/**
 * The active assistant must always be one the block offers and whose record we
 * hold; anything else falls back to the configured default, never to "nothing".
 */
function settle(
  state: AssistantSelectionState,
  activeId: string | null,
): string | null {
  if (activeId && state.availableIds.includes(activeId)) {
    return activeId;
  }
  return defaultIdOf(state);
}

function mergePersonas(
  existing: Record<string, Persona>,
  personas: Persona[],
): Record<string, Persona> {
  const merged = { ...existing };
  personas.forEach((persona) => {
    const id = normalizeId(persona?.id);
    if (id) {
      merged[id] = persona;
    }
  });
  return merged;
}

export function assistantSelectionReducer(
  state: AssistantSelectionState,
  action: AssistantSelectionAction,
): AssistantSelectionState {
  switch (action.type) {
    case 'SYNC_PRIMARY': {
      const availableIds = Array.isArray(action.availableIds)
        ? action.availableIds.map(String)
        : [];
      const personasById = mergePersonas(state.personasById, [action.primary]);
      const next: AssistantSelectionState = {
        ...state,
        availableIds,
        personasById,
      };
      const initialId = normalizeId(action.initialId);
      // A ready selection is the visitor's; only the first sync picks the
      // initial assistant.
      const preferred =
        state.status === 'ready' && state.activeId
          ? state.activeId
          : initialId ?? defaultIdOf(next);
      return {
        ...next,
        status: 'ready',
        activeId: settle(next, preferred),
      };
    }

    case 'DEFERRED_UPDATE': {
      const personasById = mergePersonas(
        state.personasById,
        Array.isArray(action.personas) ? action.personas : [],
      );
      const next: AssistantSelectionState = {
        ...state,
        personasById,
        deferredLoading: Boolean(action.loading),
      };
      const loading = Boolean(action.loading);
      const activeRecordMissing =
        Boolean(state.activeId) && !personasById[state.activeId as string];

      // Once nothing is in flight, a selected assistant whose record never
      // arrived is treated as failed and the default takes over; until then the
      // selection stands and submission stays blocked by canSubmitWithSelection.
      if (!loading && activeRecordMissing) {
        return { ...next, activeId: defaultIdOf(next) };
      }

      return { ...next, activeId: settle(next, state.activeId) };
    }

    case 'SELECT': {
      const id = normalizeId(action.id);
      if (!id || !state.availableIds.includes(id)) {
        return state;
      }
      // Selecting an assistant whose record already failed would otherwise pin
      // the selection to something that can never resolve.
      if (!state.deferredLoading && !state.personasById[id]) {
        return state;
      }
      return { ...state, activeId: settle(state, id) };
    }

    case 'ADOPT': {
      const id = normalizeId(action.id);
      if (id && !state.deferredLoading && !state.personasById[id]) {
        return { ...state, activeId: settle(state, defaultIdOf(state)) };
      }
      return { ...state, activeId: settle(state, id) };
    }

    default:
      return state;
  }
}

export function getActivePersona(
  state: AssistantSelectionState,
): Persona | null {
  if (!state.activeId) {
    return null;
  }
  return state.personasById[state.activeId] ?? null;
}

export function canSubmitWithSelection(
  state: AssistantSelectionState,
): boolean {
  return state.status === 'ready' && getActivePersona(state) !== null;
}
