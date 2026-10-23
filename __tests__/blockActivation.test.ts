/**
 * Diktat-Modus beim Klick in einen Block (gemeldet 23.10.2026).
 *
 * Fehlerbild: Nach zwei eingesetzten Vorlagen ließ sich im Block der ersten
 * Vorlage nicht frei diktieren — der Text lief weiter in die LLM-Einarbeitung.
 * Der Klick setzte nur `activeBlockId`; der Lebenszyklus zeigte weiterhin auf den
 * zuletzt eingesetzten Baustein.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { blockActivation } from '@/lib/blockActivation';

describe('blockActivation', () => {
  it('schaltet bei einem Baustein-Block die Einarbeitung ein', () => {
    expect(blockActivation({ type: 'baustein', templateId: 12 })).toEqual({
      kind: 'integrate',
      templateId: 12,
    });
  });

  it('schaltet bei einem Freitext-Block auf freies Diktat', () => {
    // Der Kern des Fehlers: Hier blieb die Einarbeitung vorher an.
    expect(blockActivation({ type: 'freitext' })).toEqual({ kind: 'freitext' });
  });

  it('behandelt einen Baustein ohne Vorlagenbezug wie Freitext', () => {
    // Ohne `templateId` gibt es keine Vorlage, in die eingearbeitet werden kann.
    expect(blockActivation({ type: 'baustein' })).toEqual({ kind: 'freitext' });
  });

  it('behandelt einen fehlenden Block wie Freitext', () => {
    expect(blockActivation(undefined)).toEqual({ kind: 'freitext' });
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

  it('bietet einen Weg zurück in die Einarbeitung', () => {
    // Nach einem Klick in einen Freitext-Block käme der Arzt sonst nur durch
    // erneutes Einsetzen der Vorlage zurück.
    expect(editor).toContain('onEnableIntegration');
    expect(editor).toContain('KI-Einarbeitung einschalten');
  });

  it('zeigt das nur an Baustein-Blöcken', () => {
    // Ein Freitext-Block kennt keine Vorlage, in die eingearbeitet werden könnte.
    expect(editor).toContain("const canIntegrate = block.type === 'baustein';");
  });

  it('zeigt den Schalter an jedem Baustein-Block, nicht nur am aktiven', () => {
    // **Regression 23.10.2026:** Der Schalter hing an `isActive || integrating`.
    // Sobald der Arzt in einen anderen Block klickte, verschwand er und war nur
    // durch erneutes Einsetzen der Vorlage wiederzubekommen.
    expect(editor).toContain('{canIntegrate && (');
    expect(editor).not.toContain("{block.type === 'baustein' && (isActive || integrating) && (");
  });

  it('macht den Schalter inaktiver Blöcke dezenter, nicht lauter als der Text', () => {
    // Alle Blöcke gleich laut würde die Anzeige überladen.
    expect(editor).toContain('text-gray-500');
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

  it('übernimmt die Vorlage des angeklickten Bausteins', () => {
    const handler = page.slice(
      page.indexOf('const handleBlockActivate = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain('blockActivation(block)');
    expect(handler).toContain("activation.kind === 'integrate'");
    expect(handler).toContain('setAutoIntegrateTemplateAudio(true)');
    // Und im Freitext-Fall die Einarbeitung beenden.
    expect(handler).toContain('closeBaustein()');
  });
});
