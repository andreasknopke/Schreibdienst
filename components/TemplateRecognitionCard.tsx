'use client';

import type {
  TemplateVoiceFieldInfo,
  TemplateVoiceOptionalBlockInfo,
  TemplateVoiceOptionGroupInfo,
} from '@/lib/templateVoiceCommand';
import BracketHighlight from './BracketHighlight';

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
  unused: string;
  needsIntegration: boolean;
  /**
   * Der Baustein mit den eingesetzten Werten. Noch offene Felder stehen darin
   * sichtbar als `[Name]` / `(Name)` – dadurch sieht der Arzt, was er noch
   * ansagen muss.
   */
  content: string;
  /**
   * Vorschau-Fassung für die Anzeige. Sie enthält zusätzlich die **nicht**
   * ausgelösten optionalen Sätze als `{{ … }}` (siehe `previewContent` im
   * Parser-Ergebnis); `content` ist der Text, der wirklich eingesetzt wurde.
   * Fehlt sie, zeigt die Karte `content`.
   */
  previewContent?: string;
  /** Optionale Sätze `{{ … }}` mit Auslösestatus (Anzeige). */
  optionalBlocks?: TemplateVoiceOptionalBlockInfo[];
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
  const { name, fields, optionGroups, unused, needsIntegration, content, fillMode } = recognition;
  const previewContent = recognition.previewContent ?? content;
  const optionalBlocks = recognition.optionalBlocks ?? [];
  // Ein Standardwert versorgt das Feld auch ohne Ansage – es gilt nicht als offen.
  const openFields = fields.filter((field) => !field.filled && !field.defaultValue);
  // Ein nicht ausgelöster optionaler Satz bleibt in der Vorschau stehen, wird
  // aber nicht eingesetzt – das ist für den Arzt die Information, was er noch
  // ansagen kann.
  const openOptionalBlocks = optionalBlocks.filter((block) => !block.included);

  // Felder und Optionsklammern in der Reihenfolge der Vorlage anzeigen – nicht
  // erst alle Felder, dann alle Optionen. Dafür tragen beide Anzeige-Typen eine
  // `position` aus dem Vorlageninhalt.
  type RecognitionItem =
    | { kind: 'field'; position: number; field: TemplateVoiceFieldInfo }
    | { kind: 'option'; position: number; group: TemplateVoiceOptionGroupInfo }
    | { kind: 'optional'; position: number; block: TemplateVoiceOptionalBlockInfo };
  const items: RecognitionItem[] = [
    ...fields.map((field): RecognitionItem => ({ kind: 'field', position: field.position, field })),
    ...optionGroups.map((group): RecognitionItem => ({ kind: 'option', position: group.position, group })),
    ...optionalBlocks.map((block): RecognitionItem => ({ kind: 'optional', position: block.position, block })),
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
            : '„fertig“ setzt den Baustein ein.'}
        </p>
      )}

      {needsIntegration && (
        <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
          Diese Vorlage hat keine Felder – die Angaben werden per KI eingebaut.
        </p>
      )}

      {openOptionalBlocks.length > 0 && (
        <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
          Optionale Sätze in <span className="font-mono">{'{{ }}'}</span> werden nur eingesetzt, wenn Sie
          ein Stichwort daraus ansagen – sonst bleiben sie außen vor.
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

            if (item.kind === 'optional') {
              const block = item.block;
              return (
                <li key={`optional-${index}`} className="flex items-start gap-2">
                  <StatusCheckbox done={block.included} />
                  <span className="sr-only">
                    {block.included ? 'eingesetzt' : 'nicht eingesetzt – nur auf Ansage'}
                  </span>
                  <span className="text-gray-700 dark:text-gray-200">
                    <span className="font-medium text-amber-800 dark:text-amber-200">Optional: </span>
                    {block.text}
                  </span>
                  <span
                    className={`ml-auto shrink-0 text-right ${
                      block.included
                        ? 'font-medium text-emerald-800 dark:text-emerald-200'
                        : 'text-gray-500 dark:text-gray-400'
                    }`}
                    title={
                      block.keywords.length > 0
                        ? `Auslöser: ${block.keywords.join(', ')}`
                        : 'Kein Auslösewort im Satz – wird nie eingesetzt'
                    }
                  >
                    {block.included ? 'eingesetzt' : 'nicht angesagt'}
                  </span>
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
      {previewContent && (
        <pre
          className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white/70 p-2 font-mono text-xs leading-snug text-gray-700 dark:bg-gray-900/60 dark:text-gray-200"
          aria-label={`Baustein ${name}`}
        >
          {/* Nicht ausgelöste optionale Sätze erscheinen hier als {{ … }}
              (amber). Der eingesetzte Text enthält sie nicht. */}
          <BracketHighlight text={previewContent} />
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
