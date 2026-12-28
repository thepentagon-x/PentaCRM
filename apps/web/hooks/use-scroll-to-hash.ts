'use client';
import { useEffect } from 'react';

/** The browser looks for the #part of an address before the page has its content. This looks again when it has. */
export function useScrollToHash(ready: boolean) {
  useEffect(() => {
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [ready]);
}
