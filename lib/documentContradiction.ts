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
 * Erkennt unaufgelöste Option-Klammern wie "[links/rechts]",
 * "[positiv | negativ]" oder "[gut / schlecht]" im finalen Dokumenttext.
 * Solche Klammern sind im Baustein-System (Syntax "[Option A/Option B]")
 * Auswahl-Platzhalter – tauchen sie im fertigen Dokument auf, wurde die
 * Option vergessen.
 */
export function detectUnfilledBrackets(text: string): string[] {
  const pattern = /\[[^\[\]\n]{1,250}\]/g;
  const matches = text.match(pattern) || [];
  return matches.filter((bracket) => /[\/|]|\soder\s/i.test(bracket));
}
