/**
 * Ein Baustein (Vorlage) wird **immer** ans Textende gehängt, und danach steht
 * der Cursor am Ende.
 *
 * Fehlerbild aus der Praxis: „Die zweite diktierte Vorlage wurde am Anfang des
 * Textes eingefügt.“
 *
 * Warum das passieren konnte: Der Textlauf (`committedUtterancesRef`) hängt einen
 * Baustein mit `appendVoiceBlock` **hinten** an — die Anzeige im Feld fügte ihn
 * dagegen an der **gespeicherten Cursorposition** ein. Nach einem externen
 * Schreibvorgang fällt die DOM-Selection im Browser auf 0 zusammen; wird diese 0
 * gespeichert, setzt der nächste Baustein am Textanfang ein.
 *
 * Deshalb: Blöcke gehen über `appendBlockAtEnd` (Cursor wird bewusst übergangen),
 * und jeder Block-Schreibvorgang setzt den Caret anschließend ans Ende.
 */
import { appendBlockAtEnd, getDefaultSelection, insertTextAtSelection } from '../lib/textInsertion';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('appendBlockAtEnd (Verhalten, nicht Quelltext)', () => {
  it('hängt den Block ans Ende, auch wenn der Cursor mitten im Text steht', () => {
    const existing = 'Befund Teil eins. Befund Teil zwei.';
    // Ein übergebener Cursor wird bei dieser Funktion gar nicht erst beachtet.
    const result = appendBlockAtEnd(existing, 'Vorlage: Röntgen Thorax.');
    expect(result.text).toBe('Befund Teil eins. Befund Teil zwei. Vorlage: Röntgen Thorax.');
    expect(result.text.startsWith(existing)).toBe(true);
    expect(result.text.endsWith('Vorlage: Röntgen Thorax.')).toBe(true);
  });

  it('setzt den Cursor ans Textende', () => {
    const result = appendBlockAtEnd('Anfang.', 'Vorlage.');
    expect(result.selection.start).toBe(result.text.length);
    expect(result.selection.end).toBe(result.text.length);
    expect(result.selection.direction).toBe('none');
  });

  it('entspricht dem Anhängen an eine End-Selection (gleiche Trennregeln)', () => {
    const cases: Array<[string, string]> = [
      ['', 'Block'],
      ['Text ohne Leerzeichen', 'Block'],
      ['Text mit Leerzeichen ', 'Block'],
      ['Text mit Umbruch\n', 'Block'],
      ['Text', '\nBlock mit führendem Umbruch'],
      ['Text', '  Block mit führenden Leerzeichen'],
    ];
    for (const [existing, block] of cases) {
      const viaHelper = appendBlockAtEnd(existing, block);
      const viaSelection = insertTextAtSelection(existing, block, getDefaultSelection(existing));
      expect(viaHelper.text).toBe(viaSelection.text);
      expect(viaHelper.selection).toEqual(viaSelection.selection);
    }
  });

  it('bewahrt die Zeilenumbrüche des Blocks', () => {
    const result = appendBlockAtEnd('Befund.', 'Abschnitt A:\nSatz eins.\n\nAbschnitt B:');
    expect(result.text).toBe('Befund. Abschnitt A:\nSatz eins.\n\nAbschnitt B:');
  });

  it('lässt den leeren Block den Text unverändert', () => {
    const result = appendBlockAtEnd('Befund.', '');
    expect(result.text).toBe('Befund.');
  });

  it('hängt zwei Blöcke nacheinander in der gegebenen Reihenfolge an', () => {
    const first = appendBlockAtEnd('Basis.', 'Erster Block.');
    const second = appendBlockAtEnd(first.text, 'Zweiter Block.');
    expect(second.text).toBe('Basis. Erster Block. Zweiter Block.');
  });
});

describe('Die Baustein-Regel ist in den Einfüge-Pfad verdrahtet', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const combine = page.slice(
    page.indexOf('const combineTextForField = useCallback('),
    page.indexOf('useEffect(() => {\n    liveInjectEnabledRef.current = liveInjectEnabled;'),
  );
  const writeFormats = page.slice(
    page.indexOf('const setFieldTextWithFormats = useCallback('),
    page.indexOf('const getFieldTextValue = useCallback('),
  );
  const replace = page.slice(
    page.indexOf('const replaceTextAtEndOrInsertDelta = useCallback('),
    page.indexOf('const showPersistentCaret = '),
  );

  it('setzt jeden erkannten Baustein über appendBlockAtEnd ein', () => {
    expect(combine).not.toBe('');
    expect(combine).toContain('appendBlockAtEnd(existing, parsedFormatting.text)');
    // Nur für Bausteine – Diktat bleibt an der Cursorposition.
    expect(combine).toMatch(/const blockAtEnd = isTemplateInsert;/);
    expect(combine).toMatch(/blockAtEnd\s*\n?\s*\?\s*appendBlockAtEnd\(/);
  });

  it('nimmt den Cursor für Diktat weiterhin an der gespeicherten Position', () => {
    // Die Regel darf den normalen Diktat-Pfad nicht mit umstellen.
    expect(combine).toContain('insertTextAtSelection(existing, parsedFormatting.text, selection)');
  });

  it('setzt den Cursor nach jedem Block-Schreibvorgang ans Textende', () => {
    expect(writeFormats).not.toBe('');
    expect(writeFormats).toContain(
      "setStoredSelection(field, getDefaultSelection(nextText), 'setFieldTextWithFormats:Ende', nextText.length)",
    );
  });

  it('setzt ihn auch beim Vollschreiben im Direkt-Diktat', () => {
    // Dieser Zweig ersetzt den ganzen Feldinhalt; der Browser setzt den Caret
    // dabei auf 0, wenn wir ihn nicht selbst ans Ende stellen.
    expect(replace).toContain(
      "setStoredSelection(field, getDefaultSelection(fullText), 'replaceTextAtEndOrInsertDelta:liveInject', fullText.length)",
    );
  });

  it('meldet im Protokoll, wenn ein Baustein den Cursor überstimmt', () => {
    // Sonst sieht man im Log nur einen Einfügepunkt, der nicht benutzt wurde.
    expect(combine).toContain('Einfügepunkt für Baustein auf Textende korrigiert');
  });
});

describe('Der Editor lässt keine 0-Selection zurück', () => {
  const editor = readFileSync(join(__dirname, '../components/RichTextDictationEditor.tsx'), 'utf-8');
  const sync = editor.slice(
    editor.indexOf('function ExternalStateSyncPlugin('),
    editor.indexOf('function EnterKeyPlugin()'),
  );

  it('stellt die Selection auch wieder her, wenn sie (noch) dem Editor gehört', () => {
    // Nach einem Rewrite kollabiert die DOM-Selection auf 0. Ist der Editor
    // editierbar und nicht fokussiert, wurde bisher NICHT restauriert — die
    // 0-Selection blieb stehen und wurde beim nächsten Klick als Einfügepunkt
    // übernommen. Genau so landete ein zweiter Baustein am Textanfang.
    expect(sync).toContain('const selectionInsideEditor = Boolean(');
    expect(sync).toContain('rootElement.contains(currentSelection.getRangeAt(0).startContainer)');
    expect(sync).toContain('if (stillHasFocus || !editor.isEditable() || selectionInsideEditor) {');
  });

  it('fasst die Selection eines anderen Feldes nicht an', () => {
    // `contains` ist nur wahr, wenn die Selection im eigenen Baum liegt.
    expect(sync).toMatch(/rootElement\.contains\(/);
  });
});

/**
 * Sprachbefehl „Vorlage …“ bei **nicht-leerem** Feld: Der Baustein wird als
 * eigener Block angehängt (der vorhandene Text bleibt als Freitext-Block davor).
 * Ist das Feld leer, wird er wie bisher einfach eingesetzt — dann gibt es nichts,
 * wovon er getrennt werden müsste.
 */
describe('Sprachbefehl hängt die Vorlage als eigenen Block an', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const commit = page.slice(
    page.indexOf('const commitVoiceTemplate = useCallback('),
    page.indexOf('/** Werte-Karte während des Füll-Modus'),
  );
  const openBlock = page.slice(
    page.indexOf('const openBausteinAsBlock = useCallback('),
    page.indexOf('const insertTemplateIntoField = useCallback('),
  );

  it('entscheidet am Feldinhalt: leer = normal einsetzen', () => {
    expect(commit).toContain("const templateFieldText = template");
    expect(commit).toContain('textValueRefs.current[fieldToStateKey(template.field)]');
    expect(commit).toMatch(/const appendAsBlock =\s*Boolean\(template\)[\s\S]*?templateFieldText\.trim\(\)\.length > 0;/);
    // Leeres Feld → Texteinsatz wie bisher, kein Block.
    expect(commit).toContain('if (isMultiBlock || appendAsBlock) {');
  });

  it('lässt die LLM-Einarbeitung auch im Block-Pfad laufen', () => {
    // Ohne Eingabefelder werden die Angaben erst per LLM eingebaut. Der Auftrag
    // muss deshalb auch als Block gequeued werden (`asBlock`) und in den Block
    // zurückschreiben — sonst bleiben die Werte in Klammern stehen.
    expect(commit).toContain('asBlock: appendAsBlock');
    expect(commit).toMatch(/command\.needsIntegration && \(usePlainField \|\| appendAsBlock\)/);
    expect(commit).toContain('keepExistingText: appendAsBlock');
  });

  it('stellt den vorhandenen Text als Freitext-Block davor', () => {
    expect(openBlock).toContain('keepExistingText === true');
    expect(openBlock).toContain('existingText.trim().length > 0');
    expect(openBlock).toContain('createFreitextBlock(field, existingText, cloneRichTextRanges(getFieldRichTextFormats(field)))');
    // Baustein steht **hinter** dem Freitext-Block.
    expect(openBlock).toMatch(/\[\s*createFreitextBlock\(/);
    expect(commit).toContain('keepExistingText: appendAsBlock');
  });

  it('schreibt den Text dann nicht zusätzlich in das flache Feld', () => {
    // Sonst stünde die Vorlage zweimal da (Block + Textstrom).
    expect(commit).toContain("const usePlainField =\n      !appendAsBlock");
    expect(commit).toContain('return \'\';');
  });
});

/**
 * Nach „fertig“ soll direkt ein leerer Freitext-Block offen sein.
 *
 * Problem vorher: Der Baustein-Block blieb aktiv. Weiteres Diktat lief damit über
 * `processBlockDictation` **per LLM in die Vorlage** statt als normaler Text
 * daneben. Der leere Block direkt dahinter nimmt den Freitext auf.
 */
describe('Leerer Freitext-Block nach „fertig“', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const helper = page.slice(
    page.indexOf('const openEmptyFreetextBlock = useCallback('),
    page.indexOf('const openBausteinAsBlock = useCallback('),
  );
  const commit = page.slice(
    page.indexOf('const commitVoiceTemplate = useCallback('),
    page.indexOf('/** Werte-Karte während des Füll-Modus'),
  );
  const finish = page.slice(
    page.indexOf('const finishBaustein = useCallback('),
    page.indexOf('// Drainiert fertige Ergebnisse'),
  );

  it('schaltet ohne Block-Modus um und übernimmt den vorhandenen Feldtext', () => {
    // Erste Vorlage in ein leeres Feld → reiner Textstrom. Nach „fertig“ muss
    // trotzdem ein Block entstehen: vorhandener Text als Freitext-Block, dahinter
    // der leere Block. Vorher passierte hier gar nichts.
    expect(helper).toContain('if (!showMultiBausteinModeRef.current) {');
    // Der eingesetzte Text wird als **Baustein-Block** übernommen, damit er
    // seinen Vorlagenbezug behält (`splitJustInsertedBaustein`).
    expect(helper).toContain('splitJustInsertedBaustein(');
    expect(helper).toContain('showMultiBausteinModeRef.current = true;');
    expect(helper).toContain('setShowMultiBausteinMode(true);');
    // Ohne Text gibt es nichts zu übernehmen — die Entscheidung liegt jetzt in
    // `lib/emptyBlockAfterInsert.ts` (dort auch der Fall „Text noch
    // zurückgehalten“, der hier früher stillschweigend nichts tat).
    expect(helper).toContain('decideEmptyBlock({');
    expect(helper).toContain("if (decision === 'skip') return;");
    expect(helper).toContain("if (decision === 'wait') {");
  });

  it('läuft verzögert, damit der Text des abgeschlossenen Bausteins schon im Feld steht', () => {
    // Der Aufruf passiert mitten im Commit-Durchlauf. Sofort ausgeführt würde
    // der vorhandene Text fehlen bzw. doppelt geschrieben.
    expect(helper).toContain('window.setTimeout(() => {');
    expect(helper).toContain('}, 0);');
  });

  it('hängt den leeren Block direkt hinter den aktiven Block', () => {
    expect(helper).toContain("createFreitextBlock(targetField, '')");
    expect(helper).toContain('const insertAt = activeIndex >= 0 ? activeIndex + 1 : blocks.length;');
    expect(helper).toContain('[...blocks.slice(0, insertAt), newBlock, ...blocks.slice(insertAt)]');
  });

  it('aktiviert ihn sofort und leert den Feld-State (er trägt nur den aktiven Block)', () => {
    expect(helper).toContain('editorBlocksByFieldRef.current = {');
    expect(helper).toContain('activeBlockIdRef.current = newBlock.id;');
    expect(helper).toContain("setFieldTextWithFormats(targetField, '', []);");
  });

  it('erzeugt bei mehrfachem Abschluss keine Block-Kette', () => {
    // Ist der aktive Block schon ein leerer Freitext-Block, passiert nichts.
    expect(helper).toContain("activeBlock.type === 'freitext' && !activeBlock.currentText.trim()");
  });

  it('läuft in beiden Abschluss-Zweigen von commitVoiceTemplate', () => {
    const calls = commit.match(/openEmptyFreetextBlock\(template\.field\)/g) ?? [];
    expect(calls).toHaveLength(2);
    expect(commit).toContain('openEmptyFreetextBlock]');
  });

  it('läuft auch beim sprechbefehl-unabhängigen „fertig“ (finishBaustein)', () => {
    const calls = finish.match(/openEmptyFreetextBlock\(/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });
});

/**
 * Regression 19.10.2026: Im neuen Freitext-Block überschrieb jeder weitere Satz
 * den bestehenden Text — am Ende stand nur der letzte Satz darin.
 *
 * Ursache: Der Freitext-Zweig schrieb `fullText` (den gesamten Sitzungstext) als
 * Blockinhalt. Richtig ist, nur das **Delta** dieses Durchlaufs anzuhängen.
 */
describe('Diktat in einen Freitext-Block wird angehängt', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const drain = page.slice(
    page.indexOf('const drainVadCommitQueue = useCallback'),
    page.indexOf('// VAD Utterance Handler'),
  );

  it('berechnet das Delta statt den Block zu ersetzen', () => {
    expect(drain).toContain("const delta = getIncrementalTranscript(previousCommittedText, fullText);");
    expect(drain).toContain('const nextText = appendVoiceBlock(blockText, delta);');
    // Der frühere Voll-Ersatz darf nicht mehr vorkommen.
    expect(drain).not.toContain('{ ...b, currentText: fullText }');
  });

  it('zieht Ref und Feld-State mit', () => {
    expect(drain).toContain('editorBlocksByFieldRef.current = {');
    expect(drain).toContain('setFieldTextWithFormats(field, nextText, nextFormats);');
  });

  it('sammelt nur bei laufender Einarbeitung (offener Baustein oder gewählter Abschnitt)', () => {
    // Früher entschied hier `type === 'baustein'` — damit blieb ein nach „fertig“
    // abgeschlossener Baustein für immer Modellziel (gemeldet 26.10.2026).
    // Jetzt entscheidet dieselbe Regel wie bei der Anzeige.
    expect(drain).toContain('if (activeBlock && blockReceivesIntegration(activeBlock)) {');
    expect(drain).not.toContain("if (activeBlock?.type === 'baustein') {");
    expect(drain).toContain('templateAudioBufferRef.current = committed[0] ||');
  });
});
