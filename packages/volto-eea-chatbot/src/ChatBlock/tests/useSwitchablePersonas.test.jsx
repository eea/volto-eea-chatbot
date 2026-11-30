import { renderHook, act } from '@testing-library/react-hooks';

import { useSwitchablePersonas } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks/useSwitchablePersonas';

describe('useSwitchablePersonas', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('fetches one request per numeric id in parallel and populates personasById', async () => {
    const resolvers = {};
    global.fetch.mockImplementation(
      (url) =>
        new Promise((resolve) => {
          resolvers[url] = resolve;
        }),
    );

    const { result } = renderHook(() =>
      useSwitchablePersonas({
        personaIds: ['2', 3, 'invalid', '', null, undefined, '-1'],
        enabled: true,
      }),
    );

    expect(result.current.loading).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenCalledWith(
      '/_da/persona/2',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(global.fetch).toHaveBeenCalledWith(
      '/_da/persona/3',
      expect.objectContaining({ method: 'GET' }),
    );

    await act(async () => {
      resolvers['/_da/persona/2']({
        ok: true,
        json: () => Promise.resolve({ id: 2, name: 'Climate Assistant' }),
      });
      await Promise.resolve();
    });

    expect(result.current.personasById).toEqual({
      2: { id: 2, name: 'Climate Assistant' },
    });
    expect(result.current.loading).toBe(true);

    await act(async () => {
      resolvers['/_da/persona/3']({
        ok: true,
        json: () => Promise.resolve({ id: 3, name: 'Water Assistant' }),
      });
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.failedIds).toEqual([]);
    expect(result.current.personasById).toEqual({
      2: { id: 2, name: 'Climate Assistant' },
      3: { id: 3, name: 'Water Assistant' },
    });
  });

  it('issues no request when disabled or when personaIds is empty', async () => {
    const { result: disabledResult } = renderHook(() =>
      useSwitchablePersonas({ personaIds: ['2', '3'], enabled: false }),
    );

    const { result: emptyResult } = renderHook(() =>
      useSwitchablePersonas({ personaIds: [], enabled: true }),
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(disabledResult.current).toEqual({
      personasById: {},
      loading: false,
      failedIds: [],
    });
    expect(emptyResult.current).toEqual({
      personasById: {},
      loading: false,
      failedIds: [],
    });
  });

  it('drops only the failing assistant and reports it in failedIds', async () => {
    global.fetch.mockImplementation((url) => {
      if (url === '/_da/persona/2') {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ id: 2, name: 'Climate Assistant' }),
        });
      }
      if (url === '/_da/persona/3') {
        return Promise.resolve({ ok: false, status: 404 });
      }
      return Promise.reject(new Error('Network error'));
    });

    const { result, waitForNextUpdate } = renderHook(() =>
      useSwitchablePersonas({ personaIds: ['2', '3', '4'], enabled: true }),
    );

    await waitForNextUpdate();
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.personasById).toEqual({
      2: { id: 2, name: 'Climate Assistant' },
    });
    expect(result.current.failedIds).toEqual(['3', '4']);
  });

  it('does not refetch on re-render when the same ids are provided again', async () => {
    global.fetch.mockImplementation((url) => {
      const id = Number(url.split('/').pop());
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ id, name: `Assistant ${id}` }),
      });
    });

    const { result, rerender, waitForNextUpdate } = renderHook(
      ({ ids }) => useSwitchablePersonas({ personaIds: ids, enabled: true }),
      { initialProps: { ids: ['2', '3'] } },
    );

    await waitForNextUpdate();
    await act(async () => {
      await Promise.resolve();
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);

    rerender({ ids: ['2', '3'] });
    await act(async () => {
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(Object.keys(result.current.personasById)).toEqual(['2', '3']);

    // Adding a new id fetches only the new one and skips already-resolved ids
    rerender({ ids: ['2', '3', '4'] });
    await waitForNextUpdate();
    await act(async () => {
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(global.fetch).toHaveBeenLastCalledWith(
      '/_da/persona/4',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(Object.keys(result.current.personasById)).toEqual(['2', '3', '4']);
  });

  it('deduplicates duplicate ids into a single request', async () => {
    global.fetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 5, name: 'Assistant 5' }),
    });

    const { result, waitForNextUpdate } = renderHook(() =>
      useSwitchablePersonas({
        personaIds: ['5', 5, ' 5 '],
        enabled: true,
      }),
    );

    await waitForNextUpdate();
    await act(async () => {
      await Promise.resolve();
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch).toHaveBeenCalledWith(
      '/_da/persona/5',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(result.current.personasById).toEqual({
      5: { id: 5, name: 'Assistant 5' },
    });
    expect(result.current.failedIds).toEqual([]);
  });
});
