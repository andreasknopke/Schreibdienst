/**
 * Verdrahtungstest für die **eine** Anzeige des Protokolls **Nicht eingebaut**
 * (Ticket 06).
 *
 * Vorher stand die Anzeige an drei Stellen, eine davon nur im Befund-Modus, und
 * man musste scrollen. Geprüft wird: genau eine Komponente, an zwei Positionen
 * eingehängt, mit eigenem Positions-Schlüssel, unabhängig von Feld und Modus.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const panel = readFileSync(join(__dirname, '../components/UnusedLogPanel.tsx'), 'utf-8');
const card = readFileSync(join(__dirname, '../components/TemplateRecognitionCard.tsx'), 'utf-8');
const location = readFileSync(join(__dirname, '../lib/unusedLogLocation.ts'), 'utf-8');

describe('Nicht eingebaut: eine Anzeige', () => {
  it('rendert die Anzeige an genau zwei Stellen (zentral und seitlich)', () => {
    // Zwei Einhänge-Punkte, aber nur einer ist je eingehängt — deshalb „eine
    // Anzeige“ und nicht zwei gleichzeitig sichtbare Kästchen.
    const uses = page.match(/<UnusedLogPanel/g) ?? [];
    expect(uses).toHaveLength(2);
    expect(page).toContain("unusedLocation === 'center'");
    expect(page).toContain("unusedLocation === 'side'");
  });

  it('hat die alten Stellen entfernt — auch in der Vorschaukarte', () => {
    // Die Karte hatte einen dritten Ort. Ohne diese Prüfung bliebe er bei einer
    // Umbenennung unbemerkt bestehen.
    expect(card).not.toContain('Nicht eingebaut:');
    expect(page).not.toMatch(/value=\{templateUnusedText\}/);
  });

  it('steht außerhalb des Befund-Zweigs und ist angepinnt', () => {
    // Der zentrale Einhänge-Punkt darf nicht im `mode === 'befund'`-Zweig liegen,
    // sonst verschwindet das Protokoll im Arztbrief-Modus — genau die alte
    // Bindung, nur an anderer Stelle.
    const panelIndex = page.indexOf("unusedLocation === 'center' && (");
    const exportBar = page.indexOf('{/* Exportieren-Leiste:');
    const befundBranch = page.indexOf("{/* Befund-Modus: Drei separate Felder */}");

    expect(panelIndex).toBeGreaterThan(0);
    expect(befundBranch).toBeGreaterThan(0);
    expect(exportBar).toBeGreaterThan(befundBranch);
    // Hinter dem Befund-Zweig: Der Zweig endet vor der Export-Leiste.
    expect(panelIndex).toBeGreaterThan(befundBranch);
    expect(panelIndex).toBeLessThan(exportBar);

    // Angepinnt, damit ein langer Text das Protokoll nicht wegschiebt.
    const after = page.slice(panelIndex, panelIndex + 400);
    expect(after).toContain('sticky bottom-0');
  });

  it('nutzt einen eigenen Positions-Schlüssel, getrennt von der Baustein-Karte', () => {
    expect(location).toContain("'schreibdienst:unused-location'");
    // Der **Schlüssel** ist ein anderer; der fremde Name darf nur im Kommentar
    // als Abgrenzung vorkommen.
    expect(location).not.toContain("STORAGE_KEY = 'schreibdienst:baustein-preview-location'");
    expect(page).toContain('getUnusedLocation');
    expect(page).toContain('setUnusedLocation');
  });

  it('leert nur über den Schließen-Knopf', () => {
    // Der Knopf lebt in der Anzeige und ruft den Aufrufer; ohne `onClear` wäre er
    // wirkungslos.
    expect(panel).toMatch(/onClick=\{onClear\}/);
    expect(panel).toContain('✕');
    expect(page.match(/onClear=\{clearLifecycleLog\}/g) ?? []).toHaveLength(2);
  });

  it('ist bei fehlendem Inhalt nicht im Baum', () => {
    expect(panel).toMatch(/if \(!text\.trim\(\)\) return null;/);
  });

  it('vermeidet Prozent-Höhen gegen eine flex-berechnete Elternhöhe', () => {
    // Repo-Regel: `vh`/`calc` oder reine Flex-Aufteilung.
    expect(panel).toContain('max-h-[30vh]');
    expect(panel).not.toMatch(/max-h-\[?\d+%\]?/);
  });

  it('verknüpft die Beschriftung mit dem Feld', () => {
    expect(panel).toContain('htmlFor="nicht-eingebaut-log"');
    expect(panel).toContain('id="nicht-eingebaut-log"');
  });
});
