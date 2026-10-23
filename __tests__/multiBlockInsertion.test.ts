/**
 * Verdrahtungstest: Ein neuer Baustein wird im Multi-Baustein-Modus als
 * **neuer EditorBlock** angehängt – egal ob per Klick oder per Sprachbefehl.
 *
 * Fehlerbild vorher: Stand ein Baustein (per „Anhängen“) unter einem anderen,
 * lief das Einfügen des nächsten Bausteins ins Leere. Der Klick-Pfad las den
 * flachen Feld-State (der dort nur den aktiven Block trägt) und zeigte einen
 * Merge-Dialog; der Sprach-Pfad mischte den Baustein in den flachen Textstrom,
 * der dann als Diktat in den aktiven Block einfloss.
 *
 * `app/page.tsx` lässt sich nicht isoliert rendern – geprüft wird der Quelltext
 * auf die entscheidende Verdrahtung (gleiches Muster wie
 * `activeTemplateOptionalSentences.test.ts`).
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

const openBausteinAsBlock = source.slice(
  source.indexOf('const openBausteinAsBlock = useCallback('),
  source.indexOf('const insertTemplateIntoField = useCallback('),
);

const handleTemplateSelection = source.slice(
  source.indexOf('const handleTemplateSelection = useCallback('),
  source.indexOf('const integrateExistingTextIntoTemplate = useCallback('),
);

const commitVoiceTemplate = source.slice(
  source.indexOf('const commitVoiceTemplate = useCallback('),
  source.indexOf('const publishFillRecognition = useCallback('),
);

describe('Multi-Baustein-Modus: Baustein als neuen Block anhängen', () => {
  it('hat einen gemeinsamen Block-Pfad für Klick und Sprache', () => {
    expect(openBausteinAsBlock).not.toBe('');
    expect(openBausteinAsBlock).toContain('createBausteinBlock(');
    expect(openBausteinAsBlock).toContain('setActiveBlockId(newBlock.id)');
    expect(openBausteinAsBlock).toContain('setShowMultiBausteinMode(true)');
    expect(openBausteinAsBlock).toContain('openBaustein({ template, content, formatRanges, recognition, selections })');
  });

  it('hängt per Klick im Multi-Baustein-Modus direkt als Block an', () => {
    expect(handleTemplateSelection).toContain('if (showMultiBausteinModeRef.current) {');
    expect(handleTemplateSelection).toContain('openBausteinAsBlock({');
    // Im Multi-Baustein-Modus darf kein Merge-Dialog auf dem flachen Feld-State entstehen.
    expect(handleTemplateSelection).toContain('setPendingTemplateInsertChoice(null)');
  });

  it('hängt per Sprachbefehl im Multi-Baustein-Modus als Block an', () => {
    expect(commitVoiceTemplate).toContain('const isMultiBlock = showMultiBausteinModeRef.current && activeBlockIdRef.current;');
    expect(commitVoiceTemplate).toContain('openBausteinAsBlock({');
    // Der Baustein darf nicht zusätzlich in den flachen Textstrom (Diktat) einfließen.
    expect(commitVoiceTemplate).toContain('return \'\';');
  });

  it('nutzt für die Palette denselben Block-Pfad', () => {
    const addBausteinAsNewBlock = source.slice(
      source.indexOf('const addBausteinAsNewBlock = useCallback('),
      source.indexOf('const handleLoadComplexTemplate = useCallback('),
    );
    expect(addBausteinAsNewBlock).toContain('openBausteinAsBlock({');
  });
});
