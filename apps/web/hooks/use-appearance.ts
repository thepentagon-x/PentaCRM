'use client';
import { DEFAULT_APPEARANCE, type Appearance, type Me } from '@pentacrm/contracts';
import { toast } from '@pentacrm/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '@/lib/api';
import { LOOK_COOKIE, appearanceStyle } from '@/lib/theme';
import { useMe } from './use-api';

/** Puts the colors on the page and remembers them for the next first paint. */
export function showAppearance(look: Appearance) {
  const { colorScheme, ...colors } = appearanceStyle(look);
  const { style } = document.documentElement;
  style.colorScheme = colorScheme;
  for (const [name, value] of Object.entries(colors)) style.setProperty(name, value);
  document.cookie = `${LOOK_COOKIE}=${encodeURIComponent(JSON.stringify(look))};path=/;max-age=31536000;samesite=lax`;
}

let saving: ReturnType<typeof setTimeout> | undefined;

/** The person's look. Changes show at once and are saved to their account, so other devices follow. */
export function useAppearance() {
  const client = useQueryClient();
  const look = useMe().data?.appearance ?? DEFAULT_APPEARANCE;
  const change = useCallback(
    (changes: Partial<Appearance>) => {
      const key = ['/auth/me', undefined];
      const me = client.getQueryData<Me>(key);
      if (!me) return;
      const next = { ...me.appearance, ...changes };
      showAppearance(next);
      client.setQueryData<Me>(key, { ...me, appearance: next });
      // Dragging in the color picker makes many changes. Only the last is worth saving.
      clearTimeout(saving);
      saving = setTimeout(() => {
        api('/auth/me', { method: 'PATCH', body: { appearance: next } }).catch(() => {
          toast.error('Your colors could not be saved. They are kept in this browser until the page reloads.');
        });
      }, 300);
    },
    [client],
  );
  return { look, change };
}
