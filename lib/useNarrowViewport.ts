"use client";
import { useEffect, useState } from 'react';

/**
 * Breite, unterhalb derer die Seitenleisten automatisch einklappen.
 *
 * Entspricht Tailwinds `xl` (1280 px): Bisher war die rechte Werkzeugleiste
 * unterhalb dieser Breite komplett ausgeblendet (`hidden xl:block`) und der
 * Nutzer verlor sie mitsamt Inhalt. Jetzt klappen stattdessen die
 * Seitenleisten auf ihre Icon-Leiste ein, sodass beide bedienbar bleiben.
 */
export const NARROW_VIEWPORT_MAX_WIDTH = 1280;

/**
 * `true`, wenn das Sichtfeld schmaler ist als `NARROW_VIEWPORT_MAX_WIDTH`.
 *
 * Startet immer mit `false`, damit Server- und Client-Markup identisch sind
 * (kein Hydration-Fehler). Der echte Wert wird erst nach dem Mount gesetzt.
 */
export function useIsNarrowViewport(): boolean {
  const [isNarrow, setIsNarrow] = useState(false);

  useEffect(() => {
    const query = `(max-width: ${NARROW_VIEWPORT_MAX_WIDTH - 1}px)`;
    const mediaQuery = window.matchMedia(query);
    const apply = () => setIsNarrow(mediaQuery.matches);
    apply();
    mediaQuery.addEventListener('change', apply);
    return () => mediaQuery.removeEventListener('change', apply);
  }, []);

  return isNarrow;
}
