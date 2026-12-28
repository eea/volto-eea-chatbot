import '@testing-library/jest-dom';
import {
  ChatBlockSchema,
  getAvailableToolsForAssistants,
  normalizeAdditionalAssistants,
} from '@eeacms/volto-eea-chatbot/ChatBlock/schema';

describe('ChatBlockSchema', () => {
  const mockAssistants = [
    { id: 1, name: 'Assistant 1' },
    { id: 2, name: 'Assistant 2' },
  ];

  it('returns schema object with title', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.title).toBe('Chatbot');
  });

  it('returns schema with fieldsets', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.fieldsets).toBeDefined();
    expect(Array.isArray(schema.fieldsets)).toBe(true);
    expect(schema.fieldsets.length).toBeGreaterThan(0);
  });

  it('returns schema with properties', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.properties).toBeDefined();
  });

  it('includes assistant choices from assistants array', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.properties.assistant.choices).toEqual([
      ['1', 'Assistant 1'],
      ['2', 'Assistant 2'],
    ]);
  });

  it('handles empty assistants array', () => {
    const schema = ChatBlockSchema({ assistants: [], data: {} });
    expect(schema.properties.assistant.choices).toEqual([]);
  });

  it('handles undefined assistants', () => {
    const schema = ChatBlockSchema({ assistants: undefined, data: {} });
    expect(schema.properties.assistant.choices).toEqual([]);
  });

  it('includes starterPrompts field when enableStarterPrompts is true and enableGeneratedSeedQuestions is false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableStarterPrompts: true, enableGeneratedSeedQuestions: false },
    });
    expect(schema.fieldsets[0].fields).toContain('starterPrompts');
    expect(schema.fieldsets[0].fields).toContain('enableStarterPrompts');
    expect(schema.fieldsets[0].fields).toContain('showAssistantPrompts');
  });

  it('keeps starter prompt fields visible when enableGeneratedSeedQuestions is true and enableStarterPrompts is true', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {
        enableGeneratedSeedQuestions: true,
        enableStarterPrompts: true,
      },
    });
    const fields = schema.fieldsets[0].fields;
    expect(fields).toContain('enableGeneratedSeedQuestions');
    expect(fields).toContain('seedQuestionsTopics');
    expect(fields).toContain('seedQuestionsCount');
    expect(fields).not.toContain('seedQuestionsCacheMinutes');
    expect(fields).toContain('enableStarterPrompts');
    expect(fields).toContain('starterPrompts');
    expect(fields).not.toContain('showAssistantPrompts');
    expect(fields).toContain('starterPromptsHeading');
    expect(fields).toContain('starterPromptsPosition');
  });

  it('explains that starter prompts are shown until generated questions exist when generation is on', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableGeneratedSeedQuestions: true },
    });
    const description = schema.properties.enableStarterPrompts.description;
    expect(typeof description).toBe('string');
    expect(description).toMatch(
      /shown .*until generated questions are available/i,
    );
  });

  it('keeps the enableStarterPrompts description unchanged when generation is off', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableGeneratedSeedQuestions: false },
    });
    expect(schema.properties.enableStarterPrompts.description).toBe(
      'Define custom clickable messages to initiate a chat with the assistant.',
    );
  });

  it('keeps enableStarterPrompts visible and hides starterPrompts when generation is on and starter prompts are off', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {
        enableGeneratedSeedQuestions: true,
        enableStarterPrompts: false,
      },
    });
    const fields = schema.fieldsets[0].fields;
    expect(fields).toContain('seedQuestionsTopics');
    expect(fields).toContain('seedQuestionsCount');
    expect(fields).toContain('enableStarterPrompts');
    expect(fields).not.toContain('starterPrompts');
    expect(fields).not.toContain('showAssistantPrompts');
  });

  it('places seed question fields directly after the generation switch when generation is on', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {
        enableGeneratedSeedQuestions: true,
        enableStarterPrompts: true,
      },
    });
    const fields = schema.fieldsets[0].fields;
    expect(fields.indexOf('seedQuestionsTopics')).toBe(
      fields.indexOf('enableGeneratedSeedQuestions') + 1,
    );
    expect(fields.indexOf('seedQuestionsCount')).toBe(
      fields.indexOf('seedQuestionsTopics') + 1,
    );
    expect(fields.indexOf('enableStarterPrompts')).toBe(
      fields.indexOf('seedQuestionsCount') + 1,
    );
    expect(fields.indexOf('starterPrompts')).toBe(
      fields.indexOf('enableStarterPrompts') + 1,
    );
  });

  it('does not expose the removed browser cache duration field', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {
        enableGeneratedSeedQuestions: true,
        seedQuestionsCacheMinutes: 60,
      },
    });
    expect(schema.fieldsets[0].fields).not.toContain(
      'seedQuestionsCacheMinutes',
    );
    expect(schema.properties.seedQuestionsCacheMinutes).toBeUndefined();
  });

  it('keeps the field order unchanged around starter prompts when generation is off', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {
        enableGeneratedSeedQuestions: false,
        enableStarterPrompts: true,
      },
    });
    const fields = schema.fieldsets[0].fields;
    const start = fields.indexOf('enableGeneratedSeedQuestions');
    expect(fields.slice(start, start + 6)).toEqual([
      'enableGeneratedSeedQuestions',
      'enableStarterPrompts',
      'starterPrompts',
      'showAssistantPrompts',
      'starterPromptsHeading',
      'starterPromptsPosition',
    ]);
  });

  it('keeps enableStarterPrompts and showAssistantPrompts visible with starter prompts off and generation off', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {
        enableGeneratedSeedQuestions: false,
        enableStarterPrompts: false,
      },
    });
    const fields = schema.fieldsets[0].fields;
    expect(fields).toContain('enableStarterPrompts');
    expect(fields).not.toContain('starterPrompts');
    expect(fields).toContain('showAssistantPrompts');
    expect(fields).not.toContain('seedQuestionsTopics');
    expect(fields).not.toContain('seedQuestionsCount');
    expect(fields).not.toContain('seedQuestionsCacheMinutes');
  });

  it('excludes starterPrompts field when enableStarterPrompts is false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableStarterPrompts: false },
    });
    expect(schema.fieldsets[0].fields).not.toContain('starterPrompts');
  });

  it('includes feedbackReasons field when enableFeedback is true', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableFeedback: true },
    });
    expect(schema.fieldsets[0].fields).toContain('feedbackReasons');
  });

  it('excludes feedbackReasons field when enableFeedback is false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableFeedback: false },
    });
    expect(schema.fieldsets[0].fields).not.toContain('feedbackReasons');
  });

  it('includes quality check fields when qualityCheck is enabled', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { qualityCheck: 'enabled' },
    });
    expect(schema.fieldsets[0].fields).toContain('maxContextSegments');
    expect(schema.fieldsets[0].fields).toContain('noSupportDocumentsMessage');
    expect(schema.fieldsets[0].fields).toContain('qualityCheckContext');
    expect(schema.fieldsets[0].fields).toContain('chunkEvidenceWindow');
    expect(schema.fieldsets[0].fields).toContain('qualityCheckStages');
  });

  it('defaults the evidence window to Onyx INCLUDE_ADJACENT_SECTIONS (2)', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { qualityCheck: 'enabled' },
    });
    expect(schema.properties.chunkEvidenceWindow.default).toBe(2);
    expect(schema.properties.chunkEvidenceWindow.type).toBe('number');
  });

  it('excludes quality check fields when qualityCheck is disabled', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { qualityCheck: 'disabled' },
    });
    expect(schema.fieldsets[0].fields).not.toContain('maxContextSegments');
    expect(schema.fieldsets[0].fields).not.toContain('qualityCheckContext');
    expect(schema.fieldsets[0].fields).not.toContain('chunkEvidenceWindow');
  });

  it('includes onDemandInputToggle when qualityCheck is ondemand_toggle', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { qualityCheck: 'ondemand_toggle' },
    });
    expect(schema.fieldsets[0].fields).toContain('onDemandInputToggle');
  });

  it('excludes onDemandInputToggle when qualityCheck is not ondemand_toggle', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { qualityCheck: 'enabled' },
    });
    expect(schema.fieldsets[0].fields).not.toContain('onDemandInputToggle');
  });

  it('includes totalFailMessage when enableShowTotalFailMessage is true', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableShowTotalFailMessage: true },
    });
    expect(schema.fieldsets[0].fields).toContain('totalFailMessage');
  });

  it('excludes totalFailMessage when enableShowTotalFailMessage is false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableShowTotalFailMessage: false },
    });
    expect(schema.fieldsets[0].fields).not.toContain('totalFailMessage');
  });

  it('has required array', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.required).toBeDefined();
    expect(Array.isArray(schema.required)).toBe(true);
  });

  it('has default values for key properties', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.properties.placeholderPrompt.default).toBe('Ask a question');
    expect(schema.properties.chatTitle.default).toBe('Online public chat');
    expect(schema.properties.enableFeedback.default).toBe(true);
    expect(schema.properties.enableMatomoTracking.default).toBe(true);
    expect(schema.properties.enableGeneratedSeedQuestions.default).toBe(false);
    expect(schema.properties.stopButton.default).toBe('floating');
    expect(schema.properties.qualityCheck.default).toBe('disabled');
  });

  it('includes stopButton in default fields and has choices', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.fieldsets[0].fields).toContain('stopButton');
    expect(schema.properties.stopButton.choices).toEqual([
      ['disabled', 'Disabled'],
      ['input', 'Inline text input'],
      ['floating', 'Floating pill'],
      ['message_loader', 'Inline message loader'],
    ]);
  });

  it('has qualityCheckStages with default score ranges', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.properties.qualityCheckStages.default).toBeDefined();
    expect(Array.isArray(schema.properties.qualityCheckStages.default)).toBe(
      true,
    );
    expect(schema.properties.qualityCheckStages.default.length).toBe(5);
  });

  it('has feedbackReasons with default choices', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.properties.feedbackReasons.default).toBeDefined();
    expect(Array.isArray(schema.properties.feedbackReasons.default)).toBe(true);
  });

  it('has deepResearch property with choices', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    expect(schema.properties.deepResearch.choices).toBeDefined();
    expect(schema.properties.deepResearch.choices).toContainEqual([
      'always_on',
      'Always on',
    ]);
  });

  it('includes enableDownload in default fields with default false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {},
    });
    expect(schema.fieldsets[0].fields).toContain('enableDownload');
    expect(schema.properties.enableDownload.default).toBe(false);
    expect(schema.properties.enableDownload.type).toBe('boolean');
  });

  it('includes enableShare in default fields with default false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {},
    });
    expect(schema.fieldsets[0].fields).toContain('enableShare');
    expect(schema.properties.enableShare.default).toBe(false);
    expect(schema.properties.enableShare.type).toBe('boolean');
  });

  it('includes enableSpeechInput in default fields with default false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {},
    });
    expect(schema.fieldsets[0].fields).toContain('enableSpeechInput');
    expect(schema.properties.enableSpeechInput.default).toBe(false);
    expect(schema.properties.enableSpeechInput.type).toBe('boolean');
    expect(schema.properties.enableSpeechInput.title).toBeTruthy();
    expect(schema.properties.enableSpeechInput.description).toBeTruthy();
  });

  it('includes enableReadAloud in default fields with title "Enable read aloud" and default false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {},
    });
    expect(schema.fieldsets[0].fields).toContain('enableReadAloud');
    expect(schema.properties.enableReadAloud.title).toBe('Enable read aloud');
    expect(schema.properties.enableReadAloud.default).toBe(false);
    expect(schema.properties.enableReadAloud.type).toBe('boolean');
    expect(schema.properties.enableReadAloud.description).toBeTruthy();
  });

  it('includes enableToolSelection in default fields with default false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {},
    });
    expect(schema.fieldsets[0].fields).toContain('enableToolSelection');
    expect(schema.properties.enableToolSelection.default).toBe(false);
    expect(schema.properties.enableToolSelection.type).toBe('boolean');
    expect(schema.fieldsets[0].fields).not.toContain('allowedTools');
    expect(schema.fieldsets[0].fields).not.toContain('defaultEnabledTools');
  });

  it('does not include obsolete showTools in schema', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: {},
    });
    expect(schema.fieldsets[0].fields).not.toContain('showTools');
    expect(schema.properties.showTools).toBeUndefined();
  });

  it('includes allowedTools and defaultEnabledTools when enableToolSelection is true', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableToolSelection: true },
    });
    expect(schema.fieldsets[0].fields).toContain('allowedTools');
    expect(schema.fieldsets[0].fields).toContain('defaultEnabledTools');
    expect(schema.properties.allowedTools.isMulti).toBe(true);
    expect(schema.properties.defaultEnabledTools.isMulti).toBe(true);
  });

  it('excludes allowedTools and defaultEnabledTools when enableToolSelection is false', () => {
    const schema = ChatBlockSchema({
      assistants: mockAssistants,
      data: { enableToolSelection: false },
    });
    expect(schema.fieldsets[0].fields).not.toContain('allowedTools');
    expect(schema.fieldsets[0].fields).not.toContain('defaultEnabledTools');
  });

  it('populates tool choices from selected assistant including MCP badge', () => {
    const assistantsWithTools = [
      {
        id: 1,
        name: 'Assistant 1',
        tools: [
          { id: 10, name: 'internal_search', display_name: 'Internal Search' },
          {
            id: 20,
            name: 'eea_mcp',
            display_name: 'EEA Indicators',
            mcp_server_id: 5,
          },
          {
            id: 30,
            name: 'hidden_tool',
            display_name: 'Hidden Tool',
            chat_selectable: false,
          },
        ],
      },
    ];

    const schema = ChatBlockSchema({
      assistants: assistantsWithTools,
      data: { assistant: '1', enableToolSelection: true },
    });

    expect(schema.properties.allowedTools.choices).toEqual([
      ['10', 'Internal Search'],
      ['20', 'EEA Indicators (MCP)'],
    ]);
    expect(schema.properties.defaultEnabledTools.choices).toEqual([
      ['10', 'Internal Search'],
      ['20', 'EEA Indicators (MCP)'],
    ]);
  });

  it('includes contextBudgetChars in default fieldset after deepResearch with type number and no default', () => {
    const schema = ChatBlockSchema({ assistants: mockAssistants, data: {} });
    const defaultFields = schema.fieldsets[0].fields;

    expect(defaultFields).toContain('contextBudgetChars');
    expect(defaultFields.indexOf('contextBudgetChars')).toBe(
      defaultFields.indexOf('deepResearch') + 1,
    );
    expect(schema.properties.contextBudgetChars).toBeDefined();
    expect(schema.properties.contextBudgetChars.type).toBe('number');
    expect(schema.properties.contextBudgetChars.title).toBe(
      'Context carry-over limit',
    );
    expect(schema.properties.contextBudgetChars.description).toMatch(
      /site default/i,
    );
    expect('default' in schema.properties.contextBudgetChars).toBe(false);
  });

  it('includes additionalAssistants after assistant as a string array without default excluding the default assistant', () => {
    const assistants = [
      { id: 1, name: 'Default Assistant' },
      { id: 2, name: 'Climate Assistant' },
      { id: 3, name: 'Water Assistant' },
    ];
    const schema = ChatBlockSchema({
      assistants,
      data: { assistant: '1' },
    });
    const defaultFields = schema.fieldsets[0].fields;

    expect(defaultFields).toContain('additionalAssistants');
    expect(defaultFields.indexOf('additionalAssistants')).toBe(
      defaultFields.indexOf('assistant') + 1,
    );

    const field = schema.properties.additionalAssistants;
    expect(field).toBeDefined();
    expect(field.type).toBe('array');
    expect(field.items.type).toBe('string');
    expect('default' in field).toBe(false);
    expect(field.items.choices).toEqual([
      ['2', 'Climate Assistant'],
      ['3', 'Water Assistant'],
    ]);
    expect(field.description).toMatch(/default assistant/i);
    expect(field.description).toMatch(/first/i);
    expect(field.description).toMatch(/order/i);
  });

  it('computes tool choices from the union of default assistant and additionalAssistants', () => {
    const assistantsWithTools = [
      {
        id: 1,
        name: 'Assistant 1',
        tools: [
          { id: 10, name: 'internal_search', display_name: 'Internal Search' },
          {
            id: 20,
            name: 'shared_mcp',
            display_name: 'Shared MCP',
            mcp_server_id: 5,
          },
        ],
      },
      {
        id: 2,
        name: 'Assistant 2',
        tools: [
          {
            id: 20,
            name: 'shared_mcp',
            display_name: 'Shared MCP',
            mcp_server_id: 5,
          },
          { id: 30, name: 'web_search', display_name: 'Web Search' },
          {
            id: 40,
            name: 'hidden_tool',
            display_name: 'Hidden Tool',
            chat_selectable: false,
          },
        ],
      },
      {
        id: 3,
        name: 'Assistant 3',
        tools: [{ id: 50, name: 'unselected_tool', display_name: 'Unused' }],
      },
    ];

    const schema = ChatBlockSchema({
      assistants: assistantsWithTools,
      data: {
        assistant: '1',
        additionalAssistants: ['2'],
        enableToolSelection: true,
      },
    });

    expect(schema.properties.allowedTools.choices).toEqual([
      ['10', 'Internal Search'],
      ['20', 'Shared MCP (MCP)'],
      ['30', 'Web Search'],
    ]);
    expect(schema.properties.defaultEnabledTools.choices).toEqual([
      ['10', 'Internal Search'],
      ['20', 'Shared MCP (MCP)'],
      ['30', 'Web Search'],
    ]);
  });
});

describe('getAvailableToolsForAssistants', () => {
  const assistants = [
    {
      id: 1,
      name: 'One',
      tools: [
        { id: 10, name: 'search', display_name: 'Search' },
        {
          id: 11,
          name: 'hidden',
          display_name: 'Hidden',
          chat_selectable: false,
        },
      ],
    },
    {
      id: 2,
      name: 'Two',
      tools: [
        { id: 10, name: 'search', display_name: 'Search' },
        { id: 20, name: 'charts', display_name: 'Charts' },
      ],
    },
    {
      id: 3,
      name: 'Three',
      tools: [{ id: 30, name: 'maps', display_name: 'Maps' }],
    },
  ];

  it('returns the deduplicated union of chat-selectable tools for selected assistants', () => {
    const tools = getAvailableToolsForAssistants(assistants, ['1', '2']);
    expect(tools.map((t) => t.id)).toEqual([10, 20]);
  });

  it('tolerates unknown ids and degrades gracefully when no id matches or assistants is missing', () => {
    expect(
      getAvailableToolsForAssistants(assistants, ['1', '999']).map((t) => t.id),
    ).toEqual([10]);

    expect(
      getAvailableToolsForAssistants(assistants, ['999']).map((t) => t.id),
    ).toEqual([10, 20, 30]);

    expect(getAvailableToolsForAssistants(undefined, ['1'])).toEqual([]);
    expect(getAvailableToolsForAssistants(null, ['1', '2'])).toEqual([]);
  });
});

describe('normalizeAdditionalAssistants', () => {
  it('drops default id, deduplicates, preserves order, and ignores invalid entries', () => {
    expect(
      normalizeAdditionalAssistants(
        ['5', 3, '2', '3', ' 4 ', '', '   ', 'abc', -1, null, undefined, '5'],
        5,
      ),
    ).toEqual(['3', '2', '4']);
  });

  it('tolerates null, undefined, strings, numbers, and plain objects', () => {
    expect(normalizeAdditionalAssistants(null, '1')).toEqual([]);
    expect(normalizeAdditionalAssistants(undefined, '1')).toEqual([]);
    expect(normalizeAdditionalAssistants('2', '1')).toEqual([]);
    expect(normalizeAdditionalAssistants(2, '1')).toEqual([]);
    expect(normalizeAdditionalAssistants({ id: '2' }, '1')).toEqual([]);
  });
});
