/**
 * Ein Ergebnis muss dort ankommen, wo der Arzt es sieht (gemeldet 28.10.2026).
 *
 * Fehlerbild: Ein Aktions-Knopf mit „immer übernehmen“ tat nichts, während
 * „immer fragen“ (Dialog erscheint) und „immer kopieren“ (Zwischenablage)
 * unauffällig funktionierten.
 *
 * Ursache: Das Ergebnis wurde nur in den **Feld-State** geschrieben. Im
 * Mehr-Baustein-Modus zeigt der Editor aber die Blöcke — der Feld-State führt
 * dort nur den aktiven Block. Die Änderung blieb unsichtbar. Derselbe Fehler
 * steckte zuvor schon im KI-Chat (Bereich „Abschnitt“).
 *
 * Deshalb gibt es jetzt **eine** Regel für „ganzes Feld durch Ergebnis
 * ersetzen“ (`writeWholeFieldResult`), die beide Aufrufer benutzen.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

/** Der Rumpf einer `const x = useCallback(` … bis zur nächsten Deklaration. */
function callbackBody(name: string, nextMarker: string): string {
  const start = page.indexOf(`const ${name} = useCallback(`);
  const end = page.indexOf(nextMarker, start);
  return start === -1 || end === -1 ? '' : page.slice(start, end);
}

describe('writeWholeFieldResult', () => {
  const body = callbackBody('writeWholeFieldResult', 'const writeAiEditResult');

  it('existiert als eine gemeinsame Regel', () => {
    expect(body).not.toBe('');
  });

  it('ersetzt die Blöcke durch einen Freitext-Block', () => {
    expect(body).toContain('createFreitextBlock(field, nextText, nextFormats)');
    expect(body).toContain('[field]: [newBlock]');
  });

  it('macht den neuen Block aktiv', () => {
    expect(body).toContain('activeBlockIdRef.current = newBlock.id;');
    expect(body).toContain('setActiveBlockId(newBlock.id);');
  });

  it('führt den Feld-State nach', () => {
    // Der Einzel-Modus zeigt `value`, der Mehr-Baustein-Modus den Block — beide
    // müssen denselben Text tragen.
    expect(body).toContain('setFieldTextWithFormats(field, nextText, nextFormats)');
  });
});

describe('KI-Chat benutzt die Regel', () => {
  const body = callbackBody('writeAiEditResult', 'const resolveAiEditTarget');

  it('schreibt Textfeld und Brief über writeWholeFieldResult', () => {
    expect(body).toContain('writeWholeFieldResult(field, nextText, nextFormats)');
  });

  it('lässt den Abschnitt-Fall beim Block', () => {
    // „Abschnitt“ bearbeitet genau einen Block; die anderen bleiben stehen.
    expect(body).toContain('block.id === target.blockId');
  });
});

describe('Aktions-Knöpfe benutzen die Regel', () => {
  const body = callbackBody('applyCustomActionResult', 'const handleCustomActionResult');

  it('schreibt im Mehr-Baustein-Modus über writeWholeFieldResult', () => {
    // Das war der Fehler: Nur der Feld-State wurde geschrieben.
    expect(body).toContain('showMultiBausteinModeRef.current');
    expect(body).toContain('writeWholeFieldResult(field, result, nextFormats)');
  });

  it('nimmt den sichtbaren Text als Grundlage der Formate', () => {
    // Im Mehr-Baustein-Modus führt der Feld-State nur den aktiven Block.
    expect(body).toContain('blocks.map((block) => block.currentText)');
    expect(body).toContain('remapRichTextRanges(');
  });

  it('bleibt im Einzelfeld beim Feld-State', () => {
    // Dort **ist** der Feld-State der sichtbare Text; ein Block-Umbau wäre
    // unnötig und würde den Vorlagenbezug ohne Grund verlieren.
    expect(body).toContain('if (!showMultiBausteinModeRef.current || blocks.length === 0) {');
    expect(body).toContain('setTranscript(result);');
  });

  it('setzt das Ziel-Feld aktiv', () => {
    // Ein Feld-Knopf schreibt in sein Feld — die Anzeige muss dorthin folgen,
    // sonst sieht der Arzt das Ergebnis an der falschen Stelle.
    const helper = callbackBody('writeWholeFieldResult', 'const writeAiEditResult');
    expect(helper).toContain('activeFieldRef.current = field;');
    expect(helper).toContain('setActiveField(field);');
  });
});
