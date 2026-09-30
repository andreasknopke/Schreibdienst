'use client';

import type {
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
  // Ein Standardwert versorgt das Feld auch ohne Ansage – es gilt nicht als offen.
  const openFields = fields.filter((field) => !field.filled && !field.defaultValue);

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
          className={`block text-xs font-medium ${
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
        <p className="mb-2 text-[11px] text-blue-700 dark:text-blue-300">
          {openFields.length > 0
            ? 'Bitte die offenen Werte nacheinander ansagen – „fertig“ setzt den Baustein ein.'
            : '„fertig“ setzt den Baustein ein.'}
        </p>
      )}

      {needsIntegration && (
        <p className="mb-2 text-[11px] text-amber-700 dark:text-amber-300">
          Diese Vorlage hat keine Felder – die Angaben werden per KI eingebaut.
        </p>
      )}

      {fields.length > 0 && (
        <ul className="space-y-0.5 text-sm">
          {fields.map((field) => {
            const done = field.filled || field.defaultValue !== undefined;
            return (
              <li key={field.key} className="flex items-baseline gap-2">
                <span
                  aria-hidden="true"
                  className={done ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-400'}
                >
                  {done ? '✓' : '○'}
                </span>
                <span className="text-gray-700 dark:text-gray-200">{field.label}</span>
                <span
                  className={`ml-auto font-medium ${
                    done
                      ? 'text-emerald-800 dark:text-emerald-200'
                      : 'text-gray-400 dark:text-gray-500'
                  }`}
                  title={!field.filled && field.defaultValue ? 'Standardwert' : undefined}
                >
                  {field.filled ? field.value : field.defaultValue ? `${field.defaultValue} (Standard)` : 'offen'}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {optionGroups.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px] text-gray-600 dark:text-gray-300">
          {optionGroups.map((group, index) => (
            <li key={index}>
              {group.multiple ? 'Mehrfachauswahl' : 'Auswahl'}: {group.options.join(' / ')}
              {group.open && <span className="text-amber-700 dark:text-amber-300"> · noch offen</span>}
            </li>
          ))}
        </ul>
      )}

      {openFields.length > 0 && (
        <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
          Es fehlt noch: {openFields.map((field) => field.label).join(', ')}
        </p>
      )}

      {content && (
        <pre
          className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white/70 p-2 font-mono text-[11px] leading-snug text-gray-700 dark:bg-gray-900/60 dark:text-gray-200"
          aria-label={`Baustein ${name}`}
        >
          {content}
        </pre>
      )}

      {unused && (
        <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
          Nicht eingebaut: {unused}
        </p>
      )}
    </div>
  );
}
