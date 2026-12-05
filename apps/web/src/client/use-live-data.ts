import { useEffect, useState } from "react";
import { ApiError } from "./api";

/** Keep the last good response visible; never overlap background refreshes. */
export function useLiveData<T>(load: () => Promise<T>, interval: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    async function refresh() {
      try {
        const next = await load();
        if (!cancelled) { setData(next); setError(null); }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof ApiError ? caught.message : "Couldn't refresh. Your last loaded results are still shown.");
      } finally {
        if (!cancelled) timer = window.setTimeout(() => void refresh(), interval);
      }
    }
    void refresh();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [load, interval, attempt]);
  return { data, error, retry: () => setAttempt((value) => value + 1) };
}
