import {
  DEFAULT_SEED_QUESTIONS_COUNT,
  DEFAULT_SEED_QUESTIONS_CACHE_MINUTES,
} from './utils/seedQuestions';
import {
  normalizeAdditionalAssistants,
  parseAssistantId,
} from './utils/assistantSelection';

export { normalizeAdditionalAssistants };

// Schema for ChatBlock
const ScoreRangeSchema = {
  title: 'Score Range',
  fieldsets: [
    {
      id: 'default',
      title: 'Default',
      fields: ['start', 'end', 'label', 'color'],
    },
  ],
  properties: {
    start: {
      title: 'Score start',
      description: 'Lower bound for this range',
      type: 'number',
    },
    end: {
      title: 'Score end',
      description: 'Upper bound for this range',
      type: 'number',
    },
    label: {
      title: 'Label',
      widget: 'slate',
      description:
        'Message to be shown to the users (rich text). If you include the {score} placeholder, it will be replaced with the score.',
    },
    // icon: {
    //   title: 'Icon name',
    //   description: 'Semantic-ui Icon names',
    //   default: 'exclamation',
    // },
    color: {
      title: 'Message color',
      description: (
        <>
          Color for the message box. See{' '}
          <a href="https://react.semantic-ui.com/collections/message/#variations-color">
            documentation
          </a>
        </>
      ),
      choices: [
        ['red', 'red'],
        ['orange', 'orange'],
        ['yellow', 'yellow'],
        ['olive', 'olive'],
        ['green', 'green'],
        ['teal', 'teal'],
        ['blue', 'blue'],
        ['violet', 'violet'],
        ['purple', 'purple'],
        ['pink', 'pink'],
        ['brown', 'brown'],
        ['black', 'black'],
      ],
    },
  },
};
export function getAvailableToolsForAssistants(assistants, selectedIds = []) {
  if (!Array.isArray(assistants)) {
    return [];
  }

  const normalizedIds = Array.isArray(selectedIds)
    ? selectedIds
        .filter((id) => id !== undefined && id !== null && id !== '')
        .map((id) => id.toString())
    : [];

  const matchedWithTools = [];
  const seenAssistantIds = new Set();
  normalizedIds.forEach((id) => {
    if (seenAssistantIds.has(id)) {
      return;
    }
    const match = assistants.find((a) => a?.id?.toString() === id);
    if (match && Array.isArray(match.tools)) {
      seenAssistantIds.add(id);
      matchedWithTools.push(match);
    }
  });

  const sourceAssistants =
    matchedWithTools.length > 0 ? matchedWithTools : assistants;

  const seenToolIds = new Set();
  const tools = [];
  sourceAssistants.forEach((assistant) => {
    (Array.isArray(assistant?.tools) ? assistant.tools : []).forEach((tool) => {
      if (tool && tool.chat_selectable !== false && !seenToolIds.has(tool.id)) {
        seenToolIds.add(tool.id);
        tools.push(tool);
      }
    });
  });

  return tools;
}

export function ChatBlockSchema({ assistants, data = {} }) {
  const assistantChoices = () =>
    Array.isArray(assistants)
      ? assistants.map(({ id, name }) => [id.toString(), name])
      : [];

  const defaultAssistantId = parseAssistantId(data.assistant);

  const additionalAssistantChoices = () =>
    assistantChoices().filter(([id]) => id !== defaultAssistantId);

  const selectedAssistantIds = [
    data.assistant,
    ...normalizeAdditionalAssistants(
      data.additionalAssistants,
      defaultAssistantId,
    ),
  ];

  const toolChoices = () =>
    getAvailableToolsForAssistants(assistants, selectedAssistantIds).map(
      (t) => [
        t.id.toString(),
        t.mcp_server_id
          ? `${t.display_name || t.name} (MCP)`
          : t.display_name || t.name,
      ],
    );

  return {
    title: 'Chatbot',
    fieldsets: [
      {
        id: 'default',
        title: 'Default',
        fields: [
          'chatTitle',
          'assistant',
          'additionalAssistants',
          'qgenAsistantId',
          'placeholderPrompt',
          'height',
          'enableGeneratedSeedQuestions',
          ...(data.enableGeneratedSeedQuestions
            ? [
                'seedQuestionsTopics',
                'seedQuestionsCount',
                'seedQuestionsCacheMinutes',
              ]
            : []),
          'enableStarterPrompts',
          ...(data.enableStarterPrompts ? ['starterPrompts'] : []),
          ...(data.enableGeneratedSeedQuestions
            ? []
            : ['showAssistantPrompts']),
          'starterPromptsHeading',
          'starterPromptsPosition',
          'enableQgen',
          'deepResearch',
          'contextBudgetChars',
          'enableShowTotalFailMessage',
          ...(data.enableShowTotalFailMessage ? ['totalFailMessage'] : []),
          'qualityCheck',
          ...(data.qualityCheck && data.qualityCheck === 'ondemand_toggle'
            ? ['onDemandInputToggle']
            : []),
          ...(data.qualityCheck && data.qualityCheck !== 'disabled'
            ? [
                'maxContextSegments',
                'batchSize',
                'noSupportDocumentsMessage',
                'qualityCheckContext',
                'chunkEvidenceWindow',
                'qualityCheckStages',
              ]
            : []),
          'enableFeedback',
          ...(data.enableFeedback ? ['feedbackReasons'] : []),
          'enableDownload',
          'enableShare',
          'enableSpeechInput',
          'enableReadAloud',
          'enableToolSelection',
          ...(data.enableToolSelection
            ? ['allowedTools', 'defaultEnabledTools']
            : []),
          'stopButton',
          'enableMatomoTracking',
          'scrollToInput',
          'showAssistantTitle',
          'showAssistantDescription',
          'onyxVersion',
        ],
      },
    ],
    properties: {
      // NOTE: the `variation` field is NOT declared here on purpose. Volto
      // core injects it automatically in the block sidebar
      // (withVariationSchemaEnhancer, wired into BlockDataForm) from
      // blocksConfig.eeaChatbot.variations whenever 2+ variations are
      // registered. See @plone/volto/helpers/Extensions.
      enableShowTotalFailMessage: {
        title: 'Show total failure message',
        type: 'boolean',
        default: false,
      },
      totalFailMessage: {
        title: "Message when there's no citations",
        widget: 'slate',
        default: [
          {
            type: 'p',
            children: [
              {
                text: "The AI provided answer doesn't include citations. For safety reasons we will not show it.",
              },
            ],
          },
        ],
      },
      noSupportDocumentsMessage: {
        title: 'No sources message',
        description: 'This message will be shown instead of the sources',
        widget: 'slate',
        default: [
          {
            type: 'p',
            children: [
              { text: 'No supported information found in the documents' },
            ],
          },
        ],
      },
      deepResearch: {
        title: 'Deep research',
        choices: [
          ['always_on', 'Always on'],
          ['unavailable', 'Unavailable'],
          ['user_on', 'User choice, on by default'],
          ['user_off', 'User choice, off by default'],
        ],
      },
      contextBudgetChars: {
        title: 'Context carry-over limit',
        type: 'number',
        description:
          'Maximum number of characters of earlier conversation carried into a new session when continuing a shared conversation or switching assistant. Leave empty to use the site default.',
      },
      assistant: {
        title: 'Assistant',
        choices: assistantChoices(),
      },
      additionalAssistants: {
        title: 'Additional assistants',
        description:
          'Select additional assistants visitors can switch to. The default assistant is always offered and comes first; these are offered after it in this order.',
        type: 'array',
        items: {
          type: 'string',
          choices: additionalAssistantChoices(),
        },
      },
      qgenAsistantId: {
        title: 'QAssistant',
        choices: assistantChoices(),
        description: 'The assistant used to generate the related questions',
      },
      enableQgen: {
        title: 'Enable related question generation',
        type: 'boolean',
        default: false,
      },
      enableFeedback: {
        title: 'Enable feedback',
        type: 'boolean',
        default: true,
      },
      stopButton: {
        title: 'Stop generation button',
        choices: [
          ['disabled', 'Disabled'],
          ['input', 'Inline text input'],
          ['floating', 'Floating pill'],
          ['message_loader', 'Inline message loader'],
        ],
        default: 'floating',
        description:
          'Choose where and how the stop generation button appears during response generation',
      },
      qualityCheck: {
        title: 'Quality checks',
        choices: [
          ['disabled', 'Disabled'],
          ['enabled', 'Enabled'],
          ['ondemand', 'On demand'],
          ['ondemand_toggle', 'On demand (show toggle on input)'],
        ],
        default: 'disabled',
        description: 'Show Halloumi-based automated quality check',
      },
      onDemandInputToggle: {
        title: 'Fact-check AI toggle default state',
        type: 'boolean',
        default: true,
        description:
          'Sets the default state of the fact-check AI toggle. When enabled, quality checks run automatically; when disabled, users must enable them manually.',
      },
      qualityCheckContext: {
        title: 'Context documents',
        default: 'citations',
        choices: [
          ['citations', 'Only cited documents'],
          ['all', 'All documents passed to LLM'],
        ],
      },
      chunkEvidenceWindow: {
        title: 'Evidence window (chunks around each source)',
        type: 'number',
        default: 2,
        description:
          'How many Onyx chunks to fetch on each side of the matched chunk before ' +
          'fact-checking. 0 = centre chunk only (usually not enough), 2 = what Onyx ' +
          'feeds the answer generator by default, 5 = Onyx at its widest. Each extra ' +
          'step costs two more chunk requests per document, and values above 20 are ' +
          'clamped.',
      },
      qualityCheckStages: {
        title: 'Score ranges',
        widget: 'object_list',
        schema: ScoreRangeSchema,
        description: `Messages to be shown based on the averaged Halloumi
score. Make sure that there are no gaps in the ranges and that the entire
range is from 0 to 100`,
        default: [
          {
            '@id': 'one',
            label:
              '❌ {score} factuality score. Not supported by our content. Likely guesses—always double-check.',
            start: 0,
            end: 19,
            color: 'red',
          },
          {
            '@id': 'two',
            label:
              '❗ {score} factuality score. Mostly not supported—likely based on AI logic. Please verify elsewhere.',
            start: 20,
            end: 39,
            color: 'orange',
          },
          {
            '@id': 'three',
            label:
              '⚠️ {score} factuality score. Partially supported. Double-check if using for important decisions.',
            start: 40,
            end: 79,
            color: 'yellow',
          },
          {
            '@id': 'four',
            label:
              'ℹ️ {score} factuality score. Mostly supported, but some parts may not be. Consider checking key points.',
            start: 80,
            end: 94,
            color: 'olive',
          },
          {
            '@id': 'five',
            label:
              '✅ {score} factuality score. Fully supported by our content. Safe to trust—no need to double-check.',
            start: 95,
            end: 100,
            color: 'green',
          },
        ],
      },
      maxContextSegments: {
        title: 'Max context segments',
        type: 'number',
        default: 100,
        description:
          'Optimize quality check performance by grouping sentences into a max number of segments. Set to 0 to disable grouping and instead use one sentence per segment.',
      },
      batchSize: {
        title: 'Batch size',
        type: 'number',
        default: 20,
        description:
          'Number of claims to verify per LLM call. Higher values mean fewer LLM calls but larger prompts. Set to 1 for sequential per-claim verification.',
      },
      feedbackReasons: {
        title: 'Feedback reasons',
        description: 'Select the reasons for negative feedback.',
        choices: [
          ['Repetitive', 'Repetitive'],
          ['Irrelevant', 'Irrelevant'],
          ['Inaccurate/Incomplete', 'Inaccurate/Incomplete'],
          ['Unclear', 'Unclear'],
          ['Slow', 'Slow'],
          ['Wrong source(s)', 'Wrong source(s)'],
          ['Too long', 'Too long'],
          ['Too short', 'Too short'],
          ['Outdated sources', 'Outdated sources'],
          [
            'Too many follow-up questions needed',
            'Too many follow-up questions needed',
          ],
        ],
        isMulti: true,
        default: [
          'Repetitive',
          'Irrelevant',
          'Inaccurate/Incomplete',
          'Unclear',
          'Slow',
          'Wrong source(s)',
          'Too long',
          'Too short',
          'Outdated sources',
          'Too many follow-up questions needed',
        ],
      },
      enableGeneratedSeedQuestions: {
        title: 'Generate seed questions',
        type: 'boolean',
        default: false,
        description:
          'Randomly generate seed questions from the related questions generator for the active knowledge base.',
      },
      seedQuestionsTopics: {
        title: 'Seed questions topics',
        description: 'Add topics to evenly distribute questions across.',
        widget: 'object_list',
        schema: {
          title: 'Topic',
          fieldsets: [
            {
              id: 'default',
              title: 'Default',
              fields: ['topic'],
            },
          ],
          properties: {
            topic: {
              title: 'Topic',
              type: 'string',
            },
          },
          required: ['topic'],
        },
      },
      seedQuestionsCount: {
        title: 'Number of seed questions',
        description: 'Total number of seed questions to generate (e.g. 4).',
        type: 'number',
        default: DEFAULT_SEED_QUESTIONS_COUNT,
      },
      seedQuestionsCacheMinutes: {
        title: 'Cache duration (minutes)',
        description:
          'How long to cache generated seed questions in minutes (e.g. 10 for 10 minutes, 1440 for 24 hours).',
        type: 'number',
        default: DEFAULT_SEED_QUESTIONS_CACHE_MINUTES,
      },
      enableStarterPrompts: {
        title: 'Enable custom starter prompts',
        type: 'boolean',
        default: false,
        description: data.enableGeneratedSeedQuestions
          ? 'Define custom clickable messages shown to visitors until generated questions are available.'
          : 'Define custom clickable messages to initiate a chat with the assistant.',
      },
      starterPrompts: {
        title: 'Starter prompts',
        widget: 'object_list',
        schema: {
          title: 'Prompt',
          fieldsets: [
            {
              id: 'default',
              title: 'Default',
              fields: ['name', 'description', 'message'],
            },
          ],
          properties: {
            name: {
              title: 'Title',
              description: 'Starter prompt title shown on the button.',
            },
            description: {
              title: 'Description',
              description: 'Starter prompt description shown on the button.',
            },
            message: {
              title: 'Message',
              type: 'string',
              description:
                'Message sent to the assistant when the button is clicked.',
            },
          },
          required: ['message', 'name'],
        },
      },
      starterPromptsPosition: {
        title: 'Prompts Position',
        type: 'string',
        choices: [
          ['top', 'Top'],
          ['bottom', 'Bottom'],
        ],
        default: 'top',
      },
      starterPromptsHeading: {
        title: 'Prompts Heading',
        type: 'string',
        description:
          'Heading shown above the starter prompts (e.g. "Try the following questions")',
      },
      enableMatomoTracking: {
        type: 'boolean',
        title: 'Enable Matomo tracking',
        configPath: 'enableMatomoTracking',
        default: true,
        description:
          'Enable tracking of user interactions via Matomo Analytics. When enabled, the chatbot will send events for: ' +
          'starter prompt clicks, user-submitted questions, clicks on related questions, and feedback on answers (positive/negative).',
      },
      enableDownload: {
        title: 'Enable download',
        type: 'boolean',
        default: false,
        description:
          'Allow users to export and download conversations as Markdown, Word (DOCX), HTML, or PDF.',
      },
      enableShare: {
        title: 'Enable share conversation',
        type: 'boolean',
        default: false,
        description:
          'Allow users to share conversations via a public shareable link.',
      },
      enableSpeechInput: {
        title: 'Enable voice input',
        type: 'boolean',
        default: false,
        description:
          "Allow visitors to dictate into the message box. Recognition runs on the visitor's device; the microphone is only shown where the browser can do that.",
      },
      enableReadAloud: {
        title: 'Enable read aloud',
        type: 'boolean',
        default: false,
        description:
          "Allow visitors to listen to assistant answers using the browser's on-device voices.",
      },
      enableToolSelection: {
        title: 'Enable tool selection',
        type: 'boolean',
        default: false,
        description:
          'Allow users to enable or disable tools and MCP connectors from the chat UI.',
      },
      allowedTools: {
        title: 'Exposed tools',
        description:
          'Select which tools and MCP connectors to expose to users in the tools dropdown. If none selected, all tools configured on the assistant are exposed.',
        choices: toolChoices(),
        isMulti: true,
      },
      defaultEnabledTools: {
        title: 'Default active tools',
        description:
          'Select which exposed tools are enabled by default for new conversations. If none selected, only internal search is active by default.',
        choices: toolChoices(),
        isMulti: true,
      },
      placeholderPrompt: {
        default: 'Ask a question',
        title: 'Prompt',
      },
      showAssistantTitle: {
        title: 'Show assistant title',
        type: 'boolean',
        default: true,
      },
      showAssistantDescription: {
        title: 'Show assistant description',
        type: 'boolean',
        default: true,
      },
      onyxVersion: {
        title: 'Onyx API version',
        choices: [
          ['2', 'Onyx 2.x'],
          ['3', 'Onyx 3.x'],
        ],
        default: '3',
        description:
          'Select which Onyx API version the backend is running. ' +
          'Onyx 2.x uses the legacy send-message payload; ' +
          'Onyx 3.x uses the new send-message payload with placement-based streaming.',
      },
      showAssistantPrompts: {
        title: 'Show predefined prompts',
        type: 'boolean',
        default: true,
        description: 'Display assistant-provided prompts.',
      },
      chatTitle: {
        title: 'Chat title',
        description: 'Chat are saved with this title. Visible only in Onyx',
        default: 'Online public chat',
      },
      height: {
        title: (
          <a
            target="_blank"
            rel="noreferrer"
            href="https://developer.mozilla.org/en-US/docs/Web/CSS/height"
          >
            Height
          </a>
        ),
        description:
          'Chat window height. ' +
          'Use CSS numeric dimension (ex: 500px or 70vh).',
      },
      scrollToInput: {
        title: 'Scroll the page to focus on the chat input',
        type: 'boolean',
      },
    },
    required: [],
  };
}
