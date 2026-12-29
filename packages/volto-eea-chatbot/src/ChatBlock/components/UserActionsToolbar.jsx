import { useRef, useState, useEffect, useMemo } from 'react';
import cx from 'classnames';
import { useIntl, defineMessages, FormattedMessage } from 'react-intl';
import { trackEvent } from '@eeacms/volto-matomo/utils';
import { Button } from 'semantic-ui-react';
import { useCopyToClipboard } from '@eeacms/volto-eea-chatbot/ChatBlock/utils';
import {
  copyShareLink,
  shareChatSession,
} from '@eeacms/volto-eea-chatbot/ChatBlock/services/chatSessionService';
import SVGIcon from './Icon';
import ChatMessageFeedback from './ChatMessageFeedback';
import { ChatExportDropdown } from './ChatExportDropdown';
import ReadAloudControl from './ReadAloudControl';

import CopyIcon from '@eeacms/volto-eea-chatbot/icons/copy.svg';
import CheckIcon from '@eeacms/volto-eea-chatbot/icons/check.svg';
import ShareIcon from '@eeacms/volto-eea-chatbot/icons/share.svg';
import PenIcon from '@eeacms/volto-eea-chatbot/icons/square-pen.svg';

const messagesI18n = defineMessages({
  copy: {
    id: 'Copy',
    defaultMessage: 'Copy',
  },
  copied: {
    id: 'Copied!',
    defaultMessage: 'Copied!',
  },
  shareConversation: {
    id: 'Share conversation',
    defaultMessage: 'Share conversation',
  },
  linkCopied: {
    id: 'Link copied!',
    defaultMessage: 'Link copied!',
  },
  startNewConversation: {
    id: 'Start a new conversation',
    defaultMessage: 'Start a new conversation',
  },
});

const UserActionsToolbar = ({
  className,
  message,
  allMessages,
  chatSessionId,
  onNewChat,
  enableFeedback,
  feedbackReasons,
  enableMatomoTracking,
  matomoCategory,
  persona,
  enableDownload = false,
  enableShare = false,
  enableReadAloud = false,
  isLoading = false,
}) => {
  const [copied, handleCopy] = useCopyToClipboard(message?.message || '');
  const [isCopiedShareLink, setIsCopiedShareLink] = useState(false);
  const [isShared, setIsShared] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [sharePartial, setSharePartial] = useState(false);
  const [shareUnavailable, setShareUnavailable] = useState(false);
  const shareTimeoutRef = useRef(null);
  const chatSessionIdRef = useRef(chatSessionId);
  chatSessionIdRef.current = chatSessionId;
  const trackingEnabled = useRef(enableMatomoTracking);
  trackingEnabled.current = enableMatomoTracking;
  const intl = useIntl();

  useEffect(() => {
    // This toolbar is reused as messages arrive and sessions change; a share
    // performed for one conversation must not describe another.
    setSharePartial(false);
    setShareUnavailable(false);
    setIsShared(false);
  }, [chatSessionId]);

  useEffect(() => {
    return () => {
      if (shareTimeoutRef.current) {
        clearTimeout(shareTimeoutRef.current);
      }
    };
  }, []);

  const handleShare = async () => {
    if (!chatSessionId || isSharing) return;

    if (!isShared) {
      const shareSessionId = chatSessionId;
      setIsSharing(true);
      try {
        const result = await shareChatSession(shareSessionId);
        if (chatSessionIdRef.current !== shareSessionId) {
          setIsSharing(false);
          return;
        }
        if (!result.ok) {
          setIsSharing(false);
          setShareUnavailable(Boolean(result.unavailable));
          return;
        }
        setIsShared(true);
        setSharePartial(result.partial);
        setShareUnavailable(false);
      } catch {
        setIsSharing(false);
        return;
      } finally {
        setIsSharing(false);
      }
    }

    const ok = await copyShareLink(chatSessionId);
    if (ok) {
      setIsCopiedShareLink(true);
      if (trackingEnabled.current) {
        trackEvent({
          category:
            matomoCategory ||
            (persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot'),
          action: 'Conversation shared',
        });
      }
      if (shareTimeoutRef.current) {
        clearTimeout(shareTimeoutRef.current);
      }
      shareTimeoutRef.current = setTimeout(() => {
        setIsCopiedShareLink(false);
      }, 2000);
    }
  };

  const exportMessages = useMemo(
    () =>
      Array.isArray(allMessages) && allMessages.length > 0
        ? allMessages
        : message
          ? [message]
          : [],
    [allMessages, message],
  );

  const lastAnswer = useMemo(
    () => exportMessages.filter((item) => item?.type === 'assistant').pop(),
    [exportMessages],
  );

  const isSameMessage = (a, b) =>
    a === b ||
    (a?.nodeId != null && a.nodeId === b?.nodeId) ||
    (a?.messageId != null && a.messageId === b?.messageId);

  const isLastAnswer = !lastAnswer || isSameMessage(lastAnswer, message);

  return (
    <div className={cx('message-actions', className)}>
      <div className="message-actions-left">
        <Button
          basic
          className="chat-action-btn chat-copy-btn"
          onClick={async () => {
            const success = await handleCopy();
            if (success && trackingEnabled.current) {
              trackEvent({
                category:
                  matomoCategory ||
                  (persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot'),
                action: 'Response copied',
              });
            }
          }}
          title={intl.formatMessage(messagesI18n.copy)}
          aria-label={intl.formatMessage(messagesI18n.copy)}
          disabled={copied}
        >
          {copied ? <SVGIcon name={CheckIcon} /> : <SVGIcon name={CopyIcon} />}
        </Button>

        {enableReadAloud && (
          <ReadAloudControl
            text={message?.message || ''}
            enableMatomoTracking={enableMatomoTracking}
            matomoCategory={matomoCategory}
            persona={persona}
          />
        )}

        {enableShare && chatSessionId && isLastAnswer && (
          <Button
            basic
            className="chat-action-btn chat-share-btn"
            onClick={handleShare}
            loading={isSharing}
            disabled={isCopiedShareLink || isSharing}
            title={
              isCopiedShareLink
                ? intl.formatMessage(messagesI18n.linkCopied)
                : intl.formatMessage(messagesI18n.shareConversation)
            }
            aria-label={
              isCopiedShareLink
                ? intl.formatMessage(messagesI18n.linkCopied)
                : intl.formatMessage(messagesI18n.shareConversation)
            }
          >
            {isCopiedShareLink ? (
              <SVGIcon name={CheckIcon} />
            ) : (
              <SVGIcon name={ShareIcon} />
            )}
          </Button>
        )}

        {enableDownload && isLastAnswer && exportMessages.length > 0 && (
          <ChatExportDropdown
            messages={exportMessages}
            persona={persona}
            disabled={isLoading}
            hideWhenEmpty={false}
            enableMatomoTracking={enableMatomoTracking}
          />
        )}

        {isLastAnswer && sharePartial && (
          <span className="share-partial-notice" role="status">
            <FormattedMessage
              id="Some earlier messages could not be included in the shared link"
              defaultMessage="Some earlier messages could not be included in the shared link"
            />
          </span>
        )}

        {isLastAnswer && shareUnavailable && (
          <span className="share-partial-notice" role="status">
            <FormattedMessage
              id="Sharing is not available on this site."
              defaultMessage="Sharing is not available on this site."
            />
          </span>
        )}

        {enableFeedback && (
          <ChatMessageFeedback
            message={message}
            feedbackReasons={feedbackReasons}
            enableMatomoTracking={enableMatomoTracking}
            matomoCategory={matomoCategory}
            persona={persona}
          />
        )}
      </div>

      {onNewChat && isLastAnswer && (
        <div className="message-actions-right">
          <Button
            onClick={() => {
              if (trackingEnabled.current) {
                trackEvent({
                  category:
                    matomoCategory ||
                    (persona?.name ? `Chatbot - ${persona.name}` : 'Chatbot'),
                  action: 'Start new conversation',
                  name: 'Message actions',
                });
              }
              onNewChat();
            }}
            disabled={isLoading}
            className="start-new-chat-btn"
            aria-label={intl.formatMessage(messagesI18n.startNewConversation)}
            title={intl.formatMessage(messagesI18n.startNewConversation)}
          >
            <SVGIcon name={PenIcon} size={14} />{' '}
            <FormattedMessage
              id="Start a new conversation"
              defaultMessage="Start a new conversation"
            />
          </Button>
        </div>
      )}
    </div>
  );
};

export default UserActionsToolbar;
