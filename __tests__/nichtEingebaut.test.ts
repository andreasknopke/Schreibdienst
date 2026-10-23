/**
 * Verdrahtungstest für das Protokoll **Nicht eingebaut** (Ticket 05).
 *
 * Die **Regeln** (nur ohne Einarbeitung, nie beim Schließen geleert) prüft
 * `bausteinLifecycle.test.ts`. Hier steht nur, dass die Seitenkomponente das
 * Protokoll als **eine** Sicht führt und nicht an mehreren Stellen daneben
 * schreibt — genau daraus entstanden die verlorenen und doppelten Einträge.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

describe('Nicht eingebaut: eine Sicht, ein Schreiber', () => {
  it('schreibt den Anzeigetext nur aus dem Protokoll', () => {
    // Alle Schreibzugriffe auf `templateUnusedText` außer der Ableitung sind
    // Fehler: Sie ersetzen oder leeren die Sicht, ohne den Zustand zu kennen.
    const writes = source.match(/setTemplateUnusedText\(/g) ?? [];
    expect(writes).toHaveLength(1); // genau die Ableitung in syncBausteinMirrors
  });

  it('leitet die Anzeige über den Zustand ab', () => {
    expect(source).toMatch(/setTemplateUnusedText\(\s*state\.log/);
  });

  it('nennt Baustein und Grund in jeder Zeile', () => {
    // Ohne den Namen ist ein gewachsener Eintrag nicht mehr zuzuordnen; ohne
    // den Grund bleibt eine stehengebliebene Klammer unerklärt.
    expect(source).toContain('entry.bausteinName');
    expect(source).toContain('entry.reason');
  });

  it('leert das Protokoll nur auf Wunsch des Arztes', () => {
    // Der Knopf lebt in der Anzeige; die Seite reicht nur `clearLifecycleLog`
    // hinein. Ein `setTemplateUnusedText('')` würde nur die Sicht leeren — der
    // nächste Abgleich brächte den Eintrag zurück.
    const panel = readFileSync(join(__dirname, '../components/UnusedLogPanel.tsx'), 'utf-8');
    expect(panel).toContain('onClear');
    expect(source.match(/onClear=\{clearLifecycleLog\}/g) ?? []).toHaveLength(2);
    expect(source).not.toContain("setTemplateUnusedText('')");
  });

  it('behält das Protokoll beim Schließen eines Bausteins', () => {
    const close = source.slice(
      source.indexOf('const closeBaustein = useCallback'),
      source.indexOf('const insertTemplateIntoField'),
    );
    expect(close).toContain('log: lifecycleRef.current.log');
  });

  it('meldet abgelehnte Einarbeitungen mit Grund', () => {
    expect(source).toMatch(/appendLifecycleLog\(\{[\s\S]{0,200}?reason:/);
  });
});
