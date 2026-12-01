import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import SpeechInputButton from '@eeacms/volto-eea-chatbot/ChatBlock/components/SpeechInputButton';

vi.mock('react-intl', () => ({
  useIntl: () => ({ formatMessage: ({ defaultMessage }) => defaultMessage }),
  defineMessages: (msgs) => msgs,
  FormattedMessage: ({ defaultMessage }) => <span>{defaultMessage}</span>,
}));

const UNAVAILABLE_COPY =
  "Voice input isn't available for this language on this device.";

describe('SpeechInputButton', () => {
  it('offers a start control while idle', () => {
    const { getByRole } = render(<SpeechInputButton onPress={vi.fn()} />);

    const button = getByRole('button', { name: 'Start voice input' });

    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).not.toHaveAttribute('aria-busy');
    expect(button).toBeEnabled();
    expect(button).not.toHaveClass('is-recording');
  });

  it('announces that pressing it stops the recording', () => {
    const { getByRole } = render(
      <SpeechInputButton state="recording" onPress={vi.fn()} />,
    );

    const button = getByRole('button', { name: 'Stop voice input' });

    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button).toHaveClass('is-recording');
  });

  it('shows a busy, non-recording control while the model is being prepared', () => {
    const { getByRole, container } = render(
      <SpeechInputButton state="preparing" onPress={vi.fn()} />,
    );

    const button = getByRole('button', { name: 'Preparing voice input' });

    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).not.toHaveClass('is-recording');
    expect(container.querySelector('.speech-input-spinner')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
  });

  it('explains itself when the language has no on-device model', () => {
    const { getByRole } = render(
      <SpeechInputButton state="unavailable" onPress={vi.fn()} />,
    );

    const button = getByRole('button', { name: UNAVAILABLE_COPY });

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', UNAVAILABLE_COPY);
  });

  it('is disabled without changing its name while an answer streams', () => {
    const { getByRole } = render(
      <SpeechInputButton disabled onPress={vi.fn()} />,
    );

    const button = getByRole('button', { name: 'Start voice input' });

    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute('title', UNAVAILABLE_COPY);
  });

  it('reports a press and ignores presses while disabled', () => {
    const onPress = vi.fn();
    const { getByRole, rerender } = render(
      <SpeechInputButton onPress={onPress} />,
    );

    fireEvent.click(getByRole('button', { name: 'Start voice input' }));
    expect(onPress).toHaveBeenCalledTimes(1);

    rerender(<SpeechInputButton disabled onPress={onPress} />);
    fireEvent.click(getByRole('button', { name: 'Start voice input' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not submit a surrounding form when pressed', () => {
    const onSubmit = vi.fn((event) => event.preventDefault());
    const onPress = vi.fn();
    const { getByRole } = render(
      <form onSubmit={onSubmit}>
        <SpeechInputButton onPress={onPress} />
      </form>,
    );

    fireEvent.click(getByRole('button', { name: 'Start voice input' }));

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
