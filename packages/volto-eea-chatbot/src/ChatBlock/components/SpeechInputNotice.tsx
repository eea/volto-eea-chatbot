import React from 'react';
import { useIntl, defineMessages } from 'react-intl';
import SVGIcon from './Icon';
import ClearIcon from '@eeacms/volto-eea-chatbot/icons/clear.svg';

const messages = defineMessages({
  dismiss: {
    id: 'Dismiss',
    defaultMessage: 'Dismiss',
  },
});

interface SpeechInputNoticeProps {
  /** `alert` for a failure the visitor can act on, `status` for a disclosure. */
  kind?: 'status' | 'alert';
  message: string;
  /** Omit for a notice the visitor cannot dismiss, such as a download in progress. */
  onDismiss?: () => void;
}

/**
 * One inline, dismissible line under the composer.
 *
 * A disclosure is announced politely; a failure is an alert, because the
 * visitor's microphone just stopped working and nothing else says why.
 */
const SpeechInputNotice: React.FC<SpeechInputNoticeProps> = ({
  kind = 'status',
  message,
  onDismiss,
}) => {
  const intl = useIntl();

  return (
    <div
      role={kind}
      className={`speech-input-notice speech-input-notice-${kind}`}
    >
      <span className="speech-input-notice-text">{message}</span>
      {onDismiss && (
        <button
          type="button"
          className="speech-input-notice-dismiss"
          aria-label={intl.formatMessage(messages.dismiss)}
          onClick={onDismiss}
        >
          <SVGIcon name={ClearIcon} size={12} />
        </button>
      )}
    </div>
  );
};

export default SpeechInputNotice;
