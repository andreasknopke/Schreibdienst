'use client';

import type { UnusedLogPosition } from '@/lib/unusedLogLocation';

interface UnusedLogPanelProps {
  /** Die Zeilen des Protokolls, bereits als Text (eine Zeile je Eintrag). */
  text: string;
  /** Wo die Anzeige steht — steuert nur die Umschalt-Richtung. */
  position: UnusedLogPosition;
  /** Wechselt die Position (persistiert der Aufrufer). */
  onToggleLocation: () => void;
  /** Leert das Protokoll. Der **einzige** Weg dazu. */
  onClear: () => void;
}

/**
 * **Die eine** Anzeige für das Protokoll **Nicht eingebaut**.
 *
 * Vorher stand die Anzeige an drei Stellen (zwei in der Seitenkomponente, eine in
 * der Vorschaukarte), eine davon nur im Befund-Modus — und man musste scrollen,
 * um sie zu sehen. Hier ist sie eine Komponente an zwei **Positionen** (zentral
 * unter den Textfeldern oder seitlich in der Werkzeugleiste), aber immer nur
 * einmal eingehängt.
 *
 * Sichtbar, sobald das Protokoll Inhalt hat: unabhängig von Feld, Modus und
 * Vorschaukarte. Geleert wird ausschließlich über ✕.
 */
export default function UnusedLogPanel({
  text,
  position,
  onToggleLocation,
  onClear,
}: UnusedLogPanelProps) {
  if (!text.trim()) return null;

  const inCenter = position === 'center';

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-900/20">
      <div className="mb-1 flex items-center justify-between gap-2">
        <label
          htmlFor="nicht-eingebaut-log"
          className="block text-xs font-medium text-amber-800 dark:text-amber-200"
        >
          Nicht eingebaute Angaben
        </label>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleLocation}
            className="text-xs text-amber-700 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-100"
            title={
              inCenter
                ? 'Seitlich anzeigen (bleibt gespeichert)'
                : 'Unter den Textfeldern anzeigen (bleibt gespeichert)'
            }
            aria-label={inCenter ? 'Seitlich anzeigen' : 'Unter den Textfeldern anzeigen'}
          >
            {/* Der Pfeil zeigt die **Ziel**-Position: von zentral nach seitlich,
                von seitlich zurück nach zentral. */}
            {inCenter ? '➡' : '⬇'}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-amber-700 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-100"
            title="Hinweis schließen"
            aria-label="Hinweis schließen"
          >
            ✕
          </button>
        </div>
      </div>
      {/*
        Höhe über `vh`, nicht über Prozent: Eine Prozent-Höhe gegen eine
        flex-berechnete Elternhöhe löst sich in Chromium nicht auf (bei der
        Bausteine-Auswahl schon einmal passiert).
      */}
      <textarea
        id="nicht-eingebaut-log"
        className="textarea max-h-[30vh] min-h-16 w-full resize-y overflow-auto border-amber-200 bg-white/80 text-sm text-amber-900 dark:border-amber-700 dark:bg-gray-900/60 dark:text-amber-100"
        value={text}
        readOnly
      />
      <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
        Diese Angaben konnten nicht an der richtigen Stelle im Baustein untergebracht werden
        und wurden daher nicht eingefügt.
      </p>
    </div>
  );
}
