'use client';

import { useState } from 'react';
import Spinner from '@/components/Spinner';
import type { Icd10Suggestion } from '@/lib/icd10Suggestions';

interface Props {
  /**
   * Vorschläge oder `null`, solange noch nichts erzeugt wurde.
   * `null` blendet die Box aus — sie erscheint erst auf Knopfdruck.
   */
  suggestions: Icd10Suggestion[] | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  className?: string;
}

/**
 * Grüne Box mit ICD-10-Vorschlägen unter dem diktierten Text.
 *
 * Die Auswahl per Checkbox ist reine Anzeige — sie verändert weder Text noch
 * Dokument. Die Checkboxen machen die Vorschläge aber greifbar und bereiten
 * eine spätere Übernahme vor.
 */
export default function Icd10Suggestions({
  suggestions,
  loading,
  error,
  onClose,
  className,
}: Props) {
  // Auswahl nur lokal: sie hat (noch) keine Wirkung auf den Text.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  if (!loading && !error && suggestions === null) {
    return null;
  }

  const list = suggestions ?? [];

  const toggle = (code: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  };

  return (
    <div
      className={`rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-800 dark:bg-emerald-900/20 ${className ?? ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium text-emerald-800 dark:text-emerald-200">
          🏷️ ICD-10-Vorschläge
          {!loading && !error && list.length > 0 && (
            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
              {selected.size > 0
                ? `${selected.size} von ${list.length} ausgewählt`
                : `${list.length} Vorschläge`}
            </span>
          )}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-6 w-6 items-center justify-center rounded text-emerald-700 transition-colors hover:bg-emerald-100 hover:text-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-800/40"
          title="ICD-10-Vorschläge schließen"
          aria-label="ICD-10-Vorschläge schließen"
        >
          ✕
        </button>
      </div>

      {loading && (
        <div className="mt-2 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
          <Spinner size={12} />
          <span>ICD-10-Vorschläge werden erzeugt…</span>
        </div>
      )}

      {!loading && error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>
      )}

      {!loading && !error && list.length === 0 && (
        <p className="mt-2 text-xs italic text-emerald-700 dark:text-emerald-300">
          Keine passenden ICD-10-Codes im Text gefunden.
        </p>
      )}

      {!loading && list.length > 0 && (
        <ul className="mt-2 space-y-1">
          {list.map((suggestion) => {
            const checked = selected.has(suggestion.code);
            return (
              <li key={suggestion.code}>
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded border px-2 py-1.5 text-sm transition-colors ${
                    checked
                      ? 'border-emerald-400 bg-white dark:border-emerald-600 dark:bg-emerald-950/40'
                      : 'border-transparent hover:bg-white/70 dark:hover:bg-emerald-950/30'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0 accent-emerald-600"
                    checked={checked}
                    onChange={() => toggle(suggestion.code)}
                  />
                  <span className="min-w-0">
                    <span className="font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                      {suggestion.code}
                    </span>
                    {suggestion.label && (
                      <span className="ml-2 text-emerald-900 dark:text-emerald-100">
                        {suggestion.label}
                      </span>
                    )}
                    {suggestion.reason && (
                      <span className="mt-0.5 block text-[11px] italic text-emerald-700 dark:text-emerald-300">
                        {suggestion.reason}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {!loading && !error && list.length > 0 && (
        <p className="mt-1.5 text-[10px] text-emerald-700 dark:text-emerald-300">
          Die Auswahl wird noch nicht übernommen – vorerst nur eine Hilfe beim Codieren.
        </p>
      )}
    </div>
  );
}
