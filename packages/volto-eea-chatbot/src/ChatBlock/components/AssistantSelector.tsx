import { useEffect, useId, useRef, useState } from 'react';
import { defineMessages, useIntl } from 'react-intl';
import SVGIcon from './Icon';
import ChevronIcon from '@eeacms/volto-eea-chatbot/icons/chevron.svg';
import CheckIcon from '@eeacms/volto-eea-chatbot/icons/check.svg';

const messages = defineMessages({
  changeAssistant: {
    id: 'Change assistant: {name}',
    defaultMessage: 'Change assistant: {name}',
  },
});

export interface AssistantOption {
  id: string;
  name: string;
}

interface AssistantSelectorProps {
  options: AssistantOption[];
  activeId: string | null;
  onSelect: (id: string) => void;
  disabled?: boolean;
}

export default function AssistantSelector({
  options,
  activeId,
  onSelect,
  disabled = false,
}: AssistantSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  // The list is a snapshot: an assistant that arrives while the menu is open
  // must not appear under a pointer that is already moving towards Send.
  const [snapshot, setSnapshot] = useState<AssistantOption[]>(options);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuId = useId();
  const intl = useIntl();

  useEffect(() => {
    if (disabled) {
      setIsOpen(false);
    }
  }, [disabled]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  if (options.length < 2) {
    return null;
  }

  const active = options.find((option) => option.id === activeId) ?? options[0];

  const open = () => {
    if (disabled) {
      return;
    }
    setSnapshot(options);
    setIsOpen((previous) => !previous);
  };

  const choose = (id: string) => {
    setIsOpen(false);
    if (id === activeId) {
      return;
    }
    onSelect(id);
  };

  return (
    <div
      ref={containerRef}
      className={`assistant-selector ${isOpen ? 'open' : ''}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className="assistant-selector-trigger"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={intl.formatMessage(messages.changeAssistant, {
          name: active?.name ?? '',
        })}
        title={active?.name}
        disabled={disabled}
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'Enter') {
            event.preventDefault();
            open();
          }
        }}
        aria-controls={isOpen ? menuId : undefined}
      >
        <span className="assistant-selector-name">{active?.name}</span>
        <SVGIcon name={ChevronIcon} size={12} />
      </button>

      {isOpen && (
        <div
          className="assistant-selector-menu"
          role="menu"
          id={menuId}
        >
          {snapshot.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={option.id === activeId}
              className={`assistant-selector-option ${
                option.id === activeId ? 'active' : ''
              }`}
              onClick={() => choose(option.id)}
            >
              <span className="assistant-selector-option-name">
                {option.name}
              </span>
              {option.id === activeId && (
                <span className="assistant-selector-option-check" aria-hidden>
                  <SVGIcon name={CheckIcon} size={14} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
