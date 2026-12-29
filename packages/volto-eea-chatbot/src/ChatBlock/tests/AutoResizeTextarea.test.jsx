import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AutoResizeTextarea from '@eeacms/volto-eea-chatbot/ChatBlock/components/AutoResizeTextarea';
import { trackEvent } from '@eeacms/volto-matomo/utils';

vi.mock('react-intl', () => ({
  useIntl: () => ({ formatMessage: ({ defaultMessage }) => defaultMessage }),
  defineMessages: (msgs) => msgs,
  FormattedMessage: ({ defaultMessage }) => <span>{defaultMessage}</span>,
}));

vi.mock('@eeacms/volto-matomo/utils', () => ({
  trackEvent: vi.fn(),
}));

describe('AutoResizeTextarea', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders textarea and button', () => {
    const { getByRole, getByLabelText } = render(
      <AutoResizeTextarea onSubmit={vi.fn()} />,
    );

    expect(getByRole('textbox')).toBeInTheDocument();
    expect(getByLabelText('Send')).toBeInTheDocument();
  });

  it('calls onSubmit with input text on Enter key press', async () => {
    const mockSubmit = vi.fn();
    const { getByRole } = render(<AutoResizeTextarea onSubmit={mockSubmit} />);
    const textarea = getByRole('textbox');

    fireEvent.change(textarea, { target: { value: 'Hello' } });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

    await waitFor(() => {
      expect(mockSubmit).toHaveBeenCalledWith({ message: 'Hello' });
    });
  });

  it('does not call onSubmit if input is empty', () => {
    const mockSubmit = vi.fn();
    const { getByRole } = render(<AutoResizeTextarea onSubmit={mockSubmit} />);
    const textarea = getByRole('textbox');

    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });

    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('adds newline on Shift+Enter', () => {
    const { getByRole } = render(<AutoResizeTextarea onSubmit={vi.fn()} />);
    const textarea = getByRole('textbox');

    fireEvent.change(textarea, { target: { value: 'Line 1' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });

    expect(textarea.value).toBe('Line 1\n');
  });

  it('renders stop button during streaming when stopButton is input', () => {
    const mockCancel = vi.fn();
    const { getByLabelText, queryByLabelText } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        isStreaming={true}
        stopButton="input"
        enableMatomoTracking={true}
        onCancel={mockCancel}
      />,
    );

    expect(getByLabelText('Stop generating')).toBeInTheDocument();
    expect(queryByLabelText('Send')).not.toBeInTheDocument();

    fireEvent.click(getByLabelText('Stop generating'));
    expect(mockCancel).toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'Chatbot: Stop generating',
      }),
    );
  });

  it('renders disabled send button during streaming when stopButton is disabled or non-input', () => {
    const { getByLabelText, queryByLabelText, rerender } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        isStreaming={true}
        stopButton="disabled"
      />,
    );

    expect(queryByLabelText('Stop generating')).not.toBeInTheDocument();
    expect(getByLabelText('Send')).toBeDisabled();

    rerender(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        isStreaming={true}
        stopButton="floating"
      />,
    );
    expect(queryByLabelText('Stop generating')).not.toBeInTheDocument();
    expect(getByLabelText('Send')).toBeDisabled();
  });

  it('renders no-toolbar class and reclaims toolbar space when toolbarLeft is empty or falsy', () => {
    const { container, rerender } = render(
      <AutoResizeTextarea onSubmit={vi.fn()} />,
    );

    expect(container.querySelector('.chat-composer')).toHaveClass('no-toolbar');
    expect(
      container.querySelector('.chat-composer-toolbar'),
    ).not.toBeInTheDocument();

    rerender(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        toolbarLeft={
          <>
            {false && <div />}
            {null}
          </>
        }
      />,
    );
    expect(container.querySelector('.chat-composer')).toHaveClass('no-toolbar');
    expect(
      container.querySelector('.chat-composer-toolbar'),
    ).not.toBeInTheDocument();
  });

  it('renders has-toolbar class and toolbar row when toolbarLeft contains elements', () => {
    const { container } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        toolbarLeft={
          <>
            <button type="button">Tool</button>
          </>
        }
      />,
    );

    expect(container.querySelector('.chat-composer')).toHaveClass(
      'has-toolbar',
    );
    expect(
      container.querySelector('.chat-composer-toolbar'),
    ).toBeInTheDocument();
    expect(
      container.querySelector('.chat-composer-toolbar-left'),
    ).toHaveTextContent('Tool');
  });

  it('renders the value it is given and reports edits upwards', () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        value="Hello"
        onChange={onChange}
      />,
    );
    const textarea = getByRole('textbox');

    expect(textarea).toHaveValue('Hello');

    fireEvent.change(textarea, { target: { value: 'Hello world' } });

    expect(onChange).toHaveBeenCalledWith('Hello world');
    // The parent owns the value, so it stays as given.
    expect(textarea).toHaveValue('Hello');
  });

  it('clears a controlled draft through onChange after it is submitted', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onChange = vi.fn();
    const { getByRole } = render(
      <AutoResizeTextarea
        onSubmit={onSubmit}
        value="Ask this"
        onChange={onChange}
      />,
    );

    fireEvent.keyDown(getByRole('textbox'), { key: 'Enter', code: 'Enter' });

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ message: 'Ask this' });
    });
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('keeps a controlled draft when the submit is rejected', async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    const onChange = vi.fn();
    const { getByRole } = render(
      <AutoResizeTextarea
        onSubmit={onSubmit}
        value="Ask this"
        onChange={onChange}
      />,
    );

    fireEvent.keyDown(getByRole('textbox'), { key: 'Enter', code: 'Enter' });

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalled();
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('appends a newline through onChange when shift-enter is pressed', () => {
    const onChange = vi.fn();
    const { getByRole } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        value="Line"
        onChange={onChange}
      />,
    );

    fireEvent.keyDown(getByRole('textbox'), { key: 'Enter', shiftKey: true });

    expect(onChange).toHaveBeenCalledWith('Line\n');
  });

  it('marks the composer while a recording is in progress', () => {
    const { container, rerender } = render(
      <AutoResizeTextarea onSubmit={vi.fn()} />,
    );

    expect(container.querySelector('.chat-composer')).not.toHaveClass(
      'is-recording',
    );

    rerender(<AutoResizeTextarea onSubmit={vi.fn()} isRecording />);

    expect(container.querySelector('.chat-composer')).toHaveClass(
      'is-recording',
    );
  });

  it('renders toolbarRight inside actions container alongside submit button', () => {
    const { getByTestId } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        toolbarRight={
          <button data-testid="custom-action" type="button">
            Action
          </button>
        }
      />,
    );
    expect(getByTestId('custom-action')).toBeInTheDocument();
  });

  it('surfaces floating MCP tool proposal on matching keyword and replaces the trigger text on click', () => {
    const mockEnableTool = vi.fn();
    const mockTools = [
      {
        id: 1,
        name: 'internal_search',
        display_name: 'Internal Search',
        in_code_tool_id: 'SearchTool',
      },
      {
        id: 10,
        name: 'data_connector',
        display_name: 'EEA Data Connector',
        description: 'Query EEA datasets',
        mcp_server_id: 1,
      },
    ];

    const { getByRole, getByText } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        availableTools={mockTools}
        selectedToolIds={[1]}
        onEnableTool={mockEnableTool}
        enableMatomoTracking={true}
      />,
    );

    const textarea = getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Show me data on water' } });

    // Proposal should appear floating above the textarea
    expect(getByText('@EEA Data Connector')).toBeInTheDocument();
    expect(getByText('Use')).toBeInTheDocument();

    // Clicking proposal
    fireEvent.click(
      getByRole('button', { name: /Enable @EEA Data Connector/i }),
    );

    expect(mockEnableTool).toHaveBeenCalledWith(10);
    // The input text is preserved without replacement
    expect(textarea.value).toBe('Show me data on water');
    expect(trackEvent).toHaveBeenCalledWith({
      category: 'Chatbot',
      action: 'MCP tool selected',
      name: 'EEA Data Connector',
    });
  });

  it('enables tool on proposal click without modifying input text', () => {
    const mockEnableTool = vi.fn();
    const mockTools = [
      {
        id: 2,
        name: 'image_generation',
        display_name: 'Image Generation',
      },
    ];

    const { getByRole, getByText } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        availableTools={mockTools}
        selectedToolIds={[]}
        onEnableTool={mockEnableTool}
      />,
    );

    const textarea = getByRole('textbox');
    fireEvent.change(textarea, {
      target: {
        value: 'Which species are most at risk in Europe? image',
      },
    });

    expect(getByText('@Image Generation')).toBeInTheDocument();

    fireEvent.click(getByRole('button', { name: /Enable @Image Generation/i }));

    expect(mockEnableTool).toHaveBeenCalledWith(2);
    // Input text remains completely unchanged
    expect(textarea.value).toBe(
      'Which species are most at risk in Europe? image',
    );
  });

  it('allows dismissing the floating tool proposal', () => {
    const mockTools = [
      {
        id: 10,
        name: 'data_connector',
        display_name: 'EEA Data Connector',
        mcp_server_id: 1,
      },
    ];

    const { getByRole, getByText, queryByText } = render(
      <AutoResizeTextarea
        onSubmit={vi.fn()}
        availableTools={mockTools}
        selectedToolIds={[]}
      />,
    );

    const textarea = getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'emissions data' } });

    expect(getByText('@EEA Data Connector')).toBeInTheDocument();

    const dismissBtn = getByRole('button', { name: /Dismiss suggestion/i });
    fireEvent.click(dismissBtn);

    expect(queryByText('@EEA Data Connector')).not.toBeInTheDocument();
  });

  it('seeds the draft from initialValue on mount without becoming controlled', () => {
    const mockSubmit = vi.fn();
    const { getByRole, getByLabelText, rerender } = render(
      <AutoResizeTextarea
        onSubmit={mockSubmit}
        initialValue="Draft from URL"
      />,
    );

    const textarea = getByRole('textbox');
    expect(textarea.value).toBe('Draft from URL');
    expect(getByLabelText('Send')).not.toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'Edited draft' } });
    expect(textarea.value).toBe('Edited draft');

    rerender(
      <AutoResizeTextarea onSubmit={mockSubmit} initialValue="Changed prop" />,
    );
    expect(textarea.value).toBe('Edited draft');
  });

  it('keeps the draft when the submit is rejected', async () => {
    const onSubmit = vi.fn(() => false);
    const { getByRole } = render(<AutoResizeTextarea onSubmit={onSubmit} />);

    const textarea = getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'A question' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ message: 'A question' });
    });
    expect(textarea).toHaveValue('A question');
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('does not submit while the chosen assistant is unresolved', () => {
    const onSubmit = vi.fn();
    const { getByRole } = render(
      <AutoResizeTextarea onSubmit={onSubmit} canSubmit={false} />,
    );

    const textarea = getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'A question' } });
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea).toHaveValue('A question');
    expect(getByRole('button', { name: /Send/ })).toBeDisabled();
  });
});
