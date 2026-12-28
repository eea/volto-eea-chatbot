import { act, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import withOnyxData from '@eeacms/volto-eea-chatbot/ChatBlock/hocs/withOnyxData';

describe('withOnyxData', () => {
  it('shows loader initially', () => {
    const TestComponent = ({ data }) => <div>Data: {data}</div>;
    const callback = () => ['data', null, 'test'];
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    render(<WrappedComponent />);

    // The Placeholder component should be rendered
    expect(screen.queryByText('Data:')).not.toBeInTheDocument();
  });

  it('renders component with fetched data', async () => {
    const TestComponent = ({ testData }) => <div>Data: {testData}</div>;
    const mockFetcher = Promise.resolve({ body: 'fetched value' });
    const callback = () => ['testData', mockFetcher, 'test-key'];
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    render(<WrappedComponent />);

    await waitFor(() => {
      expect(screen.getByText('Data: fetched value')).toBeInTheDocument();
    });
  });

  it('passes original props to wrapped component', async () => {
    const TestComponent = ({ testData, originalProp }) => (
      <div>
        Data: {testData}, Original: {originalProp}
      </div>
    );
    const mockFetcher = Promise.resolve({ body: 'fetched value' });
    const callback = () => ['testData', mockFetcher, 'test-key'];
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    render(<WrappedComponent originalProp="original value" />);

    await waitFor(() => {
      expect(
        screen.getByText('Data: fetched value, Original: original value'),
      ).toBeInTheDocument();
    });
  });

  it('handles null fetcher', async () => {
    const TestComponent = ({ data }) => <div>Data: {data || 'none'}</div>;
    const callback = () => ['data', null, 'test'];
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    render(<WrappedComponent />);

    // Should stay in loading state
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText('Data: none')).not.toBeInTheDocument();
  });

  it('refetches when depKey changes', async () => {
    const TestComponent = ({ testData }) => <div>Data: {testData}</div>;
    const callback = (props) => {
      const mockFetcher = Promise.resolve({ body: `value-${props.depKey}` });
      return ['testData', mockFetcher, props.depKey];
    };
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    const { rerender } = render(<WrappedComponent depKey="key1" />);

    await waitFor(() => {
      expect(screen.getByText('Data: value-key1')).toBeInTheDocument();
    });

    rerender(<WrappedComponent depKey="key2" />);

    await waitFor(() => {
      expect(screen.getByText('Data: value-key2')).toBeInTheDocument();
    });
  });

  it('never renders the previous dependency value under the new key', async () => {
    let resolveSecond;
    const secondPromise = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    const renders = [];
    const TestComponent = ({ testData, depKey }) => {
      renders.push([depKey, testData]);
      return <div>Data: {testData}</div>;
    };
    const callback = (props) => {
      if (props.depKey === 'key1') {
        return ['testData', Promise.resolve({ body: 'first' }), 'key1'];
      }
      return ['testData', secondPromise, 'key2'];
    };
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    const { rerender } = render(<WrappedComponent depKey="key1" />);

    await waitFor(() => {
      expect(screen.getByText('Data: first')).toBeInTheDocument();
    });

    rerender(<WrappedComponent depKey="key2" />);

    expect(screen.queryByText('Data: first')).not.toBeInTheDocument();
    expect(renders).not.toContainEqual(['key2', 'first']);

    await act(async () => {
      resolveSecond({ body: 'second' });
    });

    expect(renders).toContainEqual(['key2', 'second']);

    await waitFor(() => {
      expect(screen.getByText('Data: second')).toBeInTheDocument();
    });
  });

  it('ignores a superseded rejection instead of showing its error', async () => {
    let rejectFirst;
    const firstPromise = new Promise((_resolve, reject) => {
      rejectFirst = reject;
    });
    const TestComponent = ({ testData, 'testData-error': testDataError }) => (
      <div>
        Data: {testData ?? 'none'}, Error: {testDataError ?? 'none'}
      </div>
    );
    const callback = (props) => {
      if (props.depKey === 'key1') {
        return ['testData', firstPromise, 'key1'];
      }
      return ['testData', Promise.resolve({ body: 'second' }), 'key2'];
    };
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    const { rerender } = render(<WrappedComponent depKey="key1" />);
    rerender(<WrappedComponent depKey="key2" />);

    await waitFor(() => {
      expect(screen.getByText('Data: second, Error: none')).toBeInTheDocument();
    });

    await act(async () => {
      rejectFirst(new Error('superseded failure'));
    });

    expect(screen.getByText('Data: second, Error: none')).toBeInTheDocument();
  });

  it('ignores a slow superseded response so it does not overwrite a newer result', async () => {
    let resolveFirst;
    let resolveSecond;
    const firstPromise = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const secondPromise = new Promise((resolve) => {
      resolveSecond = resolve;
    });
    const TestComponent = ({ testData }) => <div>Data: {testData}</div>;
    const callback = (props) => {
      if (props.depKey === 'key1') {
        return ['testData', firstPromise, 'key1'];
      }
      return ['testData', secondPromise, 'key2'];
    };
    const WrappedComponent = withOnyxData(callback)(TestComponent);

    const { rerender } = render(<WrappedComponent depKey="key1" />);
    rerender(<WrappedComponent depKey="key2" />);

    await act(async () => {
      resolveSecond({ body: 'newer-value' });
    });

    await waitFor(() => {
      expect(screen.getByText('Data: newer-value')).toBeInTheDocument();
    });

    await act(async () => {
      resolveFirst({ body: 'stale-value' });
      await Promise.resolve();
    });

    expect(screen.getByText('Data: newer-value')).toBeInTheDocument();
    expect(screen.queryByText('Data: stale-value')).not.toBeInTheDocument();
  });
});
