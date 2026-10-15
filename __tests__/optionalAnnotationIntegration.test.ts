/**
 * Verdrahtungstest: nachträgliche Einarbeitung der Klammer-Einschübe.
 *
 * Der Ablauf ist zweistufig: Zuerst setzt die deterministische Logik den Satz
 * mit dem Einschub ein („… Trauma. (seit 3 Tagen)“), danach arbeitet ein
 * LLM-Aufruf ihn grammatisch ein. Geprüft wird hier die **Verdrahtung** dieses
 * zweiten Schritts — dass der Prompt registriert ist, die Route nie zerstörend
 * antwortet und der Client nur geprüfte Ergebnisse übernimmt.
 *
 * Die Prüflogik selbst ist in `optionalAnnotationGuard.test.ts` abgedeckt.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const route = readFileSync(
  join(__dirname, '../app/api/templates/integrate-annotations/route.ts'),
  'utf-8',
);
const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const prompt = readFileSync(
  join(__dirname, '../prompts/templates/optional-annotations.ts'),
  'utf-8',
);
const overrides = readFileSync(join(__dirname, '../lib/promptOverrides.ts'), 'utf-8');

describe('Pre-Prompt für die Einarbeitung', () => {
  it('ist als Prompt-Vorlage registriert (admin-editierbar)', () => {
    expect(overrides).toContain("import { OPTIONAL_ANNOTATIONS_PROMPT } from '@/prompts/templates/optional-annotations'");
    expect(overrides).toContain("id: 'templates/optional-annotations'");
    expect(overrides).toContain('defaultContent: OPTIONAL_ANNOTATIONS_PROMPT');
  });

  it('beschreibt genau die geforderte Aufgabe', () => {
    // Vorlage möglichst unverändert lassen …
    expect(prompt).toMatch(/so weit wie möglich unverändert lassen/);
    // … Einschub in den Satz einarbeiten …
    expect(prompt).toMatch(/grammatisch sauber in seinen Satz ein/);
    // … sonst in Klammern lassen oder als eigenen Satz anhängen.
    expect(prompt).toMatch(/Klammer unverändert stehen lassen/);
    expect(prompt).toMatch(/eigenständigen Satz anhängen/);
  });

  it('enthält das Beispiel des Users', () => {
    expect(prompt).toContain('Patient ist allergisch. (auf Penicillin)');
    expect(prompt).toContain('Patient ist auf Penicillin allergisch.');
  });

  it('warnt davor, andere Klammern der Vorlage anzufassen', () => {
    // Die Vorlage darf echte Klammern haben (Eingabefelder wie "(Schober)").
    expect(prompt).toMatch(/Andere Klammern im Text/);
    expect(prompt).toMatch(/\(Schober\)/);
  });

  it('nutzt dasselbe Ausgabeformat wie die Baustein-Anpassung', () => {
    // Dadurch greift lib/adaptTextGuard unverändert.
    expect(prompt).toContain('{"adaptedText":"...","unusedText":""}');
  });
});

describe('Route /api/templates/integrate-annotations', () => {
  it('nutzt die Modell-Auswahl der freien KI-Anfrage', () => {
    // Der Weg, den der User vorgegeben hat: „Frag die lokale KI…“.
    expect(route).toContain('runtimeConfig.customActionLlmProvider');
    expect(route).toContain('runtimeConfig.customActionOpenaiModel');
    expect(route).toContain('runtimeConfig.customActionMistralModel');
  });

  it('lädt den Prompt über die Overrides (admin-editierbar)', () => {
    expect(route).toContain(
      "getEffectivePrompt(req, 'templates/optional-annotations', OPTIONAL_ANNOTATIONS_PROMPT)",
    );
  });

  it('ruft kein Modell auf, wenn es keine Einschübe gibt', () => {
    expect(route).toMatch(/list\.length === 0/);
    expect(route).toContain("unchanged(original, 'keine Klammer-Einschübe vorhanden')");
  });

  it('verwirft auffällige Ergebnisse, statt sie einzusetzen', () => {
    expect(route).toContain('verifyIntegratedAnnotations(original, parsed.adaptedText, list)');
    expect(route).toMatch(/if \(!check\.ok\)/);
    expect(route).toContain('return unchanged(original,');
  });

  it('antwortet auch bei Fehlern mit dem unveränderten Text', () => {
    // Ein Fehler darf den Befund nie anfassen.
    const catchBlock = route.slice(route.indexOf('catch (error'));
    expect(catchBlock).toContain('return unchanged(');
    expect(route).toMatch(/if \(result\.finishReason === 'length'\)/);
  });

  it('antwortet immer mit HTTP 200 (kein Fehler für den Arzt)', () => {
    expect(route).toMatch(/function unchanged\(text: string, reason: string\)/);
    expect(route).not.toMatch(/status: 500/);
  });
});

describe('Client: zweiter Schritt nach dem Einsetzen', () => {
  it('sammelt die Aufträge und arbeitet sie nach dem Commit ab', () => {
    expect(page).toMatch(/const pendingAnnotationJobsRef = useRef<Array</);
    expect(page).toContain('const flushAnnotationIntegration = useCallback(');
    expect(page).toContain('void flushAnnotationIntegration();');
  });

  /**
   * Regression: Die Abarbeitung hing zuerst **nur** im `drainVadCommitQueue`-Pfad.
   * Der Weg „Aufnahme-Stopp“ (und „Karte geschlossen“) läuft dort aber nicht
   * durch — die Klammer-Einschübe blieben stehen, das Modell wurde nie gerufen
   * (leerer Prompt-Log).
   *
   * Deshalb muss der Anstoß in **jedem** Weg stehen, der einen Baustein mit
   * Einschüben einsetzt. Geprüft wird hier der Funktionsteil, nicht nur das
   * Vorkommen der Zeile irgendwo in der Datei.
   */
  it('stößt die Einarbeitung aus dem Weg „Aufnahme-Stopp“ an', () => {
    const finalize = page.slice(
      page.indexOf('const finalizeTemplateFillSession = useCallback'),
      page.indexOf('// Drainiert fertige Ergebnisse'),
    );
    expect(finalize).toContain('void flushAnnotationIntegration();');
    // Der Anstoß steht nach dem Schreiben ins Feld – vorher gäbe es nichts zu finden.
    expect(finalize.indexOf('replaceTextAtEndOrInsertDelta(targetField, next')).toBeLessThan(
      finalize.indexOf('void flushAnnotationIntegration();'),
    );
    // Und die Funktion steht im Abhängigkeits-Array (sonst greift sie auf einen
    // veralteten Stand zu).
    expect(finalize).toMatch(/^\s*flushAnnotationIntegration,$/m);
  });

  it('stößt die Einarbeitung auch aus dem VAD-Pfad an', () => {
    const drain = page.slice(
      page.indexOf('const drainVadCommitQueue = useCallback'),
      page.indexOf('// VAD Utterance Handler'),
    );
    expect(drain).toContain('void flushAnnotationIntegration();');
  });

  it('deckt beide Enden des Füll-Modus ab', () => {
    // „Aufnahme-Stopp“ und „Karte geschlossen“ rufen beide finalize…
    const stopCall = 'finalizeTemplateFillSession(\'Füll-Modus beendet (Aufnahme-Stopp)\')';
    const closeCall = 'finalizeTemplateFillSession(\'Füll-Modus beendet (geschlossen)\')';
    expect(page).toContain(stopCall);
    expect(page).toContain(closeCall);
  });

  it('übergibt die Angaben aus der Auswahl, statt sie aus dem Text zu raten', () => {
    expect(page).toContain('.map((info) => info.annotation)');
    expect(page).toMatch(/annotations: job\.annotations/);
  });

  it('schreibt nur im Plain-Pfad, nicht neben dem Baustein-Pfad', () => {
    // Sonst gäbe es zwei Schreiber auf dasselbe Feld.
    expect(page).toMatch(/if \(annotations\.length > 0 && usePlainField\)/);
    expect(page).toContain('if (autoIntegrateTemplateAudioRef.current || showMultiBausteinModeRef.current) return;');
  });

  it('ersetzt den Text nur bei einem geprüften Ergebnis', () => {
    expect(page).toMatch(/if \(!res\.ok \|\| !data\?\.changed \|\| !adapted\)/);
    expect(page).toContain("fetch('/api/templates/integrate-annotations'");
    expect(page).toContain('findInsertedTemplateBlock(currentFieldText, job.block)');
  });

  it('behandelt ein unverändertes Ergebnis als Erfolg ohne Textänderung', () => {
    // Der Einschub bleibt sichtbar in Klammern – das ist vorgesehen und darf
    // dem Arzt nicht als Fehler gemeldet werden.
    expect(page).toContain("'Klammer-Einschübe nicht eingearbeitet'");
    const flush = page.slice(
      page.indexOf('const flushAnnotationIntegration'),
      page.indexOf('const commitVoiceTemplate'),
    );
    expect(flush).toContain('continue;');
    // Kein setError im Rückfall-Zweig: Der Befund ist vollständig.
    expect(flush).not.toContain('setError');
  });
});
/**
 * Direkt-Diktat: Die Ziel-App darf **eine** Fassung bekommen, nicht beide.
 *
 * Der Injektor kann Text nur anhängen (`inject-text`, kein Zurücknehmen). Wird
 * die Klammer-Fassung zuerst injiziert, steht sie in der Ziel-App endgültig —
 * die eingearbeitete käme dahinter. Im Programm ist das Aufflackern harmlos, im
 * Direkt-Diktat nicht.
 */
describe('Zurückgehaltene Live-Injektion (Direkt-Diktat)', () => {
  const replace = page.slice(
    page.indexOf('const replaceTextAtEndOrInsertDelta = useCallback'),
    page.indexOf('const showPersistentCaret'),
  );
  const flush = page.slice(
    page.indexOf('const flushAnnotationIntegration = useCallback'),
    page.indexOf('const commitVoiceTemplate'),
  );
  const commit = page.slice(
    page.indexOf('const commitVoiceTemplate = useCallback'),
    page.indexOf('Werte-Karte während des Füll-Modus'),
  );

  it('hält die Injektion für Blöcke mit Einschüben zurück', () => {
    expect(page).toMatch(/const deferredInjectBlocksRef = useRef<Set<string>>\(new Set\(\)\)/);
    expect(commit).toContain('deferredInjectBlocksRef.current.add(inserted.trim())');
  });

  it('vergleicht getrimmt (das Delta trägt den Trenner von appendVoiceBlock)', () => {
    // Ohne das Trimmen greift die Zurückhaltung nie: getIncrementalTranscript
    // liefert ein Delta mit führendem Leerzeichen, das nie dem Block entspricht.
    expect(replace).toContain('deferredInjectBlocksRef.current.has(incomingDelta.trim())');
    expect(page).toMatch(/deferredInjectBlocksRef\.current\.delete\(block\.trim\(\)\)/);
  });

  it('injiziert nichts, wenn die Injektion zurückgehalten wird', () => {
    expect(replace).toMatch(/if \(incomingDelta && incomingDelta\.trim\(\) && !injectDeferred\) \{/);
    // Und macht es im Log sichtbar.
    expect(replace).toContain('injektionZurueckgehalten: injectDeferred');
  });

  it('sendet die eingearbeitete Fassung genau einmal', () => {
    expect(flush).toContain('releaseDeferredInject(job.block, adapted)');
    // Nach dem Schreiben ins Feld, nicht davor.
    expect(flush.indexOf('releaseDeferredInject(job.block, adapted)')).toBeGreaterThan(
      flush.indexOf('setFieldTextWithFormats(job.field, nextText, nextFormats)'),
    );
  });

  /**
   * Es darf nie Text verloren gehen. Jeder Ausgang muss die Injektion freigeben —
   * sonst fehlte der Baustein in der Ziel-App komplett.
   */
  it('gibt die Injektion in jedem Ausgang frei', () => {
    const releases = flush.match(/releaseDeferredInject\(/g) ?? [];
    // übersprungen (aktiver Baustein, in Schleife) · unverändert · Block nicht
    // gefunden · Erfolg · Fehler
    expect(releases.length).toBeGreaterThanOrEqual(5);
    expect(flush).toMatch(
      /for \(const job of pendingAnnotationJobsRef\.current\) releaseDeferredInject\(job\.block\)/,
    );
  });

  it('nutzt den vorhandenen Injektor, statt einen neuen Weg zu bauen', () => {
    expect(page).toMatch(/const releaseDeferredInject = useCallback\(\(block: string, text\?: string\) => \{/);
    expect(page).toMatch(/queueLiveInject\(text \?\? block\)/);
  });
});