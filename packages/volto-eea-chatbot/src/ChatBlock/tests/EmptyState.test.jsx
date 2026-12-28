import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import renderer from 'react-test-renderer';

import '@testing-library/jest-dom';
import { Provider } from 'react-intl-redux';
import EmptyState, {
  click_signal,
  GENERATED_QUESTIONS_TIMEOUT_MS,
  MAX_STARTER_PLACEHOLDERS,
  PREDEFINED_FALLBACK_TIMEOUT_MS,
} from '@eeacms/volto-eea-chatbot/ChatBlock/components/EmptyState';

const mockStore = configureStore();

const flushPromises = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

describe('EmptyState', () => {
  let store;
  let onChoiceMock;

  beforeEach(() => {
    click_signal.current = null;
    store = mockStore({
      userSession: { token: '1234' },
      intl: { locale: 'en', messages: {} },
    });
    onChoiceMock = vi.fn();
  });

  function renderComponent(props) {
    return renderer.create(
      <Provider store={store}>
        <MemoryRouter>
          <EmptyState {...props} />
        </MemoryRouter>
      </Provider>,
    );
  }

  it('renders with showAssistantPrompts and persona starter messages', () => {
    const props = {
      onChoice: onChoiceMock,
      showAssistantPrompts: true,
      enableStarterPrompts: false,
      starterPromptsHeading: 'Starter Prompts',
      persona: {
        starter_messages: [
          {
            name: 'Starter 1',
            description: 'Desc 1',
            message: 'Message 1',
          },
        ],
      },
    };

    const component = renderComponent(props);
    expect(component.toJSON()).toMatchSnapshot();
  });

  it('renders with enableStarterPrompts and starterPrompts', () => {
    const props = {
      onChoice: onChoiceMock,
      showAssistantPrompts: false,
      enableStarterPrompts: true,
      starterPromptsHeading: 'Starter Prompts',
      starterPrompts: [
        {
          name: 'Prompt 1',
          description: 'Prompt Desc 1',
          message: 'Prompt Message 1',
        },
      ],
    };

    const component = renderComponent(props);
    expect(component.toJSON()).toMatchSnapshot();
  });

  it('renders nothing when no starter messages and no starter prompts', () => {
    const props = {
      onChoice: onChoiceMock,
      showAssistantPrompts: true,
      enableStarterPrompts: false,
      persona: {
        starter_messages: [],
      },
    };

    const component = renderComponent(props);
    expect(component.toJSON()).toMatchSnapshot();
  });

  it('renders without starterPromptsHeading', () => {
    const props = {
      onChoice: onChoiceMock,
      showAssistantPrompts: true,
      enableStarterPrompts: true,
      starterPrompts: [
        {
          name: 'Prompt X',
          description: 'Desc X',
          message: 'Message X',
        },
      ],
    };

    const component = renderComponent(props);
    expect(component.toJSON()).toMatchSnapshot();
  });

  it('calls onChoice when starter message button is clicked', () => {
    const props = {
      '@type': 'eeaChatbot',
      assistant: '17',
      chatTitle: 'Online public chat',
      height: '500px',
      onChoice: onChoiceMock,
      showAssistantDescription: true,
      showAssistantPrompts: true,
      showAssistantTitle: true,
      enableStarterPrompts: false,
      persona: {
        name: 'In enim justo rhoncus ut',
        description: 'Nullam dictum felis eu pede',
        starter_messages: [
          {
            description: 'Vestibulum purus quam scelerisque ut ',
            message: 'Nam at tortor in tellus',
            name: 'Curabitur at lacus ac velit',
          },
        ],
      },
    };

    const component = renderComponent(props);

    const button = component.root.findByProps({ className: 'starter-message' });

    button.props.onClick();

    expect(onChoiceMock).toHaveBeenCalledWith('Nam at tortor in tellus');
  });

  describe('enableGeneratedSeedQuestions', () => {
    let originalFetch;
    let components;
    let previousLocalStorage;

    const titles = (component) =>
      component.root
        .findAllByProps({ className: 'starter-message-title' })
        .map((node) => node.children.join(''));

    const skeletonRows = (component) =>
      component.root.findAll(
        (node) =>
          typeof node.props?.className === 'string' &&
          node.props.className.split(' ').includes('starter-message-skeleton'),
      );

    const starterContainer = (component) =>
      component.root.findByProps({ className: 'starter-messages-container' });

    const heading = (component) =>
      component.root.findAllByProps({ className: 'starter-message-heading' });

    const renderAndTrack = (props) => {
      let component;
      renderer.act(() => {
        component = renderComponent(props);
      });
      components.push(component);
      return component;
    };

    const updateComponent = async (component, props) => {
      await renderer.act(async () => {
        component.update(
          <Provider store={store}>
            <MemoryRouter>
              <EmptyState {...props} />
            </MemoryRouter>
          </Provider>,
        );
      });
    };

    // Controllable fetch whose promise stays pending until the test settles it.
    const controllableFetch = ({ rejectOnAbort = false } = {}) => {
      let resolveFetch;
      let rejectFetch;
      const promise = new Promise((resolve, reject) => {
        resolveFetch = resolve;
        rejectFetch = reject;
      });
      const fetchMock = vi.fn((url, options) => {
        if (rejectOnAbort && options?.signal) {
          options.signal.addEventListener('abort', () => {
            const error = new Error('The operation was aborted.');
            error.name = 'AbortError';
            rejectFetch(error);
          });
        }
        return promise;
      });
      global.fetch = fetchMock;

      return {
        fetchMock,
        signal: () => fetchMock.mock.calls[0][1]?.signal,
        body: () => JSON.parse(fetchMock.mock.calls[0][1].body),
        resolveWith: (data, { ok = true } = {}) =>
          resolveFetch({
            ok,
            json: () => Promise.resolve(data),
          }),
        rejectWith: (error) => rejectFetch(error),
      };
    };

    const controllableFetchSequence = () => {
      const calls = [];
      const fetchMock = vi.fn((url, options) => {
        let resolveFetch;
        let rejectFetch;
        const promise = new Promise((resolve, reject) => {
          resolveFetch = resolve;
          rejectFetch = reject;
        });
        calls.push({
          signal: options?.signal,
          resolveWith: (data, { ok = true } = {}) =>
            resolveFetch({
              ok,
              json: () => Promise.resolve(data),
            }),
          rejectWith: (error) => rejectFetch(error),
        });
        return promise;
      });
      global.fetch = fetchMock;

      return { fetchMock, calls };
    };

    const trapLocalStorage = () => {
      previousLocalStorage = Object.getOwnPropertyDescriptor(
        window,
        'localStorage',
      );
      let accessCount = 0;
      Object.defineProperty(window, 'localStorage', {
        get() {
          accessCount += 1;
          return undefined;
        },
        configurable: true,
      });
      return () => accessCount;
    };

    const restoreLocalStorage = () => {
      if (previousLocalStorage) {
        Object.defineProperty(window, 'localStorage', previousLocalStorage);
      } else {
        delete window.localStorage;
      }
      previousLocalStorage = undefined;
    };

    beforeEach(() => {
      click_signal.current = null;
      originalFetch = global.fetch;
      components = [];
    });

    afterEach(() => {
      components.forEach((component) => {
        renderer.act(() => {
          try {
            component.unmount();
          } catch {
            // already unmounted in the test
          }
        });
      });
      components = [];
      vi.useRealTimers();
      vi.restoreAllMocks();
      global.fetch = originalFetch;
      if (previousLocalStorage) {
        restoreLocalStorage();
      }
    });

    it('uses 2 s fallback and 65 s give-up timeouts and caps placeholders at 6', () => {
      expect(PREDEFINED_FALLBACK_TIMEOUT_MS).toBe(2000);
      expect(GENERATED_QUESTIONS_TIMEOUT_MS).toBe(65000);
      expect(MAX_STARTER_PLACEHOLDERS).toBe(6);
    });

    it('passes qgenAsistantId and persona in POST body when defined', () => {
      const fetch = controllableFetch();

      renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsCount: 4,
        persona: { name: 'Climate-ADAPT', description: 'Adaptation platform' },
      });
      expect(fetch.fetchMock).toHaveBeenCalledWith(
        '/_rq/questions',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assistantId: 24,
            topics: [],
            count: 4,
            persona: {
              name: 'Climate-ADAPT',
              description: 'Adaptation platform',
            },
          }),
        }),
      );
    });

    it('passes seedQuestionsTopics as object_list and seedQuestionsCount in POST body', () => {
      const fetch = controllableFetch();

      renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsTopics: [
          { topic: 'Biodiversity' },
          { topic: 'Freshwater rivers' },
        ],
        seedQuestionsCount: 6,
      });
      expect(fetch.fetchMock).toHaveBeenCalledWith(
        '/_rq/questions',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            assistantId: 24,
            topics: ['Biodiversity', 'Freshwater rivers'],
            count: 6,
          }),
        }),
      );
    });

    it('sends wait:false and shows loading placeholders, then generated questions when predefined questions exist', async () => {
      const fetch = controllableFetch();

      const component = renderAndTrack({
        block: 'test-block',
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsCount: 4,
        persona: {
          starter_messages: [
            { name: 'Static A', message: 'Static A' },
            { name: 'Static B', message: 'Static B' },
          ],
        },
      });

      expect(fetch.fetchMock).toHaveBeenCalledTimes(1);
      expect(fetch.body().wait).toBe(false);
      expect(titles(component)).toEqual([]);
      expect(skeletonRows(component)).toHaveLength(2);
      expect(starterContainer(component).props['aria-busy']).toBe('true');
      skeletonRows(component).forEach((row) => {
        expect(row.props['aria-hidden']).toBe('true');
      });

      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['Generated Q1', 'Generated Q2'] });
        await flushPromises();
      });

      expect(titles(component)).toEqual(['Generated Q1', 'Generated Q2']);
      expect(skeletonRows(component)).toHaveLength(0);
      expect(starterContainer(component).props['aria-busy']).toBeUndefined();
    });

    it('uses the configured count for placeholders when there are no predefined questions, capped at 6', () => {
      controllableFetch();
      const configured = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsCount: 8,
        persona: {},
      });
      expect(skeletonRows(configured)).toHaveLength(6);
      expect(titles(configured)).toEqual([]);

      controllableFetch();
      const defaulted = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        persona: {},
      });
      expect(skeletonRows(defaulted)).toHaveLength(4);

      controllableFetch();
      const manyPredefined = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsCount: 2,
        persona: {
          starter_messages: Array.from({ length: 9 }, (_, index) => ({
            name: `Static ${index}`,
            message: `Static ${index}`,
          })),
        },
      });
      expect(skeletonRows(manyPredefined)).toHaveLength(6);
    });

    it('keeps the heading during loading only when it will show afterwards too', async () => {
      controllableFetch();
      const withPredefined = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        starterPromptsHeading: 'Starter Prompts',
        persona: {
          starter_messages: [{ name: 'Static A', message: 'Static A' }],
        },
      });
      expect(heading(withPredefined)).toHaveLength(1);

      const withoutPredefinedFetch = controllableFetch();
      const withoutPredefined = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        starterPromptsHeading: 'Starter Prompts',
        persona: {},
      });
      expect(heading(withoutPredefined)).toHaveLength(0);

      await renderer.act(async () => {
        withoutPredefinedFetch.resolveWith({ questions: ['Generated Q1'] });
        await flushPromises();
      });
      expect(heading(withoutPredefined)).toHaveLength(1);
    });

    it('prefers the block starter prompts over persona starter messages as predefined questions', async () => {
      const customFetch = controllableFetch();
      const customComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        enableStarterPrompts: true,
        starterPrompts: [
          { name: 'Custom A', message: 'A' },
          { name: 'Custom B', message: 'B' },
        ],
        persona: {
          starter_messages: [{ name: 'Persona A', message: 'A' }],
        },
      });
      expect(customFetch.body().wait).toBe(false);
      expect(skeletonRows(customComponent)).toHaveLength(2);
      await renderer.act(async () => {
        customFetch.resolveWith({ questions: [] });
        await flushPromises();
      });
      expect(titles(customComponent)).toEqual(['Custom A', 'Custom B']);

      const personaFetch = controllableFetch();
      const personaComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        enableStarterPrompts: true,
        starterPrompts: [],
        persona: {
          starter_messages: [{ name: 'Persona A', message: 'A' }],
        },
      });
      expect(personaFetch.body().wait).toBe(false);
      expect(skeletonRows(personaComponent)).toHaveLength(1);
      await renderer.act(async () => {
        personaFetch.resolveWith({ questions: [] });
        await flushPromises();
      });
      expect(titles(personaComponent)).toEqual(['Persona A']);
    });

    it('shows the predefined questions at once on an empty or pending answer, without waiting for 2 s', async () => {
      vi.useFakeTimers();
      const pendingFetch = controllableFetch();
      const pendingComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Pending Fallback', message: 'A' }],
        },
      });
      await renderer.act(async () => {
        pendingFetch.resolveWith({ questions: [], pending: true });
        await flushPromises();
      });
      expect(titles(pendingComponent)).toEqual(['Pending Fallback']);
      expect(skeletonRows(pendingComponent)).toHaveLength(0);
      expect(
        starterContainer(pendingComponent).props['aria-busy'],
      ).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);

      const emptyFetch = controllableFetch();
      const emptyComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Empty Fallback', message: 'A' }],
        },
      });
      await renderer.act(async () => {
        emptyFetch.resolveWith({ questions: [] });
        await flushPromises();
      });
      expect(titles(emptyComponent)).toEqual(['Empty Fallback']);
      expect(skeletonRows(emptyComponent)).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('shows the predefined questions at once when the request fails', async () => {
      vi.useFakeTimers();
      const rejectingFetch = controllableFetch();
      const rejectedComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Network Fallback', message: 'A' }],
        },
      });
      await renderer.act(async () => {
        rejectingFetch.rejectWith(new Error('Network error'));
        await flushPromises();
      });
      expect(titles(rejectedComponent)).toEqual(['Network Fallback']);
      expect(skeletonRows(rejectedComponent)).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);

      const nonOkFetch = controllableFetch();
      const nonOkComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Non-ok Fallback', message: 'A' }],
        },
      });
      await renderer.act(async () => {
        nonOkFetch.resolveWith({ questions: ['Ignored Q'] }, { ok: false });
        await flushPromises();
      });
      expect(titles(nonOkComponent)).toEqual(['Non-ok Fallback']);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('falls back to custom starter prompts when the request returns no questions', async () => {
      const fetch = controllableFetch();
      const component = renderAndTrack({
        block: 'test-block',
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        enableStarterPrompts: true,
        starterPrompts: [{ name: 'Custom Prompt', message: 'Custom Msg' }],
      });
      expect(fetch.body().wait).toBe(false);

      await renderer.act(async () => {
        fetch.resolveWith({ questions: [] });
        await flushPromises();
      });

      expect(titles(component)).toEqual(['Custom Prompt']);
    });

    it('aborts and shows the predefined questions after 2 s and not before', () => {
      vi.useFakeTimers();
      const fetch = controllableFetch();
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Timeout Fallback', message: 'A' }],
        },
      });
      const signal = fetch.signal();
      expect(signal.aborted).toBe(false);

      renderer.act(() => {
        vi.advanceTimersByTime(PREDEFINED_FALLBACK_TIMEOUT_MS - 1);
      });
      expect(skeletonRows(component)).toHaveLength(1);
      expect(titles(component)).toEqual([]);
      expect(starterContainer(component).props['aria-busy']).toBe('true');
      expect(signal.aborted).toBe(false);

      renderer.act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(signal.aborted).toBe(true);
      expect(titles(component)).toEqual(['Timeout Fallback']);
      expect(skeletonRows(component)).toHaveLength(0);
      expect(starterContainer(component).props['aria-busy']).toBeUndefined();
    });

    it('ignores a late answer after the 2 s fallback is shown', async () => {
      vi.useFakeTimers();
      const fetch = controllableFetch();
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Kept Fallback', message: 'A' }],
        },
      });

      renderer.act(() => {
        vi.advanceTimersByTime(PREDEFINED_FALLBACK_TIMEOUT_MS);
      });
      expect(titles(component)).toEqual(['Kept Fallback']);

      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['Late Generated Q'] });
        await flushPromises();
      });

      expect(titles(component)).toEqual(['Kept Fallback']);
    });

    it('does not send wait and keeps loading until the answer when there are no predefined questions', async () => {
      const fetch = controllableFetch();
      const component = renderAndTrack({
        block: 'test-block',
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsCount: 4,
        showAssistantPrompts: false,
        persona: {},
      });

      const body = fetch.body();
      expect('wait' in body).toBe(false);
      expect(skeletonRows(component)).toHaveLength(4);
      expect(starterContainer(component).props['aria-busy']).toBe('true');
      expect(titles(component)).toEqual([]);

      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['Generated Q1'] });
        await flushPromises();
      });

      expect(titles(component)).toEqual(['Generated Q1']);
      expect(skeletonRows(component)).toHaveLength(0);
      expect(starterContainer(component).props['aria-busy']).toBeUndefined();
    });

    it('shows nothing and stops loading when there are no predefined questions and the answer is empty or an error', async () => {
      const emptyFetch = controllableFetch();
      const emptyComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {},
      });
      await renderer.act(async () => {
        emptyFetch.resolveWith({ questions: [] });
        await flushPromises();
      });
      expect(titles(emptyComponent)).toEqual([]);
      expect(skeletonRows(emptyComponent)).toHaveLength(0);
      expect(
        starterContainer(emptyComponent).props['aria-busy'],
      ).toBeUndefined();

      const failingFetch = controllableFetch();
      const failingComponent = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {},
      });
      await renderer.act(async () => {
        failingFetch.rejectWith(new Error('Network error'));
        await flushPromises();
      });
      expect(titles(failingComponent)).toEqual([]);
      expect(skeletonRows(failingComponent)).toHaveLength(0);
      expect(
        starterContainer(failingComponent).props['aria-busy'],
      ).toBeUndefined();
    });

    it('gives up after 65 s and not before when there are no predefined questions, showing nothing and aborting the request', () => {
      vi.useFakeTimers();
      const fetch = controllableFetch();
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        starterPromptsHeading: 'Starter Prompts',
        persona: {},
      });
      const signal = fetch.signal();

      renderer.act(() => {
        vi.advanceTimersByTime(GENERATED_QUESTIONS_TIMEOUT_MS - 1);
      });
      expect(skeletonRows(component)).toHaveLength(4);
      expect(starterContainer(component).props['aria-busy']).toBe('true');
      expect(signal.aborted).toBe(false);

      renderer.act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(signal.aborted).toBe(true);
      expect(titles(component)).toEqual([]);
      expect(skeletonRows(component)).toHaveLength(0);
      expect(starterContainer(component).props['aria-busy']).toBeUndefined();
      expect(heading(component)).toHaveLength(0);
    });

    it('ignores a late answer after giving up at 65 s', async () => {
      vi.useFakeTimers();
      const fetch = controllableFetch();
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {},
      });

      renderer.act(() => {
        vi.advanceTimersByTime(GENERATED_QUESTIONS_TIMEOUT_MS);
      });
      expect(titles(component)).toEqual([]);

      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['Too Late Q'] });
        await flushPromises();
      });

      expect(titles(component)).toEqual([]);
    });

    it('aborts the request and clears timers on unmount without updating state afterwards', async () => {
      vi.useFakeTimers();
      const fetch = controllableFetch({ rejectOnAbort: true });
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {
          starter_messages: [{ name: 'Unmount Fallback', message: 'A' }],
        },
      });
      const signal = fetch.signal();

      renderer.act(() => {
        component.unmount();
      });
      expect(signal.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      await renderer.act(async () => {
        await flushPromises();
      });
      renderer.act(() => {
        vi.advanceTimersByTime(GENERATED_QUESTIONS_TIMEOUT_MS);
      });

      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it('does not update state when a non-aborting fetch resolves after unmount', async () => {
      const fetch = controllableFetch();
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        persona: {},
      });
      const signal = fetch.signal();

      renderer.act(() => {
        component.unmount();
      });
      expect(signal.aborted).toBe(true);

      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['After Unmount Q'] });
        await flushPromises();
      });

      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it('does not read or write localStorage and ignores old cached entries', async () => {
      const localStorageAccesses = trapLocalStorage();
      try {
        const fetch = controllableFetch();
        const component = renderAndTrack({
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          seedQuestionsCacheMinutes: 60,
          persona: {},
        });

        await renderer.act(async () => {
          fetch.resolveWith({ questions: ['Generated Q1'] });
          await flushPromises();
        });

        expect(titles(component)).toEqual(['Generated Q1']);
        expect(localStorageAccesses()).toBe(0);
      } finally {
        restoreLocalStorage();
      }
    });

    it('keeps working for a block that still has seedQuestionsCacheMinutes saved', async () => {
      const fetch = controllableFetch();
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        seedQuestionsCacheMinutes: 60,
        persona: {
          starter_messages: [{ name: 'Static A', message: 'A' }],
        },
      });

      expect(fetch.body().wait).toBe(false);
      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['Generated Q1'] });
        await flushPromises();
      });

      expect(titles(component)).toEqual(['Generated Q1']);
    });

    it('calls onChoice with the generated question when clicked', async () => {
      click_signal.current = null;
      const fetch = controllableFetch();

      const component = renderAndTrack({
        block: 'test-block',
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        showAssistantPrompts: false,
        persona: {},
      });

      await renderer.act(async () => {
        fetch.resolveWith({ questions: ['Generated Q1'] });
        await flushPromises();
      });

      const button = component.root.findByProps({
        className: 'ui button starter-message',
      });
      button.props.onClick();
      expect(onChoiceMock).toHaveBeenCalledWith('Generated Q1');
    });

    it('does not send a new request when other block settings change', async () => {
      const fetch = controllableFetch();
      const persona = {
        starter_messages: [{ name: 'Static A', message: 'A' }],
      };
      const component = renderAndTrack({
        block: 'edit-block-1',
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsTopics: [{ topic: 'A' }],
        seedQuestionsCount: 4,
        starterPromptsHeading: 'Heading A',
        persona,
      });

      expect(fetch.fetchMock).toHaveBeenCalledTimes(1);

      await updateComponent(component, {
        block: 'edit-block-2',
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsTopics: [{ topic: 'AB' }],
        seedQuestionsCount: 6,
        starterPromptsHeading: 'Heading B',
        enableStarterPrompts: true,
        starterPrompts: [{ name: 'Custom Prompt', message: 'Custom Msg' }],
        persona,
      });

      expect(fetch.fetchMock).toHaveBeenCalledTimes(1);
    });

    it('sends one new request per change of the question assistant or the chat persona', async () => {
      const fetchMock = vi.fn(() => new Promise(() => {}));
      global.fetch = fetchMock;
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 1,
        persona: { id: 1, name: 'Persona A', starter_messages: [] },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await updateComponent(component, {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 2,
        persona: { id: 1, name: 'Persona A', starter_messages: [] },
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await updateComponent(component, {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 2,
        persona: { id: 2, name: 'Persona B', starter_messages: [] },
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);

      // Re-rendering with the same combination, even a new persona object with
      // the same identity and other changed settings, sends no new request.
      await updateComponent(component, {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 2,
        seedQuestionsTopics: [{ topic: 'Changed' }],
        persona: { id: 2, name: 'Persona B', starter_messages: [] },
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('keeps loading for the new assistant when the previous request resolves with questions after an assistant switch', async () => {
      await assertStaleAnswerIgnored((call) =>
        call.resolveWith({ questions: ['A Question'] }),
      );
    });

    it('keeps loading for the new assistant when the previous request rejects with AbortError after an assistant switch', async () => {
      await assertStaleAnswerIgnored((call) =>
        call.rejectWith(
          Object.assign(new Error('The operation was aborted.'), {
            name: 'AbortError',
          }),
        ),
      );
    });

    async function assertStaleAnswerIgnored(settleA) {
      const fetch = controllableFetchSequence();
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        persona: { id: 1, name: 'Persona A', starter_messages: [] },
      });
      expect(fetch.calls).toHaveLength(1);
      const signalA = fetch.calls[0].signal;
      expect(signalA.aborted).toBe(false);

      await updateComponent(component, {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        persona: { id: 2, name: 'Persona B', starter_messages: [] },
      });
      expect(fetch.calls).toHaveLength(2);
      expect(signalA.aborted).toBe(true);
      const signalB = fetch.calls[1].signal;
      expect(signalB.aborted).toBe(false);

      await renderer.act(async () => {
        settleA(fetch.calls[0]);
        await flushPromises();
      });

      expect(skeletonRows(component)).toHaveLength(4);
      expect(starterContainer(component).props['aria-busy']).toBe('true');
      expect(titles(component)).toEqual([]);

      await renderer.act(async () => {
        fetch.calls[1].resolveWith({ questions: ['B Question'] });
        await flushPromises();
      });
      expect(titles(component)).toEqual(['B Question']);
      expect(skeletonRows(component)).toHaveLength(0);
      expect(signalB.aborted).toBe(false);
    }

    it('turning generation off sends no request and shows the usual prompts without loading state', async () => {
      const fetchMock = vi.fn(() => new Promise(() => {}));
      global.fetch = fetchMock;
      const component = renderAndTrack({
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        persona: {
          starter_messages: [{ name: 'Static A', message: 'A' }],
        },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await updateComponent(component, {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: false,
        qgenAsistantId: 24,
        showAssistantPrompts: true,
        persona: {
          starter_messages: [{ name: 'Static A', message: 'A' }],
        },
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(titles(component)).toEqual(['Static A']);
      expect(skeletonRows(component)).toHaveLength(0);
      expect(starterContainer(component).props['aria-busy']).toBeUndefined();

      await updateComponent(component, {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        persona: {
          starter_messages: [{ name: 'Static A', message: 'A' }],
        },
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(skeletonRows(component)).toHaveLength(1);
    });

    it('does not show loading state, send a request, or touch localStorage when generation is off', () => {
      const localStorageAccesses = trapLocalStorage();
      try {
        const fetchMock = vi.fn();
        global.fetch = fetchMock;
        const component = renderAndTrack({
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: false,
          showAssistantPrompts: true,
          persona: {
            starter_messages: [{ name: 'Static A', message: 'A' }],
          },
        });

        expect(fetchMock).not.toHaveBeenCalled();
        expect(titles(component)).toEqual(['Static A']);
        expect(skeletonRows(component)).toHaveLength(0);
        expect(starterContainer(component).props['aria-busy']).toBeUndefined();
        expect(localStorageAccesses()).toBe(0);
      } finally {
        restoreLocalStorage();
      }
    });
  });
});
