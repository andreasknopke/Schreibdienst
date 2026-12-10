/**
 * Tests für die pro Spaltensuche in den Offline-Tabellen (Warteschlange +
 * Archiv). Die eigentliche Suchlogik (Normalisierung, Matching) liegt in
 * `ColumnSearchRow.tsx`; hier prüfen wir Logik + Verdrahtung in beiden
 * Komponenten (Quelltext-Muster, wie in `configurableTableHeaders.test.ts`).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { normalizeSearchTerm, matchesSearch } from '@/components/ColumnSearchRow';

const queueSource = readFileSync(join(__dirname, '../components/DictationQueue.tsx'), 'utf-8');
const archiveSource = readFileSync(join(__dirname, '../components/ArchiveView.tsx'), 'utf-8');
const searchRowSource = readFileSync(join(__dirname, '../components/ColumnSearchRow.tsx'), 'utf-8');

describe('normalizeSearchTerm', () => {
  it('macht Kleinschreibung und vereinfacht Umlaute', () => {
    expect(normalizeSearchTerm('Müller')).toBe('mueller');
    expect(normalizeSearchTerm('Straße')).toBe('strasse');
    expect(normalizeSearchTerm('Schön')).toBe('schoen');
  });

  it('lässt bereits normalisierte Texte unverändert', () => {
    expect(normalizeSearchTerm('mueller')).toBe('mueller');
  });
});

describe('matchesSearch', () => {
  it('findet Teilstrings case-insensitive', () => {
    expect(matchesSearch('Dr. Müller', 'müller')).toBe(true);
    expect(matchesSearch('Dr. Müller', 'MUELLER')).toBe(true);
  });

  it('findet Umlaut-Varianten beidseitig (ß/ss, ue/ü)', () => {
    expect(matchesSearch('Straße', 'strasse')).toBe(true);
    expect(matchesSearch('Müller', 'mueller')).toBe(true);
    expect(matchesSearch('Mueller', 'müller')).toBe(true);
  });

  it('leerer Suchbegriff passt immer', () => {
    expect(matchesSearch('irgendwas', '')).toBe(true);
    expect(matchesSearch(undefined, '')).toBe(true);
  });

  it('fehlende Werte passen nur bei leerem Begriff nicht', () => {
    expect(matchesSearch(null, 'x')).toBe(false);
    expect(matchesSearch(undefined, 'x')).toBe(false);
  });

  it('nicht treffer werden abgelehnt', () => {
    expect(matchesSearch('Hans Meier', 'müller')).toBe(false);
  });
});

describe('Warteschlange: Verdrahtung der pro Spaltensuche', () => {
  it('nutzt die gemeinsame ColumnSearchRow-Komponente', () => {
    expect(queueSource).toContain("from './ColumnSearchRow'");
    expect(queueSource).toMatch(/<ColumnSearchRow<Dictation>/);
  });

  it('hat Suchdefinitionen für alle konfigurierbaren Spalten', () => {
    expect(queueSource).toContain('QUEUE_SEARCH_DEFS');
    // Jede Spalten-ID der Warteschlange hat einen Such-Accessor
    for (const id of [
      'order_number', 'username', 'status', 'priority', 'fachabteilung',
      'termin', 'patient_name', 'created_at', 'audio_duration_seconds', 'bemerkung',
    ]) {
      expect(queueSource).toMatch(new RegExp(`${id}:\\s*\\{\\s*id: '${id}'`));
    }
  });

  it('wendet die Suchbegriffe auf die sichtbare Liste an', () => {
    expect(queueSource).toMatch(/activeSearches\.every\(\(\[colId, term\]\) =>\s*matchesSearch\(QUEUE_SEARCH_DEFS\[colId\]\?\.matches\(d\), term\)/);
  });
});

describe('Archiv: Verdrahtung der pro Spaltensuche', () => {
  it('nutzt die gemeinsame ColumnSearchRow-Komponente', () => {
    expect(archiveSource).toContain("from './ColumnSearchRow'");
    expect(archiveSource).toMatch(/<ColumnSearchRow<ArchivedDictation>/);
  });

  it('hat Suchdefinitionen für alle konfigurierbaren Spalten', () => {
    expect(archiveSource).toContain('ARCHIVE_SEARCH_DEFS');
    for (const id of [
      'order_number', 'patient_name', 'username', 'archived_at', 'archived_by',
      'manually_edited', 'audio_duration_seconds', 'mode', 'change_score',
    ]) {
      expect(archiveSource).toMatch(new RegExp(`${id}:\\s*\\{\\s*id: '${id}'`));
    }
  });

  it('wendet die Suchbegriffe auf die sichtbare Liste an', () => {
    expect(archiveSource).toMatch(/activeSearches\.every\(\(\[colId, term\]\) =>\s*matchesSearch\(ARCHIVE_SEARCH_DEFS\[colId\]\?\.matches\(d\), term\)/);
  });
});

describe('ColumnSearchRow-Komponente', () => {
  it('rendert pro Spalte ein eigenes Suchfeld', () => {
    expect(searchRowSource).toMatch(/columnIds\.map\(id => \{/);
    expect(searchRowSource).toContain('onChange(id, e.target.value)');
  });

  it('zeigt pro Spalte den Spaltennamen im Placeholder', () => {
    expect(searchRowSource).toMatch(/`\$\{def\.label\} suchen`/);
  });
});
