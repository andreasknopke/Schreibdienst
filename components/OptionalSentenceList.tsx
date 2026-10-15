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
}

/**
 * Die Checkliste der optionalen Sätze — **eine** Anzeige für beide Orte.
 *
 * Verwendet von der Baustein-Karte (während des Diktats, mit Auswahlzustand) und
 * von der Live-Vorschau im Vorlagen-Editor (ohne Auswahl). Dadurch kann die
 * Vorschau nicht anders aussehen als die Karte: Beide leiten ihre Darstellung
 * aus derselben `TemplateOptionalInfo`-Liste ab.
 *
 * Aufbau einer Zeile: `(kein) Trauma` bei markierter Verneinung, sonst
 * `Schmerzen (unterleib)` mit den Varianten-Hinweisen hinter dem Schlagwort.
 */
export default function OptionalSentenceList({ items, emptyText }: OptionalSentenceListProps) {
  if (items.length === 0) {
    return emptyText ? (
      <p className="text-xs italic text-gray-400 dark:text-gray-500">{emptyText}</p>
    ) : null;
  }

  return (
    <ul className="space-y-1 text-sm">
      {items.map((item, index) => (
        <li key={`optional-${index}`} className="flex items-start gap-2">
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
        </li>
      ))}
    </ul>
  );
}
