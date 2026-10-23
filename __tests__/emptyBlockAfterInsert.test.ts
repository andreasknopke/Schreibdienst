/**
 * Darf nach dem Einsetzen eines Bausteins sofort ein leerer Freitext-Block
 * geöffnet werden? (gemeldet 23.10.2026)
 *
 * Fehlerbild: Nach „fertig“ blieb der neue Block aus. Der Baustein enthielt
 * **Klammer-Einschübe**, deshalb wurde sein Text zurückgehalten — er stand noch
 * nicht im Feld. `openEmptyFreetextBlock` verlangt im Textstrom-Modus aber
 * vorhandenen Text („der vorhandene Text bleibt als eigener Freitext-Block
 * erhalten“) und kehrte bei leerem Feld früh zurück. Der Block entstand nie;
 * erst die nächste Vorlage legte wieder Blöcke an.
 *
 * Die Entscheidung ist eine reine Frage und steht deshalb hier.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { decideEmptyBlock } from '@/lib/emptyBlockAfterInsert';

describe('decideEmptyBlock', () => {
  it('legt im Block-Modus sofort an', () => {
    // Dort gibt es schon Blöcke; der aktive Baustein ist der Anker.
    expect(decideEmptyBlock({ multiBlock: true, fieldText: '', deferredPending: true })).toBe(
      'create',
    );
  });

  it('legt im Textstrom-Modus mit vorhandenem Text sofort an', () => {
    expect(decideEmptyBlock({ multiBlock: false, fieldText: 'Befund.', deferredPending: false })).toBe(
      'create',
    );
  });

  it('wartet, wenn der Text noch zurückgehalten wird', () => {
    // Der Kern des Fehlers: Das Feld ist leer, weil die Einarbeitung noch läuft.
    // „Nichts tun“ wäre falsch — der Block käme dann nie.
    expect(decideEmptyBlock({ multiBlock: false, fieldText: '', deferredPending: true })).toBe(
      'wait',
    );
  });

  it('tut nichts, wenn es schlicht keinen Text gibt', () => {
    // Leeres Feld ohne ausstehende Einarbeitung: Es gibt nichts, wovon der neue
    // Block sich trennen müsste — hier wäre ein Wechsel in den Block-Modus nur
    // Ballast.
    expect(decideEmptyBlock({ multiBlock: false, fieldText: '   ', deferredPending: false })).toBe(
      'skip',
    );
  });

  it('ist eine reine Funktion', () => {
    const input = { multiBlock: false, fieldText: 'x', deferredPending: true };
    expect(decideEmptyBlock({ ...input })).toBe(decideEmptyBlock({ ...input }));
  });
});

describe('Verdrahtung: der vorgemerkte Block wird nachgeholt', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

  it('merkt sich das Feld, statt den Wunsch zu verlieren', () => {
    expect(page).toContain("if (decision === 'wait') {");
    expect(page).toContain('pendingEmptyBlockFieldsRef.current.add(targetField)');
  });

  it('holt ihn nach, sobald der zurückgehaltene Block geschrieben ist', () => {
    const release = page.slice(
      page.indexOf('const releaseDeferredInject = useCallback'),
      page.indexOf('const writeBlockIntoField = useCallback'),
    );
    expect(release).toContain('pendingEmptyBlockFieldsRef.current');
    expect(release).toContain('openEmptyFreetextBlockRef.current?.(field)');
  });
});

describe('Der eingesetzte Text behält seine Baustein-Identität', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

  /**
   * Fehlerbild (23.10.2026): Die erste Vorlage wurde im Textstrom eingesetzt.
   * Beim Wechsel in den Block-Modus wurde der vorhandene Text pauschal ein
   * **Freitext-Block** — der Baustein verlor seinen Vorlagenbezug, und der
   * Schalter „KI-Einarbeitung einschalten“ erschien nie mehr.
   */
  it('teilt den Feldtext in „davor“ und „eingesetzter Baustein“', () => {
    expect(page).toContain('const splitJustInsertedBaustein = useCallback(');
    expect(page).toContain('createBausteinBlock(');
  });

  it('merkt sich den geschlossenen Baustein für diesen Wechsel', () => {
    // Ohne diese Information ist beim Umschalten nicht mehr bekannt, welche
    // Vorlage der Text gehört.
    expect(page).toContain('lastClosedTemplateRef.current = activeTemplateContextRef.current');
    expect(page).toContain('lastClosedTemplateRef.current = null');
  });

  it('fällt auf Freitext zurück, wenn der Blocktext nicht mehr passt', () => {
    // Hat das Modell den Text umgeschrieben, wäre eine Zuordnung geraten.
    expect(page).toContain('endsWithInsert');
    expect(page).toContain('createFreitextBlock(field, fieldText, formats)');
  });

  /**
   * Fehlerbild (23.10.2026): Genau bei der **ersten** Vorlage griff der
   * Freitext-Rückfall. Sie ist die einzige, die durch den Textstrom geht — und
   * wenn sie Klammer-Einschübe enthält, steht nach der Einarbeitung die
   * **fertige** Fassung im Feld, während `lastVoiceTemplateInsertRef` noch die
   * **Klammer-Fassung** führte. Der Vergleich schlug fehl, der Baustein wurde
   * wieder zum Freitext.
   */
  it('führt die gemerkte Blockfassung nach der Einarbeitung nach', () => {
    const write = page.slice(
      page.indexOf('const writeBlockIntoField = useCallback('),
      page.indexOf('writeBlockIntoFieldRef.current = writeBlockIntoField'),
    );
    expect(write).toContain('lastVoiceTemplateInsertRef.current');
    expect(write).toContain('block: text');
  });
});
