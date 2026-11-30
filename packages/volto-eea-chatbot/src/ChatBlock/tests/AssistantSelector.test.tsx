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
    expect(
      screen.getByRole('button', { name: /Change assistant/ }),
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
