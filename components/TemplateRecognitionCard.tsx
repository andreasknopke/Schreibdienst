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
  const { name, fields, optionGroups, unused, needsIntegration } = recognition;
  const openFields = fields.filter((field) => !field.filled);

  return (
    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800 dark:bg-emerald-900/20">
      <div className="mb-2 flex items-center justify-between gap-2">
        <label className="block text-xs font-medium text-emerald-800 dark:text-emerald-200">
          📋 Baustein erkannt: {name}
        </label>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 text-xs text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 dark:hover:text-emerald-100"
          title="Hinweis schließen"
          aria-label="Hinweis schließen"
        >
          ✕
        </button>
      </div>

      {needsIntegration && (
        <p className="mb-2 text-[11px] text-amber-700 dark:text-amber-300">
          Diese Vorlage hat keine Felder – die Angaben werden per KI eingebaut.
        </p>
      )}

      {fields.length > 0 && (
        <ul className="space-y-0.5 text-sm">
          {fields.map((field) => (
            <li key={field.key} className="flex items-baseline gap-2">
              <span
                aria-hidden="true"
                className={field.filled ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-400'}
              >
                {field.filled ? '✓' : '○'}
              </span>
              <span className="text-gray-700 dark:text-gray-200">{field.label}</span>
              <span
                className={`ml-auto font-medium ${
                  field.filled
                    ? 'text-emerald-800 dark:text-emerald-200'
                    : 'text-gray-400 dark:text-gray-500'
                }`}
              >
                {field.filled ? field.value : 'offen'}
              </span>
            </li>
          ))}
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

      {unused && (
        <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
          Nicht eingebaut: {unused}
        </p>
      )}
    </div>
  );
}
