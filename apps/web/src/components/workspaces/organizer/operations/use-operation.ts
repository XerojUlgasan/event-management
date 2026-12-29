import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../../../lib/http/request";

export function errorMessage(cause: unknown) {
  return cause instanceof Error
    ? cause.message
    : "Unable to complete the request.";
}

export function useOperation<T>(
  load: () => Promise<T>,
  identity: string,
  retain = false,
  refresh = 0,
) {
  const [state, setState] = useState<{
    key: string;
    identity: string;
    data?: T;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([identity, attempt, refresh]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let current = true;
    loadRef.current().then(
      (data) => {
        if (current) setState({ key, identity, data });
      },
      (cause: unknown) => {
        if (current)
          setState((previous) => ({
            key,
            identity,
            data:
              retain &&
              previous?.identity === identity &&
              !(
                cause instanceof ApiError &&
                [401, 403, 404].includes(cause.status)
              )
                ? previous.data
                : undefined,
            error: errorMessage(cause),
          }));
      },
    );

    return () => {
      current = false;
    };
  }, [key, identity, retain]);

  return {
    data:
      state?.key === key || (retain && state?.identity === identity)
        ? state?.data
        : undefined,
    error: state?.key === key ? state?.error : undefined,
    reload,
  };
}
