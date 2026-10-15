/**
 * Verdrahtungstest: Anzeige „KI arbeitet…“ während der Nachbearbeitung.
 *
 * Hintergrund: Der Baustein wird **sofort** ins Feld gesetzt, die KI arbeitet
 * danach noch am Text (Werte einbauen, Klammer-Einschübe einarbeiten). In dieser
 * Zeit passiert im Feld sichtbar nichts — das wirkt wie ein Fehler oder wie ein
 * verschlucktes Diktat.
 *
 * `app/page.tsx` ist nicht isoliert renderbar; geprüft wird deshalb der
 * Quelltext auf die entscheidenden Muster (wie bei `exportBarPin.test.ts`).
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

const voiceFlush = page.slice(
  page.indexOf('const flushVoiceTemplateJobs = useCallback'),
  page.indexOf('const releaseDeferredInject'),
);
const annotationFlush = page.slice(
  page.indexOf('const flushAnnotationIntegration = useCallback'),
  page.indexOf('const commitVoiceTemplate'),
);

/** Alle Zähler-Änderungen eines Funktionsausschnitts. */
function counterCalls(section: string): string[] {
  // Bis zum abschließenden `;` – `Math.max(...)` enthält selbst Klammern, ein
  // Muster bis zur ersten `)` würde den Aufruf zerschneiden.
  return section.match(/setLlmPostProcessing\([^;]*\);/g) ?? [];
}

describe('Anzeige „KI arbeitet…“', () => {
  it('nutzt einen Zähler, nicht einen Boolean', () => {
    // Beide Auftragsarten können gleichzeitig laufen (Werte-Einbau und
    // Einschub-Einarbeitung) – ein Boolean würde beim ersten Ende verschwinden.
    expect(page).toMatch(/const \[llmPostProcessing, setLlmPostProcessing\] = useState\(0\)/);
  });

  it('zählt in beiden Nachbearbeitungen hoch und wieder herunter', () => {
    for (const [name, section] of [
      ['Werte-Einbau', voiceFlush],
      ['Einschub-Einarbeitung', annotationFlush],
    ] as const) {
      expect(section).not.toBe('');
      const calls = counterCalls(section);
      // Genau ein Hoch und ein Runter – sonst hängt die Anzeige.
      expect(calls).toEqual([
        'setLlmPostProcessing((count) => count + 1);',
        'setLlmPostProcessing((count) => Math.max(0, count - 1));',
      ]);
      // Das Herunterzählen steht im finally: Es muss auch bei einem Fehler kommen.
      expect(section).toMatch(
        /finally \{\s*(?:[a-zA-Z]+Ref\.current = false;\s*)?setLlmPostProcessing\(\(count\) => Math\.max\(0, count - 1\)\);/,
      );
      expect(name).toBeTruthy();
    }
  });

  it('erhöht den Zähler erst nach den Frühausstiegen', () => {
    // Ohne offene Aufträge darf die Anzeige nicht anspringen (und nicht hängen).
    const firstReturn = annotationFlush.indexOf('pendingAnnotationJobsRef.current.length === 0) return;');
    const increment = annotationFlush.indexOf('setLlmPostProcessing((count) => count + 1)');
    expect(firstReturn).toBeGreaterThan(0);
    expect(increment).toBeGreaterThan(firstReturn);
  });

  it('zeigt die Anzeige in beiden Diktat-Kopfzeilen', () => {
    // Befund-Modus (aktives Feld) und Arztbrief-Modus haben je eine Kopfzeile.
    const occurrences = page.match(/llmPostProcessing > 0 && \(/g) ?? [];
    expect(occurrences).toHaveLength(2);
  });

  it('zeigt Text und Symboldreher, nicht nur einen Farbpunkt', () => {
    expect(page).toMatch(/<Spinner size=\{12\} \/>\s*<span>KI arbeitet…<\/span>/);
    expect(page).toContain('title="Die KI arbeitet noch am Text – das Ergebnis ersetzt den Text gleich"');
  });

  it('setzt die Anzeige neben die Wortzahl (feste Kopfzeilen-Reihenfolge)', () => {
    // Direkt vor der Wortzahl, damit die Reihenfolge der Leiste erhalten bleibt.
    const pattern = /llmPostProcessing > 0 && \([\s\S]*?<\/span>\s*\)\}\s*<span className="text-xs text-gray-400" title="Wörter">/g;
    expect(page.match(pattern) ?? []).toHaveLength(2);
  });
});
