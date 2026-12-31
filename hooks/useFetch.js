'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// Small data-fetching hook with loading, error and manual reload.
export function useFetch(url) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(url));
  const [error, setError] = useState('');
  const requestId = useRef(0);

  const load = useCallback(
    async (options = {}) => {
      if (!url) return;
      const id = ++requestId.current;
      if (!options.silent) setLoading(true);
      setError('');
      try {
        // 30s timeout: a hung request must surface an error + retry,
        // never an endless skeleton.
        const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
        const json = await res.json().catch(() => ({}));
        if (id !== requestId.current) return;
        if (!res.ok) throw new Error(json.error || 'Something went wrong. Please try again.');
        setData(json);
      } catch (err) {
        if (id !== requestId.current) return;
        setError(
          err?.name === 'TimeoutError' || err?.name === 'AbortError'
            ? 'This is taking too long. Check your connection and try again.'
            : err.message || 'Something went wrong. Please try again.'
        );
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [url]
  );

  useEffect(() => {
    load();
  }, [load]);

  return { data, loading, error, reload: load, setData };
}

export function useDebouncedValue(value, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
