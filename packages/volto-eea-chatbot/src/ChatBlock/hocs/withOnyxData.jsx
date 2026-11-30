import React from 'react';
import {
  PlaceholderParagraph,
  PlaceholderLine,
  Placeholder,
} from 'semantic-ui-react';

const Loader = () => (
  <Placeholder>
    <PlaceholderParagraph>
      <PlaceholderLine />
      <PlaceholderLine />
      <PlaceholderLine />
      <PlaceholderLine />
    </PlaceholderParagraph>
  </Placeholder>
);

/**
 * Fetches one record and renders the wrapped component with it, or a loader
 * while unresolved.
 *
 * Contract: the fetcher is keyed on `depKey`, and a result belongs to the
 * dependency that produced it. A dependency change resets to the loader, a
 * response whose run has been superseded is dropped, and the value is stamped
 * with its dependency so data from another key can never be rendered as
 * current. Callers that need the previous value on screen during a refetch
 * should not use this wrapper.
 */
export default function withOnyxData(callback) {
  function wrapper(Component) {
    function WrappedComponent(props) {
      const [state, setState] = React.useState(null);
      const runIdRef = React.useRef(0);
      const [name, fetcher, depKey] = callback(props);

      React.useEffect(() => {
        const runId = ++runIdRef.current;
        setState((prev) => (prev === null ? prev : null));

        async function handler() {
          if (fetcher) {
            try {
              const response = await fetcher;
              if (runId !== runIdRef.current) {
                return;
              }
              setState({ depKey, name, data: { [name]: response.body } });
            } catch (error) {
              if (runId !== runIdRef.current) {
                return;
              }
              setState({
                depKey,
                name,
                data: { [`${name}-error`]: error.message, [name]: null },
              });
            }
          }
        }
        handler();

        return () => {
          runIdRef.current += 1;
        };
        // the fetcher is not a stable function, but we depend on the relevant depKey
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [depKey, name]);

      const resolvedData =
        state && state.depKey === depKey && state.name === name
          ? state.data
          : null;

      return resolvedData ? (
        <Component {...props} {...resolvedData} />
      ) : (
        <Loader active={true} />
      );
    }
    return WrappedComponent;
  }
  return wrapper;
}
