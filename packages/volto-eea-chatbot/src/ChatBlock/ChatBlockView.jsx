import { useMemo, useEffect } from 'react';
import superagent from 'superagent';
import { parse } from 'qs';
import withOnyxData from './hocs/withOnyxData';
import { ChatWindow } from './chat';
import { getChatVariation } from './variations';
import { useAssistantSelection, useSwitchablePersonas } from './hooks';
import {
  getAvailableAssistantIds,
  getUnofferedAssistantQuery,
  resolveInitialAssistantId,
} from './utils/assistantSelection';

function ChatBlockView(props) {
  const { id, assistantData, data, isEditMode, location } = props;

  const query = useMemo(
    () => parse(location?.search.replace('?', '')) || {},
    [location],
  );

  const availableAssistantIds = useMemo(
    () => getAvailableAssistantIds(data),
    [data],
  );
  const initialAssistantId = useMemo(
    () =>
      resolveInitialAssistantId({
        data,
        search: location?.search,
        isEditMode,
      }),
    [data, location?.search, isEditMode],
  );

  // The initial assistant is already resolved by the blocking fetch; asking the
  // deferred loader for it as well would request the same record twice.
  const deferredPersonaIds = useMemo(
    () =>
      availableAssistantIds.filter(
        (personaId) => personaId !== initialAssistantId,
      ),
    [availableAssistantIds, initialAssistantId],
  );

  const { personasById, loading: otherLoading } = useSwitchablePersonas({
    personaIds: deferredPersonaIds,
    enabled: !isEditMode,
  });

  const otherPersonas = useMemo(
    () => Object.values(personasById),
    [personasById],
  );

  const selection = useAssistantSelection({
    primary: assistantData,
    availableIds: availableAssistantIds,
    initialId: initialAssistantId,
    otherPersonas,
    otherLoading,
  });

  const activePersona = selection.activePersona || assistantData || null;

  useEffect(() => {
    const unoffered = getUnofferedAssistantQuery({
      data,
      search: location?.search,
      isEditMode,
    });
    if (unoffered && process.env.NODE_ENV !== 'production') {
      // eslint-disable-next-line no-console
      console.warn(
        `Ignoring ?assistant=${unoffered}: not among the configured assistants`,
      );
    }
  }, [data, location?.search, isEditMode]);

  const isPlaywrightTest = query.playwright === 'yes';
  const initialQuery = query.query || null;
  const initialDeepResearch = query.deepResearch || null;
  const initialChatSessionId = query.chat || query.session || null;

  useEffect(() => {
    if (isPlaywrightTest) {
      window.__EEA_CHATBOT_TEST_CONFIG__ = {
        block_id: id,
        ...data,
      };
    }
  }, [id, isPlaywrightTest, data]);

  // Resolve the presentation variation for this block. Falls back to the
  // classic ChatWindow so the block keeps working even if the registry is
  // somehow empty.
  const Presentation = getChatVariation(data)?.view || ChatWindow;

  return assistantData ? (
    <Presentation
      persona={activePersona}
      assistantOptions={selection.options}
      activeAssistantId={selection.activeId}
      canSubmitForSelection={selection.canSubmit}
      onSelectAssistant={selection.select}
      onAdoptAssistant={selection.adopt}
      isEditMode={isEditMode}
      isPlaywrightTest={isPlaywrightTest}
      block_id={id}
      initialQuery={initialQuery}
      initialDeepResearch={initialDeepResearch}
      initialChatSessionId={initialChatSessionId}
      {...data}
    />
  ) : (
    <div>Chatbot</div>
  );
}

export default withOnyxData((props) => {
  const initialAssistantId = resolveInitialAssistantId({
    data: props.data,
    search: props.location?.search,
    isEditMode: props.isEditMode,
  });

  return [
    'assistantData',
    initialAssistantId
      ? superagent.get(`/_da/persona/${initialAssistantId}`).type('json')
      : null,
    initialAssistantId,
  ];
})(ChatBlockView);
