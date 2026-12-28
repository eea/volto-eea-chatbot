import { useEffect, useMemo, useReducer } from 'react';

import type { Persona } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import {
  assistantSelectionReducer,
  canSubmitWithSelection,
  getActivePersona,
  initialAssistantSelectionState,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/assistantSelectionReducer';

function initialiseFromProps({
  primary,
  availableIds,
  initialId,
}: {
  primary: Persona | null | undefined;
  availableIds: string[];
  initialId: string | null;
}) {
  if (!primary) {
    return initialAssistantSelectionState;
  }
  return assistantSelectionReducer(initialAssistantSelectionState, {
    type: 'SYNC_PRIMARY',
    primary,
    availableIds,
    initialId,
  });
}

export interface UseAssistantSelectionOptions {
  primary: Persona | null | undefined;
  availableIds: string[];
  initialId: string | null;
  otherPersonas: Persona[];
  otherLoading: boolean;
}

export function useAssistantSelection({
  primary,
  availableIds,
  initialId,
  otherPersonas,
  otherLoading,
}: UseAssistantSelectionOptions) {
  const [state, dispatch] = useReducer(
    assistantSelectionReducer,
    { primary, availableIds, initialId },
    initialiseFromProps,
  );

  const availableKey = availableIds.join(',');

  useEffect(() => {
    if (!primary) {
      return;
    }
    dispatch({
      type: 'SYNC_PRIMARY',
      primary,
      availableIds,
      initialId,
    });
  }, [primary, initialId, availableKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const personasKey = otherPersonas
    .map((persona) => `${persona?.id}`)
    .join(',');

  useEffect(() => {
    dispatch({
      type: 'DEFERRED_UPDATE',
      personas: otherPersonas,
      loading: otherLoading,
    });
  }, [personasKey, otherLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  const activePersona = getActivePersona(state);

  const options = useMemo(
    () =>
      state.availableIds
        .map((id) => {
          const persona = state.personasById[id];
          return persona ? { id, name: persona.name } : null;
        })
        .filter(Boolean) as { id: string; name: string }[],
    [state.availableIds, state.personasById],
  );

  return {
    state,
    activePersona,
    activeId: state.activeId,
    options,
    canSubmit: canSubmitWithSelection(state),
    select: (id: string) => dispatch({ type: 'SELECT', id }),
    adopt: (id: string | number | null | undefined) =>
      dispatch({ type: 'ADOPT', id }),
  };
}
