'use client';

import type { OptionalSentenceState, TemplateOptionalInfo } from '@/lib/templateOptionalSentences';

/**
 * Kästchen eines Listenpunkts. Der Zustand bestimmt den Inhalt:
 * leer = offen, ✓ = bejaht, ✗ = verneint, Zahl = Nummer der getroffenen Variante.
 *
 * Die Nummer ist der Rückkanal für den Arzt: Sagt er „Schmerzen Unterleib“ und
 * im Kästchen steht die `2`, weiß er, dass genau diese Sprechweise verstanden
 * wurde — ohne den eingesetzten Satz lesen zu müssen.
 */
export function StatusBox({ state, number }: { state: OptionalSentenceState; number?: number }) {
  const tone =
    state === 'open'
      ? 'border-gray-400 text-transparent dark:border-gray-500'
      : state === 'negated'
        ? 'border-red-500 bg-red-500 text-white'
        : state === 'variant'
          ? 'border-blue-500 bg-blue-500 text-white'
          : 'border-emerald-500 bg-emerald-500 text-white';

  return (
    <span
      aria-hidden="true"
      className={`mt-0.5 flex h-4 min-w-4 shrink-0 items-center justify-center rounded border px-0.5 text-[10px] font-bold leading-none ${tone}`}
    >
      {state === 'negated' ? '✗' : state === 'variant' ? number : '✓'}
    </span>
  );
}

/** Vorlese-Text für einen Listenpunkt (das Kästchen selbst ist rein visuell). */
function stateLabel(state: OptionalSentenceState, number?: number): string {
  switch (state) {
    case 'affirmed':
      return 'bejaht';
    case 'negated':
      return 'verneint';
    case 'variant':
      return `Variante ${number} aufgenommen`;
    default:
      return 'noch nicht angesagt';
  }
}

interface OptionalSentenceListProps {
  items: TemplateOptionalInfo[];
  /** Text, wenn die Liste leer ist. Ohne Angabe wird dann nichts gerendert. */
  emptyText?: string;
  /**
   * Zeigt je Zeile den **Abschnitt** an, wenn er sich vom vorigen unterscheidet.
   * Sinnvoll bei einer **Briefvorlage** (viele Sätze, gegliedert); bei einem
   * Baustein ohne Abschnitte passiert nichts.
   */
  showSections?: boolean;
  /**
   * Macht die Zeilen anklickbar: Ein Klick schaltet durch die Sprechweisen des
   * Punkts (Schlagwort, dann die Varianten — auch die Verneinung) und am Ende
   * wieder auf „offen“. `index` ist die Zeile, nicht die Variante.
   */
  onToggle?: (index: number) => void;
  /** Sperrt die Klicks (z. B. während gespeichert wird). */
  disabled?: boolean;
}

/**
 * Die Checkliste der optionalen Sätze — **eine** Anzeige für beide Orte.
 *
 * Verwendet von der Baustein-Karte (während des Diktats, mit Auswahlzustand)
 * und von der grünen Box „Aktiver Baustein“ (dort anklickbar) sowie als
 * Live-Vorschau im Vorlagen-Editor. Dadurch kann die Anzeige nicht
 * auseinanderlaufen: Alle Orte leiten ihre Darstellung aus derselben
 * `TemplateOptionalInfo`-Liste ab.
 *
 * Aufbau einer Zeile: `(kein) Trauma` bei markierter Verneinung, sonst
 * `Schmerzen (unterleib)` mit den Varianten-Hinweisen hinter dem Schlagwort.
 */
export default function OptionalSentenceList({
  items,
  emptyText,
  onToggle,
  disabled = false,
  showSections = false,
}: OptionalSentenceListProps) {
  if (items.length === 0) {
    return emptyText ? (
      <p className="text-xs italic text-gray-400 dark:text-gray-500">{emptyText}</p>
    ) : null;
  }

  return (
    <ul className="space-y-1 text-sm">
      {items.map((item, index) => {
        // Die Abschnitts-Überschrift nur, wenn sie sich vom vorigen Eintrag
        // unterscheidet — sonst stünde sie in jeder Zeile. Bei einer
        // Briefvorlage (viele Sätze) ist sie die Orientierung; ohne Abschnitte
        // passiert nichts.
        const previous = index > 0 ? items[index - 1].section : undefined;
        const showHeading = showSections && item.section !== previous && Boolean(item.section);
        return (
          <li key={`optional-${index}`}>
            {showHeading && (
              <p className="mt-2 mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {item.section}
              </p>
            )}
            <OptionalRow
              item={item}
              disabled={disabled}
              onToggle={onToggle ? () => onToggle(index) : undefined}
            />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Eine Zeile. Anklickbar wird sie nur mit `onToggle` — dann ist sie ein echter
 * Knopf (Tastatur, Vorlesen, `aria-pressed`), sonst schlichtes Markup, damit die
 * Karte während des Diktats keine Knöpfe zeigt, die nichts tun.
 */
function OptionalRow({
  item,
  disabled,
  onToggle,
}: {
  item: TemplateOptionalInfo;
  disabled: boolean;
  onToggle?: () => void;
}) {
  const content = (
    <>
      <StatusBox state={item.state} number={item.variantNumber} />
      <span className="sr-only">
        {item.keyword}: {stateLabel(item.state, item.variantNumber)}
      </span>
      <span className="text-gray-700 dark:text-gray-200" title={item.sentence}>
        {item.negationHint && (
          <span className="text-gray-500 dark:text-gray-400">({item.negationHint}) </span>
        )}
        {item.keyword}
        {item.variantHints.map((hint) => (
          <span
            key={hint.number}
            className={
              hint.matched
                ? ' text-blue-700 dark:text-blue-300'
                : ' text-gray-500 dark:text-gray-400'
            }
          >
            {' '}
            ({hint.hint})
          </span>
        ))}
      </span>
    </>
  );

  if (!onToggle) {
    return <div className="flex items-start gap-2">{content}</div>;
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      className={`flex w-full items-start gap-2 rounded px-1 py-0.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        item.selected ? 'hover:bg-white/60' : 'hover:bg-white/40'
      }`}
      aria-pressed={item.selected}
      title={
        item.selected
          ? `Klick: nächste Sprechweise – am Ende wieder abwählen`
          : `${item.keyword} einsetzen${item.sentence ? `: „${item.sentence}“` : ''}`
      }
    >
      {content}
    </button>
  );
}
