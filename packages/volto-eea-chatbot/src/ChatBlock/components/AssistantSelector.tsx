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
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusOnOpenRef = useRef<number | null>(null);
  const menuId = useId();
  const intl = useIntl();

  useEffect(() => {
    if (disabled) {
      setIsOpen(false);
    }
  }, [disabled]);

  // Opening with the keyboard moves focus into the menu; opening with a click
  // leaves it on the trigger so the pointer remains the interaction model.
  useEffect(() => {
    if (!isOpen) {
      // Every close path goes through here, so the pending intent cannot
      // survive into the next opening.
      focusOnOpenRef.current = null;
      return;
    }
    if (focusOnOpenRef.current === null) {
      return;
    }
    const target = focusOnOpenRef.current;
    focusOnOpenRef.current = null;
    focusOption(target);
  }, [isOpen]);

  function focusOption(index: number) {
    const items = optionRefs.current.filter(Boolean) as HTMLButtonElement[];
    if (items.length === 0) {
      return;
    }
    const next = ((index % items.length) + items.length) % items.length;
    items[next]?.focus();
  }

  function moveFocus(step: number) {
    const items = optionRefs.current.filter(Boolean) as HTMLButtonElement[];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const from = current === -1 ? 0 : current;
    focusOption(from + step);
  }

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
            if (isOpen) {
              focusOption(0);
              return;
            }
            focusOnOpenRef.current = 0;
            open();
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (isOpen) {
              focusOption(-1);
              return;
            }
            focusOnOpenRef.current = -1;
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
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              moveFocus(1);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              moveFocus(-1);
            } else if (event.key === 'Home') {
              event.preventDefault();
              focusOption(0);
            } else if (event.key === 'End') {
              event.preventDefault();
              focusOption(-1);
            } else if (event.key === 'Tab') {
              // Do not leave an orphaned popup behind a tabbing visitor.
              setIsOpen(false);
            }
          }}
        >
          {snapshot.map((option, index) => (
            <button
              key={option.id}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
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
