import { MemoryRouter } from 'react-router-dom';
import configureStore from 'redux-mock-store';
import renderer from 'react-test-renderer';

import '@testing-library/jest-dom';
import { Provider } from 'react-intl-redux';
import EmptyState, {
  click_signal,
} from '@eeacms/volto-eea-chatbot/ChatBlock/components/EmptyState';
import { resetSeedQuestionsStore } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/seedQuestionsStore';

const mockStore = configureStore();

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
    let mockStorage = {};

    const cacheKey = 'eea_seed_questions_default_test-block';

    const seedCache = (questions, ageMinutes = 0) => {
      mockStorage[cacheKey] = JSON.stringify({
        timestamp: Date.now() - ageMinutes * 60 * 1000,
        questions,
      });
    };

    const cachedQuestions = () => {
      const raw = mockStorage[cacheKey];
      return raw ? JSON.parse(raw).questions : null;
    };

    const titles = (component) =>
      component.root
        .findAllByProps({ className: 'starter-message-title' })
        .map((node) => node.children.join(''));

    beforeEach(() => {
      click_signal.current = null;
      originalFetch = global.fetch;
      mockStorage = {};
      resetSeedQuestionsStore();
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: vi.fn((key) => mockStorage[key] || null),
          setItem: vi.fn((key, val) => {
            mockStorage[key] = val;
          }),
          removeItem: vi.fn((key) => {
            delete mockStorage[key];
          }),
        },
        writable: true,
      });
    });

    afterEach(() => {
      click_signal.current = null;
      global.fetch = originalFetch;
      resetSeedQuestionsStore();
    });

    it('passes qgenAsistantId and persona in POST body when defined', () => {
      global.fetch = vi.fn(() => new Promise(() => {}));

      const props = {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsCount: 4,
        persona: { name: 'Climate-ADAPT', description: 'Adaptation platform' },
      };

      renderer.act(() => {
        renderComponent(props);
      });
      expect(global.fetch).toHaveBeenCalledWith(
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
      global.fetch = vi.fn(() => new Promise(() => {}));

      const props = {
        onChoice: onChoiceMock,
        enableGeneratedSeedQuestions: true,
        qgenAsistantId: 24,
        seedQuestionsTopics: [
          { topic: 'Biodiversity' },
          { topic: 'Freshwater rivers' },
        ],
        seedQuestionsCount: 6,
      };

      renderer.act(() => {
        renderComponent(props);
      });
      expect(global.fetch).toHaveBeenCalledWith(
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

    it('shows persona starter messages while generating, without skeletons', () => {
      global.fetch = vi.fn(() => new Promise(() => {}));

      let component;
      renderer.act(() => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: {
            starter_messages: [
              { name: 'Static A', message: 'Static A' },
              { name: 'Static B', message: 'Static B' },
            ],
          },
        });
      });

      expect(titles(component)).toEqual(['Static A', 'Static B']);
      expect(
        component.root.findAllByProps({
          className: 'starter-message starter-message-skeleton',
        }),
      ).toHaveLength(0);
    });

    it('shows custom starter prompts while generating, without skeletons', () => {
      global.fetch = vi.fn(() => new Promise(() => {}));

      let component;
      renderer.act(() => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          enableStarterPrompts: true,
          starterPrompts: [{ name: 'Custom Prompt', message: 'Custom Msg' }],
        });
      });

      expect(titles(component)).toEqual(['Custom Prompt']);
    });

    it('keeps the visible prompts and only caches when generation completes', async () => {
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({ questions: ['Generated Q1', 'Generated Q2'] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: { starter_messages: [{ name: 'Static A', message: 'A' }] },
        });
      });

      expect(titles(component)).toEqual(['Static A']);
      expect(cachedQuestions()).toEqual(['Generated Q1', 'Generated Q2']);
    });

    it('shows generated questions immediately when nothing else can be shown', async () => {
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ questions: ['Generated Q1'] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          showAssistantPrompts: false,
          persona: {},
        });
      });

      expect(titles(component)).toEqual(['Generated Q1']);
    });

    it('calls onChoice with the generated question when clicked', async () => {
      click_signal.current = null;
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ questions: ['Generated Q1'] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          showAssistantPrompts: false,
          persona: {},
        });
      });

      const button = component.root.findByProps({
        className: 'ui button starter-message',
      });
      button.props.onClick();
      expect(onChoiceMock).toHaveBeenCalledWith('Generated Q1');
    });

    it('does not re-fetch when typing or changing topics in edit mode', async () => {
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ questions: ['Initial Q1'] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'edit-block-1',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          seedQuestionsTopics: [{ topic: 'A' }],
        });
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);

      await renderer.act(async () => {
        component.update(
          <Provider store={store}>
            <MemoryRouter>
              <EmptyState
                block="edit-block-1"
                onChoice={onChoiceMock}
                enableGeneratedSeedQuestions={true}
                seedQuestionsTopics={[{ topic: 'AB' }]}
              />
            </MemoryRouter>
          </Provider>,
        );
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('uses fresh cached seed questions without fetching', () => {
      global.fetch = vi.fn();
      seedCache(['Cached Q1', 'Cached Q2']);

      let component;
      renderer.act(() => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
        });
      });

      expect(global.fetch).not.toHaveBeenCalled();
      expect(titles(component)).toEqual(['Cached Q1', 'Cached Q2']);
    });

    it('resolves cacheKey using block_id when block is omitted', () => {
      global.fetch = vi.fn();
      mockStorage['eea_seed_questions_default_my-block-id'] = JSON.stringify({
        timestamp: Date.now(),
        questions: ['Cached by block_id'],
      });

      let component;
      renderer.act(() => {
        component = renderComponent({
          block_id: 'my-block-id',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
        });
      });

      expect(global.fetch).not.toHaveBeenCalled();
      expect(titles(component)).toEqual(['Cached by block_id']);
    });

    it('keeps expired cached questions visible while regenerating', async () => {
      seedCache(['Expired Q'], 120);
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ questions: ['Fresh Q1', 'Fresh Q2'] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          seedQuestionsCacheMinutes: 60,
        });
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(titles(component)).toEqual(['Expired Q']);
      expect(cachedQuestions()).toEqual(['Fresh Q1', 'Fresh Q2']);
    });

    it('keeps expired cached questions and does not overwrite them when generation fails', async () => {
      seedCache(['Expired Q'], 120);
      global.fetch = vi.fn(() => Promise.reject(new Error('Network error')));

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          seedQuestionsCacheMinutes: 60,
        });
      });

      expect(titles(component)).toEqual(['Expired Q']);
      expect(cachedQuestions()).toEqual(['Expired Q']);
    });

    it('falls back to persona starter messages when the request fails', async () => {
      global.fetch = vi.fn(() => Promise.reject(new Error('Network error')));

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: {
            starter_messages: [
              { name: 'Fallback Prompt', message: 'Fallback Msg' },
            ],
          },
        });
      });

      expect(titles(component)).toEqual(['Fallback Prompt']);
    });

    it('falls back to custom starter prompts when the request returns no questions', async () => {
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ questions: [] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          enableStarterPrompts: true,
          starterPrompts: [{ name: 'Custom Prompt', message: 'Custom Msg' }],
        });
      });

      expect(titles(component)).toEqual(['Custom Prompt']);
    });

    it('finishes generation after the user starts chatting and the component unmounts', async () => {
      let resolveFetch;
      global.fetch = vi.fn(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: { starter_messages: [{ name: 'Static A', message: 'A' }] },
        });
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const signal = global.fetch.mock.calls[0][1].signal;

      renderer.act(() => {
        component.unmount();
      });

      await renderer.act(async () => {
        resolveFetch({
          ok: true,
          json: () => Promise.resolve({ questions: ['Background Q'] }),
        });
      });

      expect(cachedQuestions()).toEqual(['Background Q']);
      expect(signal.aborted).toBe(false);
    });

    it('shows generated questions when starter prompts are disabled but still stored', async () => {
      global.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ questions: ['Generated Q1'] }),
        }),
      );

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          enableStarterPrompts: false,
          starterPrompts: [{ name: 'Stored Prompt', message: 'Stored' }],
          persona: {},
        });
      });

      expect(titles(component)).toEqual(['Generated Q1']);
    });

    it('clears questions from a previous cache key', async () => {
      global.fetch = vi.fn(() => new Promise(() => {}));
      mockStorage['eea_seed_questions_default_block-a'] = JSON.stringify({
        timestamp: Date.now(),
        questions: ['Block A Q'],
      });

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'block-a',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: {},
        });
      });
      expect(titles(component)).toEqual(['Block A Q']);

      await renderer.act(async () => {
        component.update(
          <Provider store={store}>
            <MemoryRouter>
              <EmptyState
                block="block-b"
                onChoice={onChoiceMock}
                enableGeneratedSeedQuestions={true}
                persona={{ starter_messages: [{ name: 'Block B Static' }] }}
              />
            </MemoryRouter>
          </Provider>,
        );
      });

      expect(titles(component)).toEqual(['Block B Static']);
    });

    it('does not hammer the endpoint after a failure', async () => {
      global.fetch = vi.fn(() => Promise.reject(new Error('Network error')));

      let component;
      await renderer.act(async () => {
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: { starter_messages: [{ name: 'Static A', message: 'A' }] },
        });
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);

      // Remount within the cooldown window: no new request
      await renderer.act(async () => {
        component.unmount();
        component = renderComponent({
          block: 'test-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: { starter_messages: [{ name: 'Static A', message: 'A' }] },
        });
      });

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('aborts the request after 30s and keeps the visible fallback', async () => {
      vi.useFakeTimers();
      global.fetch = vi.fn((url, opts) => {
        return new Promise((resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            reject(new Error('The user aborted a request.'));
          });
        });
      });

      let component;
      renderer.act(() => {
        component = renderComponent({
          block: 'timeout-block',
          onChoice: onChoiceMock,
          enableGeneratedSeedQuestions: true,
          persona: { starter_messages: [{ name: 'Timeout Fallback' }] },
        });
      });

      await renderer.act(async () => {
        vi.advanceTimersByTime(30000);
      });

      expect(titles(component)).toEqual(['Timeout Fallback']);
      vi.useRealTimers();
    });
  });
});
