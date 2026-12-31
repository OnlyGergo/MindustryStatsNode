import { useEffect, useRef, useState } from "react";

const WRITE_DELAY_MS = 300;
const MAX_LENGTH = 200;

/**
 * A search box whose value lives in the URL. Local state keeps typing instant;
 * `write` gets the trimmed term debounced. `urlTerm` is the current URL value.
 */
export function useUrlSearchTerm(urlTerm: string, write: (term: string) => void): [string, (value: string) => void] {
  const [term, setTerm] = useState<string>(urlTerm);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWritten = useRef<string>(urlTerm);

  useEffect(() => {
    // Changed from outside (Back/Forward, a link): resync, unless it's our own write
    // or the user is mid-debounce.
    if (urlTerm === lastWritten.current || timer.current !== null) return;
    lastWritten.current = urlTerm;
    setTerm(urlTerm);
  }, [urlTerm]);

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  const change = (value: string) => {
    setTerm(value);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const next = value.trim().slice(0, MAX_LENGTH);
      lastWritten.current = next;
      write(next);
    }, WRITE_DELAY_MS);
  };

  return [term, change];
}
