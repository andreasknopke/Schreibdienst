"use client";
import { type ReactNode } from 'react';

export interface ColumnSearchDef {
  /** Muss zur Spalten-ID der Tabelle passen (gleiches Schema wie Sortierfelder). */
  id: string;
  /** Label für das Suchfeld (z. B. der Spaltenname). */
  label: string;
  /** Sucht nur in dieser Spalte (case-insensitive, Umlaut-tolerant). */
  matches: (row: any) => string;
}

interface ColumnSearchRowProps<T> {
  /** Spalten-IDs in Anzeigereihenfolge (wie columnConfig.columns). */
  columnIds: string[];
  /** Suchdefinitionen pro Spalten-ID. */
  searchDefs: Record<string, ColumnSearchDef>;
  /** Aktuelle Suchbegriffe pro Spalten-ID. */
  values: Record<string, string>;
  onChange: (columnId: string, value: string) => void;
  /** Placeholder je Spalte (optional, Standard: „Suchen …“). */
  placeholders?: Record<string, string>;
  /** Zellen, die vor der Suchzeile stehen (z. B. Checkbox-Spalte). */
  leadingCells?: ReactNode;
  /** Zellen, die hinter der Suchzeile stehen (z. B. Aktions-Spalte). */
  trailingCells?: ReactNode;
  /** aria-label für die Suchzeile. */
  ariaLabel?: string;
}

/** Normalisiert einen Suchbegriff: Kleinschreibung + Umlaute vereinfacht,
    damit z. B. „ss“ auch „ß“ findet. */
export function normalizeSearchTerm(term: string): string {
  return term
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

/** Prüft, ob ein Suchbegriff in einem Zellenwert vorkommt.
    Unterstützt Platzhalter: `*` steht für „beliebig viele Zeichen".
    Beispiele: `M*ler` findet „Müller" und „Meier", `*straße` findet „Hauptstraße". */
export function matchesSearch(value: string | null | undefined, term: string): boolean {
  if (!term) return true;
  if (value === null || value === undefined) return false;
  
  const normalizedValue = normalizeSearchTerm(String(value));
  const normalizedTerm = normalizeSearchTerm(term);
  
  // Kein Platzhalter → einfache Teilstring-Suche
  if (!normalizedTerm.includes('*')) {
    return normalizedValue.includes(normalizedTerm);
  }
  
  // Platzhalter → in Regex umwandeln: `*` wird zu `.*`
  // Andere Regex-Sonderzeichen werden escaped
  const escaped = normalizedTerm.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const pattern = escaped.replace(/\*/g, '.*');
  const regex = new RegExp(pattern);
  
  return regex.test(normalizedValue);
}

/**
 * Suchzeile unter der Kopfzeile: pro Spalte ein eigenes Suchfeld, das nur
 * diese Spalte durchsucht (case-insensitive, Umlaut-tolerant). Die Zeile
 * folgt der konfigurierbaren Spaltenreihenfolge; feste Spalten (Checkbox,
 * Aktionen) können über leadingCells/trailingCells ergänzt werden.
 */
export default function ColumnSearchRow<T>({
  columnIds,
  searchDefs,
  values,
  onChange,
  placeholders,
  leadingCells,
  trailingCells,
  ariaLabel = 'Pro Spalte suchen',
}: ColumnSearchRowProps<T>) {
  return (
    <tr className="sticky top-[37px] z-10 bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-700">
      {leadingCells}
      {columnIds.map(id => {
        const def = searchDefs[id];
        if (!def) return <td key={id} className="px-2 py-1.5" />;
        return (
          <td key={id} className="px-2 py-1.5">
            <input
              type="text"
              className="input input-sm input-bordered w-full text-xs"
              placeholder={placeholders?.[id] ?? `${def.label} suchen`}
              value={values[id] ?? ''}
              onChange={(e) => onChange(id, e.target.value)}
              aria-label={`${ariaLabel}: ${def.label}`}
              title={`Nur in Spalte „${def.label}“ suchen`}
            />
          </td>
        );
      })}
      {trailingCells}
    </tr>
  );
}
