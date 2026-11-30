import {
  assistantSelectionReducer,
  canSubmitWithSelection,
  getActivePersona,
  initialAssistantSelectionState,
} from '@eeacms/volto-eea-chatbot/ChatBlock/utils/assistantSelectionReducer';

const persona = (id, name = `Assistant ${id}`) => ({ id, name });

const synced = (overrides = {}) =>
  assistantSelectionReducer(initialAssistantSelectionState, {
    type: 'SYNC_PRIMARY',
    primary: persona(42, 'Default Assistant'),
    availableIds: ['42', '7', '9'],
    initialId: '42',
    ...overrides,
  });

describe('ChatBlock/utils/assistantSelectionReducer', () => {
  it('starts resolving with nothing active, so submission is blocked', () => {
    expect(initialAssistantSelectionState.status).toBe('resolving');
    expect(getActivePersona(initialAssistantSelectionState)).toBeNull();
    expect(canSubmitWithSelection(initialAssistantSelectionState)).toBe(false);
  });

  it('becomes ready with the initial assistant active once the primary arrives', () => {
    const state = synced();

    expect(state.status).toBe('ready');
    expect(state.activeId).toBe('42');
    expect(getActivePersona(state)?.name).toBe('Default Assistant');
    expect(canSubmitWithSelection(state)).toBe(true);
  });

  it('falls back to the default when the initial id is not offered', () => {
    expect(synced({ initialId: '999' }).activeId).toBe('42');
    expect(synced({ initialId: null }).activeId).toBe('42');
  });

  it('keeps a selected assistant active while its record is still in flight, and blocks submission', () => {
    const loading = assistantSelectionReducer(synced(), {
      type: 'DEFERRED_UPDATE',
      personas: [],
      loading: true,
    });
    const state = assistantSelectionReducer(loading, {
      type: 'SELECT',
      id: '7',
    });

    expect(state.activeId).toBe('7');
    expect(getActivePersona(state)).toBeNull();
    expect(canSubmitWithSelection(state)).toBe(false);
  });

  it('refuses a selection whose record already failed to load', () => {
    const settled = assistantSelectionReducer(synced(), {
      type: 'DEFERRED_UPDATE',
      personas: [],
      loading: false,
    });
    const state = assistantSelectionReducer(settled, {
      type: 'SELECT',
      id: '9',
    });

    expect(state.activeId).toBe('42');
    expect(canSubmitWithSelection(state)).toBe(true);
  });

  it('resolves a selected assistant once its record arrives', () => {
    const loading = assistantSelectionReducer(synced(), {
      type: 'DEFERRED_UPDATE',
      personas: [],
      loading: true,
    });
    const selected = assistantSelectionReducer(loading, {
      type: 'SELECT',
      id: '7',
    });
    const loaded = assistantSelectionReducer(selected, {
      type: 'DEFERRED_UPDATE',
      personas: [persona(7, 'Other Assistant')],
      loading: false,
    });

    expect(loaded.activeId).toBe('7');
    expect(getActivePersona(loaded)?.name).toBe('Other Assistant');
    expect(canSubmitWithSelection(loaded)).toBe(true);
  });

  it('ignores a selection the block does not offer', () => {
    const state = assistantSelectionReducer(synced(), {
      type: 'SELECT',
      id: '999',
    });

    expect(state.activeId).toBe('42');
  });

  it('returns to the default when the selected record never arrives', () => {
    const selected = assistantSelectionReducer(synced(), {
      type: 'SELECT',
      id: '9',
    });
    const settled = assistantSelectionReducer(selected, {
      type: 'DEFERRED_UPDATE',
      personas: [],
      loading: false,
    });

    expect(settled.activeId).toBe('42');
    expect(canSubmitWithSelection(settled)).toBe(true);
  });

  it('adopts an offered assistant and refuses an unoffered one', () => {
    const loading = assistantSelectionReducer(synced(), {
      type: 'DEFERRED_UPDATE',
      personas: [persona(9)],
      loading: true,
    });
    expect(
      assistantSelectionReducer(loading, { type: 'ADOPT', id: 9 }).activeId,
    ).toBe('9');
    expect(
      assistantSelectionReducer(synced(), { type: 'ADOPT', id: 999 }).activeId,
    ).toBe('42');
    expect(
      assistantSelectionReducer(synced(), { type: 'ADOPT', id: null }).activeId,
    ).toBe('42');
  });

  it('keeps the primary record when a deferred update arrives', () => {
    const state = assistantSelectionReducer(synced(), {
      type: 'DEFERRED_UPDATE',
      personas: [persona(7)],
      loading: true,
    });

    expect(state.personasById['42']).toBeDefined();
    expect(state.personasById['7']).toBeDefined();
    expect(state.deferredLoading).toBe(true);
    expect(state.activeId).toBe('42');
  });

  it('never renders a persona that is not the active one', () => {
    const loading = assistantSelectionReducer(synced(), {
      type: 'DEFERRED_UPDATE',
      personas: [],
      loading: true,
    });
    const state = assistantSelectionReducer(loading, {
      type: 'SELECT',
      id: '7',
    });
    const loaded = assistantSelectionReducer(state, {
      type: 'DEFERRED_UPDATE',
      personas: [persona(7, 'Other Assistant')],
      loading: false,
    });

    expect(getActivePersona(loaded)?.id).toBe(7);
    expect(getActivePersona(loaded)?.id).not.toBe(42);
  });
});
