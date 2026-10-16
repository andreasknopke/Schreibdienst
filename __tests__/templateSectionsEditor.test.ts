/**
 * Verdrahtungstest: Abschnitt am Satz (S3).
 *
 * Die reine Logik ist in `templateOptionalSentences.test.ts` abgedeckt. Hier wird
 * geprüft, dass die **Aufrufstellen** den Abschnitt tatsächlich anbieten und die
 * Marker aus dem **jeweiligen** Vorlagentext lesen — und nicht aus irgendeinem.
 *
 * Warum das eine eigene Prüfung verdient: `getSectionOptions` ist bewusst eine
 * Funktion und kein Array. Wäre sie als Wert übergeben, würde sie beim Öffnen
 * einmal ausgewertet und bliebe stehen; eine spätere Zeile wäre nicht mehr zu
 * finden. Genau dieser Fehler ist still — der Editor sähe richtig aus.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const manager = readFileSync(join(__dirname, '../components/TemplatesManager.tsx'), 'utf-8');

/** Alle Aufrufe des Editors in einer Datei. */
function editorCalls(source: string): string[] {
  const calls: string[] = [];
  const pattern = /<OptionalSentencesEditor[\s\S]*?\/>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) calls.push(match[0]);
  return calls;
}

describe('Abschnitt im Editor anbieten', () => {
  it('verdrahtet jede Aufrufstelle mit den Abschnitten des eigenen Textes', () => {
    // page.tsx: Dialog „Neuen Baustein anlegen“ (neuer Inhalt)
    // TemplatesManager: Anlegen-Formular und Bearbeiten-Formular
    const calls = [...editorCalls(page), ...editorCalls(manager)];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) {
      expect(call).toContain('getSectionOptions=');
      expect(call).toContain('sectionExists=');
    }
  });

  it('liest die Marker aus dem passenden Inhalt, nicht aus einem fremden', () => {
    const calls = editorCalls(manager);
    // Anlegen-Formular → `content`, Bearbeiten-Formular → `editContent`.
    const quellen = calls.map((call) => (call.match(/parseSectionMarkers\((\w+)\)/) ?? [])[1]);
    expect(quellen).toContain('content');
    expect(quellen).toContain('editContent');
    expect(editorCalls(page)[0]).toContain('parseSectionMarkers(newTemplateContent)');
  });

  it('übergibt eine Funktion, damit die Vorschläge frisch gelesen werden', () => {
    // Als Wert einmal ausgewertet würde eine später hinzugefügte Markerzeile
    // nie gefunden — und das sähe man dem Editor nicht an.
    for (const call of [...editorCalls(page), ...editorCalls(manager)]) {
      expect(call).toMatch(/getSectionOptions=\{\(\) =>/);
      expect(call).toMatch(/sectionExists=\{\(name\) =>/);
    }
  });
});

describe('OptionalSentencesEditor', () => {
  const editor = readFileSync(
    join(__dirname, '../components/OptionalSentencesEditor.tsx'),
    'utf-8',
  );

  it('zeigt das Abschnittsfeld nur, wenn der Aufrufer die Marker kennt', () => {
    // Ohne Markerliste wäre jede Zeile um ein nutzloses Feld länger.
    expect(editor).toMatch(/\{getSectionOptions && \(/);
  });

  it('meldet einen Abschnitt, den es im Text nicht gibt', () => {
    expect(editor).toContain('Abschnitt fehlt');
    expect(editor).toMatch(/sectionExists && !sectionExists\(entry\.section\)/);
  });

  it('schreibt das Feld als `section` in den Satz', () => {
    expect(editor).toMatch(/patchEntry\(value, index, \{ section: event\.target\.value \|\| undefined \}\)/);
  });

  it('bietet eine Vorschlagsliste über `datalist`', () => {
    expect(editor).toContain('<datalist id={sectionListId}>');
    expect(editor).toContain('list={sectionListId}');
  });

  it('liest die Abschnitte nicht bei jeder Textänderung neu', () => {
    // Sonst flackert das Auswahlfeld, während der Autor tippt ("Anamnese:" ist
    // erst beim letzten Buchstaben ein Marker). Neu gelesen wird auf Klick.
    expect(editor).toMatch(/useState<string\[\]>\(\(\) => getSectionOptions\?\.\(\) \?\? \[\]\)/);
    expect(editor).toContain('setSectionList(getSectionOptions())');
    expect(editor).toContain('↻ Abschnitte');
  });

  it('zeigt die Abschnitts-Überschrift in der Vorschau', () => {
    expect(editor).toContain('showSections={Boolean(getSectionOptions)}');
  });
});

describe('OptionalSentenceList', () => {
  const list = readFileSync(
    join(__dirname, '../components/OptionalSentenceList.tsx'),
    'utf-8',
  );

  it('setzt die Überschrift nur bei Wechsel des Abschnitts', () => {
    // Sonst stünde der Abschnittsname in jeder Zeile.
    expect(list).toContain('const previous = index > 0 ? items[index - 1].section : undefined');
    expect(list).toContain('item.section !== previous');
  });

  it('zeigt die Überschrift nur, wenn ausdrücklich gewünscht', () => {
    expect(list).toMatch(/showSections = false/);
    expect(list).toContain('showSections && item.section !== previous');
  });
});
