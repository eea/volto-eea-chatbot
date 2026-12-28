import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import AssistantSelector from '@eeacms/volto-eea-chatbot/ChatBlock/components/AssistantSelector';

vi.mock('react-intl', () => ({
  useIntl: () => ({
    formatMessage: ({ defaultMessage }, values) =>
      (defaultMessage || '').replace('{name}', values?.name ?? ''),
  }),
  defineMessages: (messages) => messages,
}));

const options = [
  { id: '42', name: 'Default Assistant' },
  { id: '7', name: 'Green Guru' },
  { id: '9', name: 'Climate Coach' },
];

const renderSelector = (props = {}) =>
  render(
    <AssistantSelector
      options={options}
      activeId="42"
      onSelect={vi.fn()}
      {...props}
    />,
  );

describe('AssistantSelector', () => {
  it('renders nothing when fewer than two assistants are available', () => {
    const { container } = renderSelector({ options: [options[0]] });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the active assistant name in the trigger', () => {
    renderSelector();
    const trigger = screen.getByRole('button', {
      name: 'Change assistant: Default Assistant',
    });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveAttribute('title', 'Default Assistant');
  });

  it('keeps a long assistant name intact in the accessible name, title, and menu', () => {
    const longName =
      'European Environment Agency Biodiversity and Ecosystems Assistant';
    renderSelector({
      options: [
        { id: '1', name: longName },
        { id: '2', name: 'Climate Coach' },
      ],
      activeId: '1',
    });

    const trigger = screen.getByRole('button', {
      name: `Change assistant: ${longName}`,
    });
    expect(trigger).toHaveAttribute('title', longName);
    expect(trigger).toHaveTextContent(longName);

    fireEvent.click(trigger);

    expect(
      screen.getByRole('menuitemradio', { name: longName }),
    ).toBeInTheDocument();
  });

  it('lists every assistant in the configured order and marks the active one', () => {
    renderSelector();

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));

    const items = screen.getAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual([
      'Default Assistant',
      'Green Guru',
      'Climate Coach',
    ]);
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    expect(items[1]).toHaveAttribute('aria-checked', 'false');
  });

  it('selects a different assistant', () => {
    const onSelect = vi.fn();
    renderSelector({ onSelect });

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Green/ }));

    expect(onSelect).toHaveBeenCalledWith('7');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('does nothing when the active assistant is chosen again', () => {
    const onSelect = vi.fn();
    renderSelector({ onSelect });

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    fireEvent.click(
      screen.getByRole('menuitemradio', { name: /Default Assistant/ }),
    );

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('does not open while a response is streaming', () => {
    renderSelector({ disabled: true });

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('keeps the option list fixed while it is open', () => {
    const { rerender } = renderSelector();

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);

    rerender(
      <AssistantSelector
        options={[...options, { id: '11', name: 'Late Assistant' }]}
        activeId="42"
        onSelect={vi.fn()}
      />,
    );

    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3);
  });

  it('does not close an open menu when an arrow key is pressed on the trigger', () => {
    renderSelector();

    const trigger = screen.getByRole('button', { name: /Change assistant/ });
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getAllByRole('menuitemradio')[0]).toHaveFocus();
  });

  it('closes the menu when tabbing out of it', () => {
    renderSelector();

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    const first = screen.getAllByRole('menuitemradio')[0];
    first.focus();

    fireEvent.keyDown(first, { key: 'Tab' });

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('opens into the menu with the arrow keys and moves between options', () => {
    renderSelector();

    const trigger = screen.getByRole('button', { name: /Change assistant/ });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const items = screen.getAllByRole('menuitemradio');
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();

    fireEvent.keyDown(items[1], { key: 'ArrowUp' });
    expect(items[0]).toHaveFocus();

    fireEvent.keyDown(items[0], { key: 'End' });
    expect(items[items.length - 1]).toHaveFocus();

    fireEvent.keyDown(items[items.length - 1], { key: 'Home' });
    expect(items[0]).toHaveFocus();
  });

  it('closes on Escape and on a click outside', () => {
    renderSelector();

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Change assistant/ }));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});
