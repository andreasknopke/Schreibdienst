'use client';

import OptionalSentenceList, { StatusBox } from './OptionalSentenceList';
import type {
  TemplateRecognition,
  TemplateVoiceFieldInfo,
  TemplateVoiceOptionGroupInfo,
} from '@/lib/templateVoiceCommand';

export type { TemplateRecognition };

interface TemplateRecognitionCardProps {
  recognition: TemplateRecognition;
  onClose: () => void;
  /**
   * Macht die Liste der optionalen Sätze anklickbar (gleiche Sprechweisen-Logik
   * wie in der zentralen Vorschau). Ohne Angabe bleibt sie reine Anzeige – so
   * verhält sich die Karte im Füll-Modus weiterhin read-only.
   */
  onToggleOptionalSentence?: (index: number) => void;
  /**
   * Der **Anker**: Auf diesen Punkt bezieht sich die nächste Äußerung ohne
   * Schlagwort. Auch die seitliche Karte muss ihn zeigen — sonst setzt ein Klick
   * hier einen Anker, den der Arzt nirgends sieht.
   */
  anchorIndex?: number | null;
  /**
   * Wechselt die Vorschau zurück in die zentrale Ansicht (Pfeil-Symbol). Wird
   * nur auf der **seitlichen** Karte angezeigt.
   *
   * Gilt auch im Füll-Modus (Wunsch 26.10.2026): Es ist derselbe Baustein wie
   * die grüne Box, nur mit der Werte-Liste — also soll er auch dorthin dürfen.
   */
  onShowCenter?: () => void;
  /**
   * Wechselt die Vorschau in die Werkzeugleiste (Pfeil-Symbol). Wird nur auf der
   * **zentralen** Karte angezeigt.
   */
  onShowSide?: () => void;
  /**
   * Hinweis, dass die Leerlaufzeit abgelaufen ist („abgelaufen — nächste
   * Äußerung setzt ein“). `null` = kein Hinweis.
   *
   * Der Text kommt vom Aufrufer, damit die Karte keinen Zeitgeber braucht: Sie
   * zeigt nur an, was die Seite bereits festgestellt hat.
   */
  idleNotice?: string | null;
}

/**
 * Zeigt nach einem erkannten Vorlagen-Sprachbefehl, welche Felder und Optionen
 * der Baustein erwartet hat und was davon gefüllt wurde.
 *
 * **Reine Anzeige:** Diese Komponente verändert weder Text noch Formate. Quelle
 * sind die `fields`/`optionGroups` aus `parseTemplateVoiceCommand`, also
 * dieselbe Sicht, mit der auch eingesetzt wurde – die Anzeige kann deshalb
 * nicht von der Wirklichkeit abweichen.
 */
export default function TemplateRecognitionCard({
  recognition,
  onClose,
  onToggleOptionalSentence,
  onShowCenter,
  onShowSide,
  anchorIndex = null,
  idleNotice = null,
}: TemplateRecognitionCardProps) {  const { name, fields, optionGroups, optionalSentences, needsIntegration, content, fillMode } = recognition;
  // Ein Standardwert versorgt das Feld auch ohne Ansage – es gilt nicht als offen.
  const openFields = fields.filter((field) => !field.filled && !field.defaultValue);
  const optionals = optionalSentences ?? [];

  /**
   * Felder mit demselben Namen („Bei Aufnahme [Wert], vor Entlassung [Wert]“)
   * zu **einer** Zeile zusammenfassen. Vorher stand jedes Vorkommen einzeln in
   * der Liste („Wert“, „Wert (2. Vorkommen)“ … „Wert (10. Vorkommen)“) und
   * verdrängte alles andere. Der Füllstatus bleibt sichtbar: eine Zeile gilt als
   * erledigt, wenn **alle** Vorkommen versorgt sind; sonst zeigt sie „x von N“.
   */
  const groupedFields = (() => {
    const groups = new Map<string, TemplateVoiceFieldInfo[]>();
    for (const field of fields) {
      const baseKey = field.key.replace(/#\d+$/, '');
      const bucket = groups.get(baseKey);
      if (bucket) bucket.push(field);
      else groups.set(baseKey, [field]);
    }
    return Array.from(groups.values()).map((group) => {
      const first = group[0];
      const done = group.every((field) => field.filled || field.defaultValue !== undefined);
      return {
        ...first,
        // Vorkommens-Zusatz („(2. Vorkommen)“) fällt in der Sammelzeile weg.
        label: first.label.replace(/\s*\(\d+\.\s*Vorkommen\)$/, ''),
        count: group.length,
        filledCount: group.filter((field) => field.filled).length,
        filled: done,
        value: group.every((field) => field.filled)
          ? group.map((field) => field.value).filter(Boolean).join(' / ')
          : first.value,
      };
    });
  })();

  // Felder und Optionsklammern in der Reihenfolge der Vorlage anzeigen – nicht
  // erst alle Felder, dann alle Optionen. Dafür tragen beide Anzeige-Typen eine
  // `position` aus dem Vorlageninhalt.
  type RecognitionItem =
    | { kind: 'field'; position: number; field: TemplateVoiceFieldInfo }
    | { kind: 'option'; position: number; group: TemplateVoiceOptionGroupInfo };
  const items: RecognitionItem[] = [
    ...groupedFields.map((field): RecognitionItem => ({ kind: 'field', position: field.position, field })),
    ...optionGroups.map((group): RecognitionItem => ({ kind: 'option', position: group.position, group })),
  ].sort((a, b) => a.position - b.position);

  return (
    <div
      // **Grün wie die grüne Box** (Wunsch 26.10.2026): Beide zeigen denselben
      // aktiven Baustein — nur mit anderem Inhalt. Ein eigener Blauton für den
      // Füll-Modus ließ sie wie zwei verschiedene Dinge aussehen.
      className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-900/20"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <label className="block text-sm font-semibold text-emerald-800 dark:text-emerald-200">
          🧩 Aktiver Baustein: {name}
        </label>
        <div className="flex items-center gap-1.5">
          {onShowCenter && (
            <button
              type="button"
              onClick={onShowCenter}
              className="shrink-0 inline-flex h-6 w-6 items-center justify-center rounded text-emerald-700 hover:bg-emerald-100 hover:text-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-800/40 dark:hover:text-emerald-100"
              title="Zentral im Editor anzeigen"
              aria-label="Zentral im Editor anzeigen"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="19" y1="12" x2="5" y2="12" />
                <polyline points="12 19 5 12 12 5" />
              </svg>
            </button>
          )}
          {onShowSide && (
            <button
              type="button"
              onClick={onShowSide}
              className="shrink-0 inline-flex h-6 w-6 items-center justify-center rounded text-emerald-700 hover:bg-emerald-100 hover:text-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-800/40 dark:hover:text-emerald-100"
              title="Seitlich anzeigen (bleibt gespeichert)"
              aria-label="Seitlich anzeigen"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 text-xs text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-100"
            title={fillMode ? 'Werte-Ansage beenden und Baustein einsetzen' : 'Hinweis schließen'}
            aria-label={fillMode ? 'Werte-Ansage beenden und Baustein einsetzen' : 'Hinweis schließen'}
          >
            ✕
          </button>
        </div>
      </div>

      {fillMode && (
        <div className="mb-2 space-y-1.5">
          {idleNotice ? (
            <p
              className="rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
              role="status"
            >
              ⏳ {idleNotice}
            </p>
          ) : (
            <p className="text-xs text-emerald-700 dark:text-emerald-300">
              {openFields.length > 0
                ? 'Bitte die Werte nacheinander ansagen – „fertig“ setzt den Baustein ein.'
                : optionals.length > 0
                  ? 'Bitte die Schlagwörter ansagen – „fertig“ setzt den Baustein ein.'
                  : '„fertig“ setzt den Baustein ein.'}
            </p>
          )}
          {/* Sichtbarer Ausweg: dieselbe Wirkung wie „fertig“ sagen. */}
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg bg-emerald-600 px-2 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700"
            title="Baustein mit den bisherigen Werten einsetzen und schließen"
          >
            ✓ Fertig – einsetzen und schließen
          </button>
        </div>
      )}

      {needsIntegration && (
        <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
          Diese Vorlage hat keine Felder – die Angaben werden per KI eingebaut.
        </p>
      )}

      {items.length > 0 && (
        <ul className="space-y-1 text-sm">
          {items.map((item, index) => {
            if (item.kind === 'field') {
              const field = item.field as TemplateVoiceFieldInfo & { count?: number; filledCount?: number };
              const count = field.count ?? 1;
              const filledCount = field.filledCount ?? (field.filled ? 1 : 0);
              const done = field.filled || field.defaultValue !== undefined;
              return (
                <li key={`field-${field.key}`} className="flex items-start gap-2">
                  <StatusBox state={done ? 'affirmed' : 'open'} />
                  <span className="sr-only">{done ? 'ausgefüllt' : 'noch nicht ausgefüllt'}</span>
                  <span className="text-gray-700 dark:text-gray-200">
                    {field.label}
                    {count > 1 && (
                      <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">
                        ({count}×)
                      </span>
                    )}
                  </span>
                  {done ? (
                    <span
                      className="ml-auto text-right font-medium text-emerald-800 dark:text-emerald-200"
                      title={!field.filled && field.defaultValue ? 'Standardwert' : undefined}
                    >
                      {field.filled ? field.value : `${field.defaultValue} (Standard)`}
                    </span>
                  ) : count > 1 && filledCount > 0 ? (
                    // Teilweise versorgt: zeigt, wie viele der Vorkommen schon
                    // einen Wert haben – sonst wirkt die Zeile unangetastet.
                    <span className="ml-auto text-right text-xs text-gray-500 dark:text-gray-400">
                      {filledCount} von {count} ausgefüllt
                    </span>
                  ) : null}
                </li>
              );
            }

            const group = item.group;
            return (
              <li key={`option-${index}`} className="flex items-start gap-2">
                <StatusBox state={group.open ? 'open' : 'affirmed'} />
                <span className="sr-only">{group.open ? 'noch nicht ausgefüllt' : 'ausgefüllt'}</span>
                <span className="text-gray-700 dark:text-gray-200">
                  {group.label && (
                    <span className="font-medium text-gray-900 dark:text-gray-100">
                      {group.label}:{' '}
                    </span>
                  )}
                  {group.options.join(' / ')}
                  {group.multiple && (
                    <span className="text-gray-500 dark:text-gray-400"> (Mehrfachauswahl)</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Optionale Sätze: nur die Schlagwörter samt Kästchen (wie im
          Workflow-Beispiel). Der eingesetzte Wortlaut steht darunter in der
          Baustein-Vorschau. */}
      {optionals.length > 0 && (
        <div className="mt-2">
          <p className="mb-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Optionale Sätze
          </p>
          <OptionalSentenceList
            items={optionals}
            onToggle={onToggleOptionalSentence}
            anchorIndex={anchorIndex}
          />
        </div>
      )}

      {content && (
        <pre
          className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white/70 p-2 font-mono text-xs leading-snug text-gray-700 dark:bg-gray-900/60 dark:text-gray-200"
          aria-label={`Baustein ${name}`}
        >
          {content}
        </pre>
      )}

      {/* „Nicht eingebaut“ steht **nicht** hier: Es gibt genau eine Anzeige dafür
          (`UnusedLogPanel`), sichtbar unabhängig von dieser Karte. */}
    </div>
  );
}
