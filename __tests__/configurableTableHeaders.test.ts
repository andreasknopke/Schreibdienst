/**
 * Verdrahtungstest für die konfigurierbaren Tabellen-Header im Offline-Modus.
 *
 * Warteschlange (DictationQueue) und Archiv (ArchiveView) sollen Header
 * bekommen, die per Drag & Drop verschiebbar und ausblendbar sind und per
 * Klick sortieren (Excel-Verhalten). Da beide Komponenten riesige
 * Client-Komponenten sind und sich nicht isoliert rendern lassen, prüfen wir –
 * wie in `exportBarPin.test.ts` – direkt den Quelltext auf die entscheidenden
 * Muster. Die eigentliche Logik (Normalisieren, Verschieben, Ausblenden,
 * Comparator) ist in `tableColumnConfig.test.ts` abgedeckt.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const queueSource = readFileSync(join(__dirname, '../components/DictationQueue.tsx'), 'utf-8');
const archiveSource = readFileSync(join(__dirname, '../components/ArchiveView.tsx'), 'utf-8');

describe('Warteschlange: konfigurierbare Header', () => {
  it('nutzt die gemeinsame Column-Config-Komponente', () => {
    expect(queueSource).toContain("from './ConfigurableTableHeader'");
    // Nutzerspezifischer Schluessel (Username im Key) + Migration des alten browserweiten Keys
    expect(queueSource).toMatch(/useColumnConfig\(\s*`schreibdienst:offline-queue-columns:\$\{username\}`/);
    expect(queueSource).toContain("'schreibdienst:offline-queue-columns'");
  });

  it('rendert Header aus der Spalten-Konfiguration (nicht statisch)', () => {
    expect(queueSource).toMatch(/columnConfig\.columns\.map\(col => \(\s*<ConfigurableTh/);
    // Die alten statischen Daten-Spaltenköpfe dürfen nicht mehr existieren
    expect(queueSource).not.toContain('>Auftrag</th>');
    expect(queueSource).not.toContain('>Bemerkung</th>');
  });

  it('rendert Zeilenzellen aus derselben Konfiguration', () => {
    expect(queueSource).toMatch(/columnConfig\.columns\.map\(col => queueCellRenderers\[col\.id\]/);
  });

  it('bietet Klick-Sortierung mit Richtungsumschaltung', () => {
    expect(queueSource).toMatch(/handleHeaderSort/);
    // aria-sort sitzt in der gemeinsamen ConfigurableTh-Komponente
    const headerSource = readFileSync(join(__dirname, '../components/ConfigurableTableHeader.tsx'), 'utf-8');
    expect(headerSource).toMatch(/aria-sort/);
  });

  it('hat ein Spalten-Menü zum Ausblenden/Verschieben', () => {
    expect(queueSource).toMatch(/<ColumnSettingsMenu/);
  });
});

describe('Archiv: konfigurierbare Header', () => {
  it('nutzt die gemeinsame Column-Config-Komponente', () => {
    expect(archiveSource).toContain("from './ConfigurableTableHeader'");
    // Nutzerspezifischer Schluessel (Username im Key) + Migration des alten browserweiten Keys
    expect(archiveSource).toMatch(/useColumnConfig\(\s*`schreibdienst:offline-archive-columns:\$\{username\}`/);
    expect(archiveSource).toContain("'schreibdienst:offline-archive-columns'");
  });

  it('rendert Header aus der Spalten-Konfiguration (nicht statisch)', () => {
    expect(archiveSource).toMatch(/columnConfig\.columns\.map\(col => \(\s*<ConfigurableTh/);
    expect(archiveSource).not.toContain('>Auftragsnr.</th>');
    expect(archiveSource).not.toContain('>Score</th>');
  });

  it('rendert Zeilenzellen aus derselben Konfiguration', () => {
    expect(archiveSource).toMatch(/columnConfig\.columns\.map\(col => archiveCellRenderers\[col\.id\]/);
  });

  it('sortiert die Liste clientseitig nach Header-Klick', () => {
    expect(archiveSource).toMatch(/sortedDictations\.map/);
    expect(archiveSource).toMatch(/makeComparator\(accessor, sortDirection\)/);
  });

  it('hat ein Spalten-Menü zum Ausblenden/Verschieben', () => {
    expect(archiveSource).toMatch(/<ColumnSettingsMenu/);
  });
});
