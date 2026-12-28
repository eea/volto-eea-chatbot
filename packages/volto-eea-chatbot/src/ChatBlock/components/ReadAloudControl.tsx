import React, { useCallback, useId, useRef } from 'react';
import { defineMessages, useIntl } from 'react-intl';
import { trackEvent } from '@eeacms/volto-matomo/utils';
import type { Persona } from '@eeacms/volto-eea-chatbot/ChatBlock/types/interfaces';
import { useReadAloud } from '@eeacms/volto-eea-chatbot/ChatBlock/hooks/useReadAloud';
import SVGIcon from './Icon';
import VolumeIcon from '@eeacms/volto-eea-chatbot/icons/volume.svg';
import StopPlaybackIcon from '@eeacms/volto-eea-chatbot/icons/stop-playback.svg';

const messages = defineMessages({
  readAloud: {
    id: 'Read aloud',
    defaultMessage: 'Read aloud',
  },
  stopReading: {
    id: 'Stop reading',
    defaultMessage: 'Stop reading',
  },
  noVoice: {
    id: 'No voice available for this language',
    defaultMessage: 'No voice available for this language',
  },
});

export interface ReadAloudControlProps {
  text: string;
  enableMatomoTracking?: boolean;
  matomoCategory?: string;
  persona?: Persona;
}

const ReadAloudControl: React.FC<ReadAloudControlProps> = ({
  text,
  enableMatomoTracking = false,
  matomoCategory,
  persona,
}) => {
  const intl = useIntl();
  const controlId = useId();

  const trackingEnabledRef = useRef(enableMatomoTracking);
  trackingEnabledRef.current = enableMatomoTracking;

  const handleTrackStart = useCallback(
    (lang: string) => {
      if (!trackingEnabledRef.current) return;
      trackEvent({
        category:
          matomoCategory ||
          (persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot'),
        action: 'Chatbot: Read aloud started',
        name: lang,
      });
    },
    [matomoCategory, persona?.name],
  );

  const { isAvailable, isPlaying, noVoiceForLanguage, start, stop } =
    useReadAloud({
      id: controlId,
      text,
      pageLocale: intl.locale,
      onStart: handleTrackStart,
    });

  if (!isPlaying && !isAvailable) {
    return null;
  }

  const label = intl.formatMessage(
    isPlaying ? messages.stopReading : messages.readAloud,
  );

  return (
    <>
      <button
        type="button"
        className="ui basic button chat-action-btn chat-read-aloud-btn"
        onClick={isPlaying ? stop : start}
        title={label}
        aria-label={label}
      >
        <SVGIcon name={isPlaying ? StopPlaybackIcon : VolumeIcon} />
      </button>

      <span className="read-aloud-status" role="status" aria-live="polite">
        {noVoiceForLanguage ? intl.formatMessage(messages.noVoice) : ''}
      </span>
    </>
  );
};

export default ReadAloudControl;
