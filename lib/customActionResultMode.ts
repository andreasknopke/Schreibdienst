/**
 * Was passiert mit dem Ergebnis eines Aktions-Buttons?
 *
 * Der Arzt legt das **je Knopf** fest (Einstellungen → Aktions-Buttons). Drei
 * Möglichkeiten:
 *
 * - `ask` – Ergebnis-Dialog zeigen („Kopieren / Schließen / Übernehmen“).
 *   Sinnvoll für Auswertungen und Vorschläge, die man erst lesen will.
 * - `apply` – Ergebnis sofort in den Text schreiben. Der übliche Fall für
 *   Umformulierungen: Die Anweisung sagt schon, was passieren soll.
 * - `copy` – Ergebnis in die Zwischenablage legen und den Text unberührt
 *   lassen. Für Ergebnisse, die woanders gebraucht werden.
 *
 * Der freie KI-Chat („Abschnitt/Brief bearbeiten…“) fragt nie: Dort ist der
 * Ablauf eindeutig, die Anweisung soll den gewählten Text ersetzen.
 */
export type CustomActionResultMode = 'ask' | 'apply' | 'copy';

export const CUSTOM_ACTION_RESULT_MODES: {
  value: CustomActionResultMode;
  label: string;
  hint: string;
}[] = [
  {
    value: 'ask',
    label: 'Immer fragen',
    hint: 'Ergebnis im Dialog zeigen – Kopieren, Schließen oder Übernehmen.',
  },
  {
    value: 'apply',
    label: 'Immer übernehmen',
    hint: 'Ergebnis ohne Rückfrage direkt in den Text schreiben.',
  },
  {
    value: 'copy',
    label: 'In Zwischenablage kopieren',
    hint: 'Ergebnis nur kopieren, den Text unverändert lassen.',
  },
];

/**
 * Macht aus einem beliebigen Wert einen gültigen Modus.
 *
 * Ältere Einträge haben die Spalte nicht — die landen bei `ask`, also beim
 * bisherigen Verhalten. Auch ein unbekannter Wert (z. B. nach einem
 * Datenbank-Import) wird nicht durchgereicht, sondern auf `ask` gezogen.
 */
export function normalizeCustomActionResultMode(value: unknown): CustomActionResultMode {
  return value === 'apply' || value === 'copy' ? value : 'ask';
}

/** Beschriftung eines Modus (für Badges und Tooltips). */
export function customActionResultModeLabel(value: unknown): string {
  const mode = normalizeCustomActionResultMode(value);
  return CUSTOM_ACTION_RESULT_MODES.find((option) => option.value === mode)?.label ?? mode;
}
