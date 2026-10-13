'use client';

import { useState } from 'react';
import type { OptionalSentence, OptionalSentenceVariant } from '@/lib/templateOptionalSentences';

/**
 * Editor für die optionalen Sätze einer Vorlage (Checklisten-Konzept).
 *
 * Jeder Eintrag ist ein **Schlagwort** mit dem Satz, der beim Ansagen
 * eingesetzt wird. Über „Varianten“ bekommt derselbe Punkt weitere
 * Sprechweisen mit eigenem Wortlaut – typisch für Verneinungen:
 *
 *     Schlagwort: „Allergien“        Satz: „Allergien sind bekannt.“
 *     Variante:   „keine Allergien“  Satz: „Allergien werden verneint.“
 *
 * Die Reihenfolge der Einträge bestimmt später die Reihenfolge der Sätze im
 * Befund. Leere Einträge werden beim Speichern verworfen
 * (`sanitizeOptionalSentences`) – die Eingabe darf also währenddessen leer sein.
 */
interface OptionalSentencesEditorProps {
  value: OptionalSentence[];
  onChange: (value: OptionalSentence[]) => void;
  disabled?: boolean;
  /** Beschriftung über der Liste (z. B. um den Kontext der Ansicht zu zeigen). */
  label?: string;
}

/** Ersetzt einen Eintrag unveränderlich. */
function patchEntry(
  list: OptionalSentence[],
  index: number,
  patch: Partial<OptionalSentence>,
): OptionalSentence[] {
  return list.map((entry, i) => (i === index ? { ...entry, ...patch } : entry));
}

export default function OptionalSentencesEditor({
  value,
  onChange,
  disabled = false,
  label = 'Optionale Sätze (Schlagwörter)',
}: OptionalSentencesEditorProps) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const toggleVariants = (index: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const addEntry = () => {
    onChange([...value, { keyword: '', sentence: '' }]);
  };

  const removeEntry = (index: number) => {
    onChange(value.filter((_, i) => i !== index));
    setExpanded((current) => {
      const next = new Set<number>();
      current.forEach((i) => {
        if (i < index) next.add(i);
        else if (i > index) next.add(i - 1);
      });
      return next;
    });
  };

  const patchVariant = (index: number, variantIndex: number, patch: Partial<OptionalSentenceVariant>) => {
    const entry = value[index];
    const variants = (entry.variants ?? []).map((variant, i) =>
      i === variantIndex ? { ...variant, ...patch } : variant,
    );
    onChange(patchEntry(value, index, { variants }));
  };

  const addVariant = (index: number) => {
    const entry = value[index];
    onChange(patchEntry(value, index, { variants: [...(entry.variants ?? []), { match: '', sentence: '' }] }));
    setExpanded((current) => new Set(current).add(index));
  };

  const removeVariant = (index: number, variantIndex: number) => {
    const entry = value[index];
    const variants = (entry.variants ?? []).filter((_, i) => i !== variantIndex);
    // Ein leeres Varianten-Array wird nicht gespeichert (siehe Sanitizer).
    onChange(patchEntry(value, index, variants.length > 0 ? { variants } : { variants: undefined }));
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900/40">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
        <button
          type="button"
          className="btn btn-secondary text-xs"
          onClick={addEntry}
          disabled={disabled}
        >
          + Schlagwort
        </button>
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400">
        Ansage-Beispiel: „Vorlage Anamnese“ … „Trauma“ … „Belastungsschmerz“ … „fertig“.
        Die Sätze werden in dieser Reihenfolge am Ende angehängt.
      </p>

      {value.length === 0 && (
        <p className="text-xs italic text-gray-400 dark:text-gray-500">
          Noch keine optionalen Sätze – der Baustein wird dann sofort eingesetzt.
        </p>
      )}

      {value.map((entry, index) => {
        const variants = entry.variants ?? [];
        const isExpanded = expanded.has(index);
        return (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-md border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                className="input flex-1 text-sm"
                placeholder="Schlagwort, z. B. Trauma"
                value={entry.keyword}
                onChange={(event) => onChange(patchEntry(value, index, { keyword: event.target.value }))}
                disabled={disabled}
                aria-label={`Schlagwort ${index + 1}`}
              />
              <button
                type="button"
                className="btn btn-secondary shrink-0 text-xs"
                onClick={() => toggleVariants(index)}
                disabled={disabled}
                aria-expanded={isExpanded}
                title="Weitere Sprechweisen (z. B. Verneinungen) mit eigenem Satz"
              >
                {isExpanded ? '▾' : '▸'} Varianten{variants.length > 0 ? ` (${variants.length})` : ''}
              </button>
              <button
                type="button"
                className="shrink-0 rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                onClick={() => removeEntry(index)}
                disabled={disabled}
                title="Eintrag entfernen"
                aria-label={`Eintrag ${index + 1} entfernen`}
              >
                ✕
              </button>
            </div>

            <textarea
              className="textarea w-full min-h-[52px] text-sm"
              placeholder="Satz, z. B. Der Patient berichtet über ein vorausgegangenes Trauma."
              value={entry.sentence}
              onChange={(event) => onChange(patchEntry(value, index, { sentence: event.target.value }))}
              disabled={disabled}
              aria-label={`Satz zu ${entry.keyword || `Eintrag ${index + 1}`}`}
            />

            {isExpanded && (
              <div className="flex flex-col gap-2 rounded border border-dashed border-gray-300 p-2 dark:border-gray-600">
                {variants.map((variant, variantIndex) => (
                  <div key={variantIndex} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        className="input flex-1 text-sm"
                        placeholder="Gesprochen, z. B. keine Allergien"
                        value={variant.match}
                        onChange={(event) =>
                          patchVariant(index, variantIndex, { match: event.target.value })
                        }
                        disabled={disabled}
                        aria-label={`Variante ${variantIndex + 1} – Auslöser`}
                      />
                      <button
                        type="button"
                        className="shrink-0 rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                        onClick={() => removeVariant(index, variantIndex)}
                        disabled={disabled}
                        title="Variante entfernen"
                        aria-label={`Variante ${variantIndex + 1} entfernen`}
                      >
                        ✕
                      </button>
                    </div>
                    <textarea
                      className="textarea w-full min-h-[44px] text-sm"
                      placeholder="Satz, z. B. Allergien werden verneint."
                      value={variant.sentence}
                      onChange={(event) =>
                        patchVariant(index, variantIndex, { sentence: event.target.value })
                      }
                      disabled={disabled}
                      aria-label={`Variante ${variantIndex + 1} – Satz`}
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary self-start text-xs"
                  onClick={() => addVariant(index)}
                  disabled={disabled}
                >
                  + Variante
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
