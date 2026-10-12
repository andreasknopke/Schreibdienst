/**
 * Regressionstest für die anpinnbare Export-Leiste im Live-Diktat.
 *
 * Bei langen Texten lag die Export-Leiste (Direkt-Diktat/Kopieren/Word/PDF/
 * Drucken) ganz unten und musste mühsam erreicht werden. Sie ist jetzt
 * standardmäßig am unteren Rand angepinnt und über ein dezentes 📌-Symbol
 * optional ablösbar.
 *
 * Da die Leiste in `app/page.tsx` (riesige Client-Komponente) liegt und sich
 * nicht isoliert rendern lässt, prüfen wir – wie beim Layout-Test in
 * `controlBarLayout.test.ts` – direkt den Quelltext auf die entscheidenden
 * Muster.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

describe('Export-Leiste anpinnen', () => {
  it('pinnt die Leiste per Sticky-Klasse am unteren Rand', () => {
    expect(source).toContain("exportBarPinned ? 'sticky bottom-0 z-30 mt-4' : 'mt-4'");
  });

  it('merkt sich den Pin-Zustand pro Gerät', () => {
    expect(source).toContain("'schreibdienst:export-bar-pinned'");
  });

  it('hat einen dezenten Pin-Umschalter mit aria-pressed', () => {
    // aria-pressed koppelt den Zustand des Symbols an die Anpinnung.
    expect(source).toMatch(/onClick=\{toggleExportBarPinned\}/);
    expect(source).toMatch(/aria-pressed=\{exportBarPinned\}/);
    expect(source).toMatch(/Export-Leiste ablösen/);
    expect(source).toMatch(/Export-Leiste anpinnen/);
  });

  it('ist standardmäßig angepinnt', () => {
    expect(source).toMatch(/const \[exportBarPinned, setExportBarPinned\] = useState\(true\)/);
  });
});

describe('Mikrofon-Box und Diktat-Kopfzeile anpinnen', () => {
  it('pinnt die Mikrofon-Box fest am oberen Rand (nicht optional)', () => {
    expect(source).toMatch(/ref=\{micPanelRef\}/);
    expect(source).toContain('sticky top-0 z-40 -mx-3 bg-[rgb(var(--bg))] px-3 pb-1 pt-1');
  });

  it('misst die Höhe der Mikrofon-Box in eine CSS-Variable', () => {
    expect(source).toContain("'--mic-pin-h'");
    expect(source).toContain('new ResizeObserver(apply)');
  });

  it('klebt die Arztbrief-Kopfzeile direkt unter der Mikrofon-Box', () => {
    expect(source).toContain('sticky z-30 -mx-5 flex items-center justify-between');
    expect(source).toContain("top: 'var(--mic-pin-h, 0px)'");
    // Die angepinnte Kopfzeile trägt die Formatierungs-/Undo-Knöpfe.
    expect(source).toMatch(/\{renderRichTextToolbar\('transcript'\)\}/);
  });
});

describe('Befund-Modus: gemeinsame angepinnte Diktat-Zeile', () => {
  it('klebt die gemeinsame Diktat-Zeile (Undo/Redo/Löschen + Formatierung)', () => {
    expect(source).toContain('sticky z-30 -mx-3 flex items-center justify-between gap-2 bg-[rgb(var(--bg))]');
  });

  it('setzt Fett/Kursiv/Unterstrichen in die gemeinsame Zeile (für das aktive Feld)', () => {
    expect(source).toMatch(/\{renderRichTextToolbar\(activeField\)\}/);
  });

  it('zeigt die Formattoolbar NICHT mehr in den einzelnen Feldkopfzeilen', () => {
    expect(source).not.toMatch(/renderRichTextToolbar\('methodik'\)/);
    expect(source).not.toMatch(/renderRichTextToolbar\('befund'\)/);
    expect(source).not.toMatch(/renderRichTextToolbar\('beurteilung'\)/);
  });
});

/**
 * Beide Diktatzeilen tragen dieselben Symbole in derselben Reihenfolge,
 * rechtsbündig am Zeilenende: Wortzahl · optionale Feld-Aktionen ·
 * Fett/Kursiv/Unterstrichen · Undo/Redo/Löschen.
 */
describe('Diktatzeilen: Symbole rechtsbündig in fester Reihenfolge', () => {
  /** Prüft, dass die Bausteine ab `from` in genau dieser Reihenfolge stehen. */
  const expectOrder = (needles: string[], from: number) => {
    let cursor = from;
    needles.forEach((needle) => {
      const index = source.indexOf(needle, cursor);
      expect(index).toBeGreaterThanOrEqual(0);
      cursor = index + needle.length;
    });
  };

  const arztbriefRowStart = source.indexOf('Arztbrief-Modus: Ein einzelnes Feld');
  const befundRowStart = source.indexOf('Gemeinsame Diktat-Zeile');

  it('Arztbrief: Wortzahl, Feld-Aktionen, Formatierung, Undo/Redo/Löschen', () => {
    expectOrder(
      ['briefWordCount', 'scope="field"', "{renderRichTextToolbar('transcript')}", '{UndoRedoDeleteButtons}'],
      arztbriefRowStart,
    );
  });

  it('Befund: Wortzahl, Feld-Aktionen, Formatierung, Undo/Redo/Löschen', () => {
    expectOrder(
      ['activeFieldWordCount', 'scope="field"', '{renderRichTextToolbar(activeField)}', '{UndoRedoDeleteButtons}'],
      befundRowStart,
    );
  });

  it('stellt Undo/Redo/Löschen nicht mehr hinter das Diktat-Label', () => {
    expect(source).not.toMatch(/Diktat<\/label>\s*\{UndoRedoDeleteButtons\}/);
  });

  it('zählt die Wörter des Textes der Zeile', () => {
    expect(source).toContain('function countDictationWords');
    expect(source).toMatch(/const briefWordCount = countDictationWords\(transcript\)/);
    expect(source).toMatch(/const activeFieldWordCount = countDictationWords\(customActionText\)/);
  });
});
