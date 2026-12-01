import React from 'react';
import cx from 'classnames';
import { useIntl, defineMessages } from 'react-intl';
import SVGIcon from './Icon';
import MicIcon from '@eeacms/volto-eea-chatbot/icons/mic.svg';

const messages = defineMessages({
  start: {
    id: 'Start voice input',
    defaultMessage: 'Start voice input',
  },
  preparing: {
    id: 'Preparing voice input',
    defaultMessage: 'Preparing voice input',
  },
  stop: {
    id: 'Stop voice input',
    defaultMessage: 'Stop voice input',
  },
  unavailable: {
    id: "Voice input isn't available for this language on this device.",
    defaultMessage:
      "Voice input isn't available for this language on this device.",
  },
});

export type SpeechInputState =
  | 'idle'
  | 'preparing'
  | 'recording'
  | 'unavailable';

// One label per state, so the control never builds its name from a stack of
// conditionals that has to be read inside out.
const LABEL_BY_STATE = {
  idle: messages.start,
  preparing: messages.preparing,
  recording: messages.stop,
  unavailable: messages.unavailable,
};

interface SpeechInputButtonProps {
  /** `unavailable` renders the control disabled and explains why. */
  state?: SpeechInputState;
  /** Unavailable for a reason other than the language, e.g. a streaming answer. */
  disabled?: boolean;
  onPress?: () => void;
}

/**
 * The dictation control.
 *
 * A plain button on purpose: the pressed state has to reach assistive
 * technology, and a component that drops a raw `aria-pressed` would leave the
 * visitor unable to tell a recording from an idle microphone.
 */
const SpeechInputButton: React.FC<SpeechInputButtonProps> = ({
  state = 'idle',
  disabled = false,
  onPress,
}) => {
  const intl = useIntl();

  const label = intl.formatMessage(LABEL_BY_STATE[state] ?? messages.start);
  const isUnavailable = state === 'unavailable';

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={state === 'recording'}
      aria-busy={state === 'preparing' ? true : undefined}
      disabled={isUnavailable || disabled}
      onClick={onPress}
      data-speech-state={state}
      className={cx('chat-composer-action-btn icon-only speech-input-btn', {
        'is-recording': state === 'recording',
        'is-preparing': state === 'preparing',
      })}
    >
      {state === 'preparing' ? (
        <span className="speech-input-spinner" aria-hidden="true" />
      ) : (
        <SVGIcon name={MicIcon} size={16} />
      )}
    </button>
  );
};

export default SpeechInputButton;
