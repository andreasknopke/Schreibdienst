'use client';

import type {
  TemplateOptionalInfo,
  TemplateVoiceFieldInfo,
  TemplateVoiceOptionGroupInfo,
} from '@/lib/templateVoiceCommand';

/**
 * Anzeige-Daten des zuletzt erkannten Vorlagen-Sprachbefehls.
 *
 * Bewusst nur die Anzeige-relevanten Teile von `TemplateVoiceCommandResult` –
 * die Karte soll den Diktattext nicht anfassen können.
 */
export interface TemplateRecognition {
  name: string;
  fields: TemplateVoiceFieldInfo[];
  optionGroups: TemplateVoiceOptionGroupInfo[];
  /**
   * Optionale Sätze der Vorlage als Checkliste: Schlagwort + Auswahlstatus.
   * Leer, wenn die Vorlage keine definiert.
   */
  optionalSentences?: TemplateOptionalInfo[];
  unused: string;
  needsIntegration: boolean;
  /**
   * Der Baustein mit den eingesetzten Werten. Noch offene Felder stehen darin
   * sichtbar als `[Name]` / `(Name)` – dadurch sieht der Arzt, was er noch
   * ansagen muss.
   */
  content: string;
  /** `true`, solange der Füll-Modus läuft (Werte werden noch eingesammelt). */
  fillMode?: boolean;
}

interface TemplateRecognitionCardProps {
  recognition: TemplateRecognition;
  onClose: () => void;
}

/**
 * Kästchen für den Füllstand: leer = noch nicht versorgt, abgehakt = versorgt.
 * Ein leeres Kästchen sagt dasselbe wie „offen“, nur ohne Text.
 */
function StatusCheckbox({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[11px] font-bold leading-none ${
        done
          ? 'border-emerald-500 bg-emerald-500 text-white'
          : 'border-gray-400 text-transparent dark:border-gray-500'
      }`}
    >
      ✓
    </span>
  );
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
}: TemplateRecognitionCardProps) {
  const { name, fields, optionGroups, optionalSentences, unused, needsIntegration, content, fillMode } = recognition;
  // Ein Standardwert versorgt das Feld auch ohne Ansage – es gilt nicht als offen.
  const openFields = fields.filter((field) => !field.filled && !field.defaultValue);
  const optionals = optionalSentences ?? [];

  // Felder und Optionsklammern in der Reihenfolge der Vorlage anzeigen – nicht
  // erst alle Felder, dann alle Optionen. Dafür tragen beide Anzeige-Typen eine
  // `position` aus dem Vorlageninhalt.
  type RecognitionItem =
    | { kind: 'field'; position: number; field: TemplateVoiceFieldInfo }
    | { kind: 'option'; position: number; group: TemplateVoiceOptionGroupInfo };
  const items: RecognitionItem[] = [
    ...fields.map((field): RecognitionItem => ({ kind: 'field', position: field.position, field })),
    ...optionGroups.map((group): RecognitionItem => ({ kind: 'option', position: group.position, group })),
  ].sort((a, b) => a.position - b.position);

  return (
    <div
      className={`rounded-lg border p-3 ${
        fillMode
          ? 'border-blue-300 bg-blue-50 dark:border-blue-700 dark:bg-blue-900/20'
          : 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20'
      }`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <label
          className={`block text-sm font-semibold ${
            fillMode
              ? 'text-blue-800 dark:text-blue-200'
              : 'text-emerald-800 dark:text-emerald-200'
          }`}
        >
          {fillMode ? '📝 Werte ansagen: ' : '📋 Baustein erkannt: '}
          {name}
        </label>
        <button
          type="button"
          onClick={onClose}
          className={`shrink-0 text-xs ${
            fillMode
              ? 'text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-blue-100'
              : 'text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-100'
          }`}
          title={fillMode ? 'Werte-Ansage beenden und Baustein einsetzen' : 'Hinweis schließen'}
          aria-label={fillMode ? 'Werte-Ansage beenden und Baustein einsetzen' : 'Hinweis schließen'}
        >
          ✕
        </button>
      </div>

      {fillMode && (
        <p className="mb-2 text-xs text-blue-700 dark:text-blue-300">
          {openFields.length > 0
            ? 'Bitte die Werte nacheinander ansagen – „fertig“ setzt den Baustein ein.'
            : optionals.length > 0
              ? 'Bitte die Schlagwörter ansagen – „fertig“ setzt den Baustein ein.'
              : '„fertig“ setzt den Baustein ein.'}
        </p>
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
              const field = item.field;
              const done = field.filled || field.defaultValue !== undefined;
              return (
                <li key={`field-${field.key}`} className="flex items-start gap-2">
                  <StatusCheckbox done={done} />
                  <span className="sr-only">{done ? 'ausgefüllt' : 'noch nicht ausgefüllt'}</span>
                  <span className="text-gray-700 dark:text-gray-200">{field.label}</span>
                  {done && (
                    <span
                      className="ml-auto text-right font-medium text-emerald-800 dark:text-emerald-200"
                      title={!field.filled && field.defaultValue ? 'Standardwert' : undefined}
                    >
                      {field.filled ? field.value : `${field.defaultValue} (Standard)`}
                    </span>
                  )}
                </li>
              );
            }

            const group = item.group;
            return (
              <li key={`option-${index}`} className="flex items-start gap-2">
                <StatusCheckbox done={!group.open} />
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

      {/* Optionale Sätze: nur die Schlagwörter (wie im Workflow-Beispiel). Der
          eingesetzte Wortlaut steht darunter in der Baustein-Vorschau. */}
      {optionals.length > 0 && (
        <div className="mt-2">
          <p className="mb-1 text-xs font-medium text-gray-600 dark:text-gray-300">
            Optionale Sätze
          </p>
          <ul className="space-y-1 text-sm">
            {optionals.map((item, index) => (
              <li key={`optional-${index}`} className="flex items-start gap-2">
                <StatusCheckbox done={item.selected} />
                <span className="sr-only">{item.selected ? 'aufgenommen' : 'nicht aufgenommen'}</span>
                <span
                  className="text-gray-700 dark:text-gray-200"
                  title={item.selected ? item.sentence : undefined}
                >
                  {item.keyword}
                </span>
              </li>
            ))}
          </ul>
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

      {unused && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
          Nicht eingebaut: {unused}
        </p>
      )}
    </div>
  );
}
