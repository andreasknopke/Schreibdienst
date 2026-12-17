/**
 * Regressionstest: vertikales Scrollen der Diktattabelle in der Archivansicht.
 *
 * Das Offline-Layout ist höhenbeschränkt (app/offline/page.tsx:
 * h-[calc(100vh-170px)] … overflow-hidden). Die Kartentabelle der
 * Warteschlange hat dafür einen internen Scrollcontainer
 * (flex-1 overflow-auto), das Archiv hatte nur overflow-x-auto — Zeilen
 * unterhalb der Viewport-Kante waren per overflow-hidden abgeschnitten und
 * nicht erreichbar. Da beide Komponenten riesige Client-Komponenten sind und
 * sich nicht isoliert rendern lassen, prüfen wir – wie in
 * configurableTableHeaders.test.ts – direkt den Quelltext auf die
 * entscheidenden Muster.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const archiveSource = readFileSync(join(__dirname, '../components/ArchiveView.tsx'), 'utf-8');
const queueSource = readFileSync(join(__dirname, '../components/DictationQueue.tsx'), 'utf-8');

describe('Archiv: Diktattabelle ist vertikal scrollbar', () => {
  it('Wurzel-Element nimmt an der höhenbeschränkten Flex-Spalte teil', () => {
    // Ohne flex-1/min-h-0 würde die Karte über das overflow-hidden
    // überstehende Offline-Layout hinauswachsen und nicht scrollen können.
    expect(archiveSource).toMatch(/<div className="flex flex-1 flex-col min-h-0 space-y-4">/);
  });

  it('Ergebnis-Karte wird constrainiert und hat einen vertikalen Scrollcontainer', () => {
    expect(archiveSource).toMatch(/<div className="card overflow-hidden flex-1 flex flex-col min-h-0">/);
    expect(archiveSource).toMatch(/<div className="flex-1 overflow-auto">/);
    // Der alte rein horizontale Wrapper darf nicht mehr existieren
    expect(archiveSource).not.toContain('className="overflow-x-auto"');
  });

  it('Kopfzeile bleibt beim Scrollen sichtbar (sticky wie in der Warteschlange)', () => {
    expect(archiveSource).toMatch(/<thead className="sticky top-0 z-10 bg-gray-50/);
  });

  it('nutzt dieselbe Scroll-Verdrahtung wie die Warteschlange (Referenz)', () => {
    // Referenz: die in der Praxis funktionierende Variante
    expect(queueSource).toMatch(/<div className="card overflow-hidden flex-1 flex flex-col min-h-0">/);
    expect(queueSource).toMatch(/<div className="flex-1 overflow-auto">/);
  });
});
