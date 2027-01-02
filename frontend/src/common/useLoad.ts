import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from './api.ts';

/** Load data when the component appears and whenever the key changes */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      data => { if (current) setState({ data }); },
      error => { if (current) setState(previous => ({ data: previous.data, error: errorMessage(error) })); }
    );
    return () => { current = false; };
  }, [key, attempt]);
  const reload = useCallback(() => setAttempt(value => value + 1), []);
  return { ...state, reload };
}
