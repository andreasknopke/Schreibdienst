/**
 * Tests für die **Abschnitts-Marker** einer Briefvorlage (`lib/templateSections`).
 *
 * Ein Marker ist eine Zeile, die **nur** aus dem Namen und einem Doppelpunkt
 * besteht (`Anamnese:`). Das ist die einzige Quelle für die Gliederung einer
 * Briefvorlage (siehe `docs/adr/0001-abschnitte-als-marker.md`).
 *
 * Die Regel ist **nicht neu**: Sie steht seit jeher in `lib/exportPdf.ts` und
 * `lib/formatMedical.ts` (dort identisch) und entscheidet beim PDF-/Word-Export,
 * was als Überschrift formatiert wird. Sie wird hier nur an eine Stelle geholt —
 * eine Regel, nicht drei.
 */
import { isSectionMarkerLine, parseSectionMarkers } from '@/lib/templateSections';

describe('isSectionMarkerLine', () => {
  it('erkennt eine Zeile, die nur aus Name und Doppelpunkt besteht', () => {
    expect(isSectionMarkerLine('Anamnese:')).toBe('Anamnese');
    expect(isSectionMarkerLine('Befund:')).toBe('Befund');
    expect(isSectionMarkerLine('Testergebnisse:')).toBe('Testergebnisse');
  });

  it('erkennt auch mehrteilige Namen', () => {
    expect(isSectionMarkerLine('Klinischer Befund:')).toBe('Klinischer Befund');
  });

  it('toleriert Leerraum um den Namen', () => {
    expect(isSectionMarkerLine('Anamnese:   ')).toBe('Anamnese');
    // Der Name wird getrimmt — er dient als Schlüssel, `Anamnese` muss
    // `Anamnese` treffen (einziger Unterschied zu den alten Export-Kopien).
    expect(isSectionMarkerLine('Anamnese :')).toBe('Anamnese');
  });

  it('erkennt KEINEN Marker, wenn Inhalt hinter dem Doppelpunkt steht', () => {
    // Der wichtigste Fall: echter Brieftext darf keinen Scheinabschnitt erzeugen.
    expect(isSectionMarkerLine('Diagnose: Gonarthrose')).toBeNull();
    expect(isSectionMarkerLine('Anamnese: Der Patient berichtet')).toBeNull();
  });

  it('erkennt KEINEN Marker mitten im Satz', () => {
    expect(isSectionMarkerLine('Der Befund: ist unauffällig')).toBeNull();
  });

  it('erkennt KEINEN Marker ohne Doppelpunkt', () => {
    expect(isSectionMarkerLine('Anamnese')).toBeNull();
  });

  it('verlangt einen Großbuchstaben am Anfang', () => {
    // Gleiche Regel wie beim Export — dort wird daraus eine Überschrift.
    expect(isSectionMarkerLine('anamnese:')).toBeNull();
  });

  it('verlangt mindestens drei Zeichen für den Namen', () => {
    expect(isSectionMarkerLine('AB:')).toBeNull();
    expect(isSectionMarkerLine('ABC:')).toBe('ABC');
  });

  it('erkennt KEINEN Marker mit führendem Leerzeichen (bekannte Grenze)', () => {
    // Bewusst festgehalten: Die Regel ist aus dem Export übernommen und dort
    // ebenfalls so streng. Beim Einlesen von PDFs (S7) kann Einrückung
    // vorkommen — dann muss diese Grenze bewusst geöffnet werden, nicht zufällig.
    expect(isSectionMarkerLine('  Anamnese:')).toBeNull();
  });
});

describe('parseSectionMarkers', () => {
  it('liefert eine leere Liste ohne Marker', () => {
    expect(parseSectionMarkers('')).toEqual([]);
    expect(parseSectionMarkers('Ein Brief ohne Gliederung.')).toEqual([]);
    expect(parseSectionMarkers('Diagnose: Gonarthrose\nBefund: unauffällig')).toEqual([]);
  });

  it('liest Marker in der Reihenfolge des Texts', () => {
    const content = ['Anamnese:', 'Der Patient berichtet.', '', 'Befund:', 'Unauffällig.'].join('\n');
    expect(parseSectionMarkers(content).map((s) => s.name)).toEqual(['Anamnese', 'Befund']);
  });

  it('benennt den Bereich jedes Abschnitts korrekt', () => {
    const content = ['Anamnese:', 'Der Patient berichtet.', '', 'Befund:', 'Unauffällig.'].join('\n');
    const [anamnese, befund] = parseSectionMarkers(content);
    // Der Inhalt reicht von der Zeile nach dem Marker bis zum **Anfang** des
    // nächsten Markers — die Leerzeile davor gehört also noch dazu. Das ist
    // Absicht: Eingefügt wird an `bodyEnd`, also direkt vor den nächsten Marker.
    expect(content.slice(anamnese.bodyStart, anamnese.bodyEnd)).toBe('Der Patient berichtet.\n\n');
    expect(content.slice(befund.bodyStart, befund.bodyEnd)).toBe('Unauffällig.');
  });

  it('zeigt auf den Anfang der Markerzeile', () => {
    const content = 'Vorlauf\nAnamnese:\nText';
    const [section] = parseSectionMarkers(content);
    expect(content.slice(section.markerStart, section.markerStart + 'Anamnese:'.length)).toBe('Anamnese:');
  });

  it('lässt Text vor dem ersten Marker außen vor', () => {
    // Ein Vorlauf ohne Abschnitt ist kein Abschnitt — Sätze ohne Abschnitt
    // kommen ans Ende der Vorlage (ADR 0003).
    const content = 'Briefkopf\n\nAnamnese:\nText';
    const sections = parseSectionMarkers(content);
    expect(sections).toHaveLength(1);
    expect(sections[0].name).toBe('Anamnese');
    expect(sections[0].markerStart).toBe(content.indexOf('Anamnese:'));
  });

  it('endet mit dem letzten Abschnitt am Textende', () => {
    const content = 'Anamnese:\nText';
    const [section] = parseSectionMarkers(content);
    expect(section.bodyEnd).toBe(content.length);
    expect(content.slice(section.bodyStart, section.bodyEnd)).toBe('Text');
  });

  it('behandelt einen leeren Abschnitt', () => {
    const content = 'Anamnese:\nBefund:\nText';
    const [anamnese, befund] = parseSectionMarkers(content);
    expect(content.slice(anamnese.bodyStart, anamnese.bodyEnd)).toBe('');
    expect(content.slice(befund.bodyStart, befund.bodyEnd)).toBe('Text');
  });

  it('überlebt Windows-Zeilenenden', () => {
    const content = 'Anamnese:\r\nText\r\n\r\nBefund:\r\nUnauffällig.';
    const sections = parseSectionMarkers(content);
    expect(sections.map((s) => s.name)).toEqual(['Anamnese', 'Befund']);
    expect(content.slice(sections[1].bodyStart, sections[1].bodyEnd)).toBe('Unauffällig.');
  });

  it('nimmt doppelte Namen hin, statt sie zu verschlucken', () => {
    // Ein Eingabefehler — gemeldet wird er in der Oberfläche, nicht hier.
    const content = 'Befund:\nA\nBefund:\nB';
    expect(parseSectionMarkers(content).map((s) => s.name)).toEqual(['Befund', 'Befund']);
  });

  it('berührt Optionsklammern und Eingabefelder nicht', () => {
    const content = 'Befund:\nSchwellung [links/rechts]. [Wert]';
    const sections = parseSectionMarkers(content);
    expect(sections.map((s) => s.name)).toEqual(['Befund']);
    expect(content.slice(sections[0].bodyStart, sections[0].bodyEnd)).toBe(
      'Schwellung [links/rechts]. [Wert]',
    );
  });
});
