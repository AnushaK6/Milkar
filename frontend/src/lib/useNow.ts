import { useEffect, useState } from 'react';

/** Current time that re-renders every `ms` (default 1 min) — keeps "late" / "due soon" honest. */
export function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
