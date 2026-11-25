"use client";
import { useMemo } from 'react';

export type DateRangePreset = '2wochen' | 'monat' | '3monate' | 'bereich' | 'alle';

export interface DateBounds {
  fromDate?: string;
  toDate?: string;
}

const PRESET_OPTIONS: { value: DateRangePreset; label: string }[] = [
  { value: '2wochen', label: 'Letzte zwei Wochen' },
  { value: 'monat', label: 'Letzter Monat' },
  { value: '3monate', label: 'Letzte 3 Monate' },
  { value: 'bereich', label: 'Bereich festlegen' },
  { value: 'alle', label: 'Alle Zeiten' },
];

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Liefert das (fromDate, toDate) Intervall (YYYY-MM-DD) für ein Preset.
 * "Alle Zeiten" und ein unvollständiger eigener Bereich liefern keine Grenzen.
 */
export function computeDateBounds(
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string
): DateBounds {
  const today = new Date();
  switch (preset) {
    case '2wochen': {
      const from = new Date(today);
      from.setDate(from.getDate() - 13); // die letzten 14 Tage inkl. heute
      return { fromDate: formatDate(from), toDate: formatDate(today) };
    }
    case 'monat': {
      const from = new Date(today);
      from.setMonth(from.getMonth() - 1);
      return { fromDate: formatDate(from), toDate: formatDate(today) };
    }
    case '3monate': {
      const from = new Date(today);
      from.setMonth(from.getMonth() - 3);
      return { fromDate: formatDate(from), toDate: formatDate(today) };
    }
    case 'bereich':
      return {
        fromDate: customFrom || undefined,
        toDate: customTo || undefined,
      };
    case 'alle':
    default:
      return {};
  }
}

interface DateRangeFilterProps {
  value: DateRangePreset;
  customFrom: string;
  customTo: string;
  onChange: (preset: DateRangePreset) => void;
  onCustomFromChange: (value: string) => void;
  onCustomToChange: (value: string) => void;
}

/** Datumsfilter-Dropdown für Warteschlange und Archiv. */
export default function DateRangeFilter({
  value,
  customFrom,
  customTo,
  onChange,
  onCustomFromChange,
  onCustomToChange,
}: DateRangeFilterProps) {
  const maxDate = useMemo(() => formatDate(new Date()), []);

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-sm text-gray-600 dark:text-gray-400">Zeitraum:</span>
      <select
        className="input py-1 text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value as DateRangePreset)}
      >
        {PRESET_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {value === 'bereich' && (
        <>
          <input
            type="date"
            className="input py-1 text-sm"
            aria-label="Von Datum"
            value={customFrom}
            max={maxDate}
            onChange={(e) => onCustomFromChange(e.target.value)}
          />
          <span className="text-sm text-gray-500">bis</span>
          <input
            type="date"
            className="input py-1 text-sm"
            aria-label="Bis Datum"
            value={customTo}
            max={maxDate}
            onChange={(e) => onCustomToChange(e.target.value)}
          />
        </>
      )}
    </div>
  );
}
