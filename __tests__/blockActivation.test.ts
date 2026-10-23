/**
 * Wie der Arzt in einen Block kommt (gemeldet 23.10.2026).
 *
 * Fehlerbild: Ein mit „fertig“ abgeschlossener Baustein begann beim Klick ins
 * Textfeld wieder im Modus „Baustein bearbeiten“ — der Arzt wollte aber nur
 * normal diktieren.
 *
 * Deshalb gilt jetzt: **Klick ins Textfeld = freies Diktat**, **Stern-Button
 * rechts über dem Textfeld = Baustein bearbeiten** (KI-Einarbeitung).
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { blockActivation, canEditBaustein } from '@/lib/blockActivation';

describe('blockActivation', () => {
  it('diktiert bei einem Klick in einen Baustein-Block frei', () => {
    // Kern des Fehlers (23.10.2026): Hier schaltete der Klick die Einarbeitung
    // ein — ein abgeschlossener Baustein begann wieder im Bearbeiten-Modus.
    expect(blockActivation({ type: 'baustein', templateId: 12 })).toEqual({
      kind: 'freitext',
    });
  });

  it('diktiert bei einem Freitext-Block frei', () => {
    expect(blockActivation({ type: 'freitext' })).toEqual({ kind: 'freitext' });
  });

  it('arbeitet nur auf ausdrücklichen Wunsch (Stern) in den Baustein ein', () => {
    expect(blockActivation({ type: 'baustein', templateId: 12 }, 'bearbeiten')).toEqual({
      kind: 'integrate',
      templateId: 12,
    });
  });

  it('bleibt beim Stern ohne Vorlagenbezug beim freien Diktat', () => {
    // Ohne `templateId` gibt es keine Vorlage, in die eingearbeitet werden kann.
    expect(blockActivation({ type: 'baustein' }, 'bearbeiten')).toEqual({ kind: 'freitext' });
    expect(blockActivation({ type: 'freitext' }, 'bearbeiten')).toEqual({ kind: 'freitext' });
  });

  it('behandelt einen fehlenden Block wie Freitext', () => {
    expect(blockActivation(undefined)).toEqual({ kind: 'freitext' });
    expect(blockActivation(undefined, 'bearbeiten')).toEqual({ kind: 'freitext' });
  });
});

describe('canEditBaustein', () => {
  it('bietet den Stern nur an Bausteinen mit Vorlagenbezug an', () => {
    expect(canEditBaustein({ type: 'baustein', templateId: 7 })).toBe(true);
    expect(canEditBaustein({ type: 'baustein' })).toBe(false);
    expect(canEditBaustein({ type: 'freitext' })).toBe(false);
    expect(canEditBaustein(undefined)).toBe(false);
  });
});

describe('Anzeige der Einarbeitung im Block', () => {
  const editor = readFileSync(join(__dirname, '../components/MultiBlockEditor.tsx'), 'utf-8');

  it('zeigt sichtbar, dass Diktat gerade eingearbeitet wird', () => {
    // Sonst wirkt das Diktat „verschluckt“ — der Arzt sieht nur, dass der Text
    // umgeschrieben wird.
    expect(editor).toContain('integrationBlockId');
    expect(editor).toContain('KI-Einarbeitung aktiv');
    expect(editor).toContain('role="status"');
  });

  it('bietet „Baustein bearbeiten“ als eigenen Stern-Button an', () => {
    expect(editor).toContain('onEnableIntegration');
    expect(editor).toContain('Baustein bearbeiten');
    expect(editor).toContain('canEditBaustein(block)');
  });

  it('lässt den Stern rechts über dem Textfeld schweben', () => {
    // Nutzerwunsch: groß, schwebend, rechts über dem Textfeld — nicht als
    // unauffälliger Text-Schalter darüber.
    expect(editor).toContain('absolute right-1 top-1');
    expect(editor).toContain('<span aria-hidden="true">⭐</span>');
    // Platz für den Stern, damit er nicht über dem Text liegt.
    expect(editor).toContain("canEdit ? 'pr-10' : undefined");
  });

  it('zeigt den Stern an jedem Baustein-Block, nicht nur am aktiven', () => {
    // Sonst verschwände er nach einem Klick in einen anderen Block.
    expect(editor).toContain('canEdit && !integrating');
  });

  it('macht den Stern inaktiver Blöcke dezenter, nicht lauter als der Text', () => {
    // Alle Blöcke gleich laut würde die Anzeige überladen.
    expect(editor).toContain('text-gray-400');
  });
});

describe('Verdrahtung: der Klick setzt den Modus', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

  it('nutzt einen gemeinsamen Handler statt nur setActiveBlockId', () => {
    // Vorher: `onBlockActivate={(blockId) => setActiveBlockId(blockId)}` an vier
    // Stellen — ohne jede Wirkung auf den Lebenszyklus.
    const direct = page.match(/onBlockActivate=\{\(blockId\) => setActiveBlockId\(blockId\)\}/g) ?? [];
    expect(direct).toHaveLength(0);
    expect(page).toContain('onBlockActivate={(blockId) => handleBlockActivate(');
  });

  it('beendet beim Klick ins Textfeld die Einarbeitung', () => {
    const handler = page.slice(
      page.indexOf('const handleBlockActivate = useCallback'),
      page.indexOf('const handleBlockIntegration = useCallback'),
    );
    expect(handler).toContain('focusEditorBlock(field, blockId)');
    expect(handler).toContain('closeBaustein()');
  });

  it('schaltet die Einarbeitung nur über den Stern ein', () => {
    const handler = page.slice(
      page.indexOf('const handleBlockIntegration = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain("blockActivation(block, 'bearbeiten')");
    expect(handler).toContain("activation.kind === 'integrate'");
    expect(handler).toContain('setAutoIntegrateTemplateAudio(true)');
    // Und ohne Vorlagenbezug bleibt es beim freien Diktat.
    expect(handler).toContain('closeBaustein()');
  });

  it('verbindet den Stern mit dem Bearbeiten-Handler', () => {
    expect(page).toContain('onEnableIntegration={(blockId) => handleBlockIntegration(');
  });
});
