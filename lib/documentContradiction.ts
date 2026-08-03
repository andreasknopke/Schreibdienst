/**
 * Gemeinsame Definitionen für die Dokument-Widerspruchsprüfung.
 * Wird client- (Komponente) und serverseitig (API-Route) genutzt.
 * Enthält KEINE server-only-Imports.
 */

export interface ContradictionResult {
  passage: string;
  description: string;
}

export type DocumentContradictionCategoryKey =
  | 'diagnosen'
  | 'therapie'
  | 'testergebnisse'
  | 'medikamente'
  | 'geschlecht'
  | 'klammern';

export interface DocumentContradictionCategory {
  key: DocumentContradictionCategoryKey;
  label: string;
  /** Referenz-Kategorien, deren Elemente bei der Prüfung mitgeschickt werden */
  refs: DocumentContradictionCategoryKey[];
}

export const DOCUMENT_CONTRADICTION_CATEGORIES: DocumentContradictionCategory[] = [
  { key: 'diagnosen', label: 'Diagnosen', refs: ['testergebnisse'] },
  { key: 'therapie', label: 'Therapie & Behandlungsempfehlungen', refs: ['diagnosen', 'testergebnisse'] },
  { key: 'testergebnisse', label: 'Testergebnisse', refs: ['diagnosen'] },
  { key: 'medikamente', label: 'Medikamente', refs: ['diagnosen', 'testergebnisse'] },
  { key: 'geschlecht', label: 'Personaldaten', refs: [] },
  { key: 'klammern', label: 'Unausgefüllte Klammern', refs: [] },
];

export const DOCUMENT_CONTRADICTION_CATEGORY_MAP: Record<
  DocumentContradictionCategoryKey,
  DocumentContradictionCategory
> = DOCUMENT_CONTRADICTION_CATEGORIES.reduce(
  (acc, category) => {
    acc[category.key] = category;
    return acc;
  },
  {} as Record<DocumentContradictionCategoryKey, DocumentContradictionCategory>,
);

/**
 * Erkennt unaufgelöste Option-Klammern im finalen Dokumenttext.
 *
 * Im Baustein-System werden Optionen wie "[links/rechts]",
 * "[positiv/negativ]" beim Einarbeiten aufgelöst und die KLAMMERN ENTFERNT
 * (siehe adapt-base-Prompt). Taucht also irgendeine eckige Klammer im fertigen
 * Dokument auf, wurde eine Option vergessen – unabhängig davon, ob sie mit
 * "/", "|" oder "oder" geschrieben wurde (z. B. auch "[unauffällig]").
 *
 * Ausgenommen werden nur reine Zahlen-Klammern wie "[1]" oder "[12]"
 * (typische Zitat-/Referenz-Klammern, keine Optionen).
 */
export function detectUnfilledBrackets(text: string): string[] {
  const pattern = /\[[^\[\]\n]{1,250}\]/g;
  const matches = text.match(pattern) || [];
  return matches.filter((bracket) => {
    const content = bracket.slice(1, -1).trim();
    if (!content) {
      return false;
    }
    // Reine Zahlen-Klammern ([1], [12]) als Referenzen ignorieren
    if (/^\d+$/.test(content)) {
      return false;
    }
    return true;
  });
}
