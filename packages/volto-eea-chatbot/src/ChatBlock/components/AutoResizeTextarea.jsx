import React from 'react';
import { useIntl, defineMessages } from 'react-intl';
import { Button } from 'semantic-ui-react';
import { trackEvent } from '@eeacms/volto-matomo/utils';
import TextareaAutosize from 'react-textarea-autosize';

import SVGIcon from './Icon';
import ArrowUpIcon from '@eeacms/volto-eea-chatbot/icons/arrow-up.svg';
import StopIcon from '@eeacms/volto-eea-chatbot/icons/stop.svg';
import McpToolProposal from './McpToolProposal';
import { findSuggestedMcpTool } from '@eeacms/volto-eea-chatbot/ChatBlock/utils/mcpToolMatching';

const messages = defineMessages({
  send: {
    id: 'Send',
    defaultMessage: 'Send',
  },
  stopGenerating: {
    id: 'Stop generating',
    defaultMessage: 'Stop generating',
  },
});

function hasValidChildren(children) {
  return React.Children.toArray(children).some((child) => {
    if (!child) return false;
    if (React.isValidElement(child)) {
      if (child.type === React.Fragment) {
        return hasValidChildren(child.props.children);
      }
      return true;
    }
    return true;
  });
}

export default React.forwardRef(function AutoResizeTextarea(props, ref) {
  const {
    onSubmit,
    isStreaming,
    stopButton,
    enableStopButton = true,
    onCancel,
    enableMatomoTracking,
    persona,
    toolbarLeft,
    toolbarRight,
    sendLeading,
    canSubmit = true,
    availableTools = [],
    selectedToolIds = [],
    onEnableTool,
    initialValue = '',
    value: valueProp,
    onChange: onChangeProp,
    isRecording = false,
    ...rest
  } = props;
  const intl = useIntl();
  // Optional controlled seam: when the parent passes a value the composer is a
  // pure render of it, otherwise it keeps owning its draft as before.
  const [internalInput, setInternalInput] = React.useState(
    () => initialValue || '',
  );
  const isControlled = valueProp !== undefined;
  const input = isControlled ? valueProp ?? '' : internalInput;
  const setInput = React.useCallback(
    (next) => {
      if (!isControlled) {
        setInternalInput(next);
      }
      if (onChangeProp) {
        onChangeProp(next);
      }
    },
    [isControlled, onChangeProp],
  );
  // Synchronous lock: React state updates are not visible to a second Enter
  // event fired before the re-render, and each one would create a session.
  const submittingRef = React.useRef(false);
  const [dismissedToolIds, setDismissedToolIds] = React.useState(
    () => new Set(),
  );
  const localTextareaRef = React.useRef(null);

  const setTextareaRef = (element) => {
    localTextareaRef.current = element;
    if (typeof ref === 'function') {
      ref(element);
    } else if (ref) {
      ref.current = element;
    }
  };

  const suggestedTool = React.useMemo(() => {
    return findSuggestedMcpTool(
      input,
      availableTools,
      selectedToolIds,
      dismissedToolIds,
    );
  }, [input, availableTools, selectedToolIds, dismissedToolIds]);

  const handleAcceptProposal = (proposal) => {
    const match = proposal || suggestedTool;
    const tool = match?.tool || match;
    if (!tool) return;
    if (onEnableTool) {
      onEnableTool(tool.id);
    }

    if (enableMatomoTracking) {
      trackEvent({
        category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
        action: 'MCP tool selected',
        name: (tool.display_name || tool.name || '').trim(),
      });
    }

    if (localTextareaRef.current) {
      localTextareaRef.current.focus();
    }
  };

  const handleDismissProposal = (tool) => {
    if (!tool) return;
    setDismissedToolIds((prev) => new Set([...prev, tool.id]));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit || submittingRef.current) {
      return;
    }
    const trimmedInput = input.trim();
    if (!trimmedInput) {
      return;
    }

    submittingRef.current = true;
    try {
      const accepted = await onSubmit({ message: input });

      if (accepted !== false) {
        if (enableMatomoTracking) {
          trackEvent({
            category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
            action: 'Chatbot: Type a question',
            name: 'Message submitted',
          });
        }
        setInput('');
      }
    } finally {
      submittingRef.current = false;
    }
  };

  const handleCancel = (e) => {
    e.preventDefault();
    if (enableMatomoTracking) {
      trackEvent({
        category: persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot',
        action: 'Chatbot: Stop generating',
        name: 'Message generation stopped',
      });
    }
    if (onCancel) {
      onCancel();
    }
  };

  const resolvedStopButton =
    stopButton || (enableStopButton === false ? 'disabled' : 'floating');
  const showStopButton = Boolean(resolvedStopButton === 'input' && isStreaming);
  const hasToolbar = hasValidChildren(toolbarLeft);

  const actions = (
    <div className="chat-composer-toolbar-right chat-right-actions">
      {toolbarRight}
      {sendLeading}
      {showStopButton ? (
        <Button
          className="stop-btn"
          type="button"
          aria-label={intl.formatMessage(messages.stopGenerating)}
          onClick={handleCancel}
        >
          <div className="btn-icon">
            <SVGIcon name={StopIcon} size={14} color="#fff" />
          </div>
        </Button>
      ) : (
        <Button
          className="submit-btn"
          type="submit"
          aria-label={intl.formatMessage(messages.send)}
          onKeyDown={(e) => {
            handleSubmit(e);
          }}
          disabled={isStreaming || !canSubmit || input.trim() === ''}
          onClick={(e) => {
            handleSubmit(e);
          }}
        >
          <div className="btn-icon">
            <SVGIcon name={ArrowUpIcon} size={18} />
          </div>
        </Button>
      )}
    </div>
  );

  return (
    <div
      className={`chat-composer ${hasToolbar ? 'has-toolbar' : 'no-toolbar'}${
        isRecording ? ' is-recording' : ''
      }`}
    >
      {suggestedTool && (
        <McpToolProposal
          tool={suggestedTool}
          onAccept={handleAcceptProposal}
          onDismiss={handleDismissProposal}
        />
      )}

      <div className="chat-composer-input">
        <TextareaAutosize
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              handleSubmit(e);
            } else if (e.key === 'Enter' && e.shiftKey) {
              e.preventDefault();
              setInput(input + '\n');
            }
          }}
          disabled={isStreaming}
          {...rest}
          ref={setTextareaRef}
        />
      </div>

      {hasToolbar ? (
        <div className="chat-composer-toolbar">
          <div className="chat-composer-toolbar-left">{toolbarLeft}</div>
          {actions}
        </div>
      ) : (
        actions
      )}
    </div>
  );
});
