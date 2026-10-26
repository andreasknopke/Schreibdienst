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
    expect(prompt).toMatch(/Arbeite jeden Klammer-Einschub in seinen Satz ein/);
    // … sonst in Klammern lassen oder als eigenen Satz anhängen.
    expect(prompt).toMatch(/Klammer unverändert stehen lassen/);
    expect(prompt).toMatch(/eigenständigen Satz anhängen/);
  });

  it('enthält das Beispiel des Users', () => {
    expect(prompt).toContain('Patient ist allergisch. (auf Penicillin)');
    expect(prompt).toContain('Patient ist auf Penicillin allergisch.');
  });

  /**
   * Regression: Der Prompt verbot dem Modell pauschal, „andere Klammern“ anzufassen
   * (Schutz für Beschriftungen wie `(CRP)`). Damit blieben aber auch die
   * **Eingabefelder der Vorlage** unangetastet — bei Scores-Vorlagen stehen die
   * Werte dort in eckigen Klammern:
   *
   *     DAS 28(CRP): Bei Aufnahme [Wert], vor Entlassung [Wert]. (15/25)
   *
   * Folge: Das Modell ließ `[Wert]` stehen und die Angabe blieb in Klammern.
   */
  it('erlaubt und verlangt das Füllen der eckigen Eingabefelder', () => {
    expect(prompt).toMatch(/EINGABEFELDER IN ECKIGEN KLAMMERN/);
    expect(prompt).toMatch(/Sie sind Platzhalter und werden ERSETZT/);
    expect(prompt).toMatch(/in der Reihenfolge des Auftretens/);
    // Mit dem konkreten Beispiel des Users.
    expect(prompt).toContain('DAS 28(CRP): Bei Aufnahme [Wert], vor Entlassung [Wert]. (15/25)');
    expect(prompt).toContain('DAS 28(CRP): Bei Aufnahme 15, vor Entlassung 25.');
    expect(prompt).toContain('Bei Aufnahme 30, vor Entlassung 60.');
  });

  it('schützt Beschriftungen und Auswahlklammern weiterhin', () => {
    // Der Schutz bleibt — nur eben für die richtigen Dinge. Auswahlklammern
    // dürfen inzwischen aufgelöst werden (Ticket 07), sind aber weiterhin im
    // Prompt benannt: die einfache als auflösbar, die doppelte als tabu.
    expect(prompt).toMatch(/ALLES ANDERE BLEIBT ZEICHENGENAU STEHEN/);
    expect(prompt).toContain('DAS 28(CRP)');
    expect(prompt).toContain('[links/rechts]');
    expect(prompt).toContain('[[morgens/abends/nachts]]');
  });

  it('verbietet, Werte inhaltlich zu verändern', () => {
    expect(prompt).toMatch(/Ändere niemals eine Zahl, einen Wert oder eine Einheit inhaltlich/);
  });

  it('warnt davor, andere Klammern der Vorlage anzufassen', () => {
    // Die Vorlage darf echte Klammern haben (Eingabefelder wie "(Schober)").
    expect(prompt).toMatch(/Andere Klammern im Text|ALLES ANDERE BLEIBT ZEICHENGENAU STEHEN/);
    expect(prompt).toMatch(/\(CRP\)/);
  });

  it('nutzt dasselbe Ausgabeformat wie die Baustein-Anpassung', () => {
    // Dadurch greift lib/adaptTextGuard unverändert.
    expect(prompt).toContain('{"adaptedText":"...","unusedText":""}');
  });
});

describe('Route /api/templates/integrate-annotations', () => {
  it('nutzt die Modell-Auswahl der freien KI-Anfrage', () => {
    // Der Weg, den der User vorgegeben hat: „Abschnitt/Brief bearbeiten…“.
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
    // Der letzte Anstoß steht nach dem Schreiben ins Feld – vorher gäbe es nichts
    // zu finden. (Der erste gehört zum Sicherheitsnetz ohne offene Sitzung.)
    const lastCall = finalize.lastIndexOf('void flushAnnotationIntegration();');
    expect(lastCall).toBeGreaterThan(0);
    expect(finalize.indexOf('replaceTextAtEndOrInsertDelta(targetField, next')).toBeLessThan(lastCall);
    // Und die Funktion steht im Abhängigkeits-Array (sonst greift sie auf einen
    // veralteten Stand zu).
    expect(finalize).toMatch(/^\s*flushAnnotationIntegration,$/m);
  });

  it('stößt die Einarbeitung auch aus dem VAD-Pfad an', () => {
    // Die **Reihenfolge** legt die Wirkungsliste des Lebenszyklus fest; die
    // Seitenkomponente führt sie nur aus. Geprüft wird beides: dass die Wirkung
    // die Einarbeitung anstößt, und dass sie **nach** dem Schließen steht.
    //
    // Solange der Baustein aktiv ist, hält `flushAnnotationIntegration` die
    // Klammer-Einschübe zurück. Stand das Einarbeiten davor, traf es den
    // Baustein noch aktiv an, verwarf die Aufträge und niemand stieß sie wieder
    // an — die Klammern blieben stehen (gemeldet 23.10.2026).
    expect(page).toContain("case 'integrate-annotations':");
    const executor = page.slice(
      page.indexOf('const applyLifecycleEffect = useCallback'),
      page.indexOf('const drainVadCommitQueue = useCallback'),
    );
    expect(executor).toContain('void flushAnnotationIntegration();');

    const lifecycle = readFileSync(
      join(__dirname, '../lib/bausteinLifecycle.ts'),
      'utf-8',
    );
    const closeEffects = lifecycle.slice(
      lifecycle.indexOf('function closeEffects()'),
      lifecycle.indexOf('function reasonForOutcome'),
    );
    const integrate = closeEffects.indexOf("kind: 'integrate-annotations'");
    const close = closeEffects.indexOf("kind: 'close-baustein'");
    expect(integrate).toBeGreaterThan(0);
    expect(close).toBeGreaterThan(0);
    // Schließen zuerst, dann einarbeiten.
    expect(close).toBeLessThan(integrate);
    // Und der leere Freitext-Block erst danach — sonst wäre er das Ziel der
    // Einarbeitung.
    const emptyBlock = closeEffects.indexOf("kind: 'open-empty-freetext'");
    expect(emptyBlock).toBeGreaterThan(integrate);
  });

  it('schreibt das Feld im Commit-Zweig weiterhin vor dem Anstoß', () => {
    // **Regression 19.10.2026:** Der Anstoß stand nur als toter Code hinter einem
    // `continue;` im Füll-Modus-Zweig. Im Commit-Zweig muss er nach dem Schreiben
    // des Feldes laufen — sonst arbeitet das Modell einen Text ein, der noch
    // nicht im Feld steht.
    const drain = page.slice(
      page.indexOf('const drainVadCommitQueue = useCallback'),
      page.indexOf('// VAD Utterance Handler'),
    );
    const commitFlush = drain.lastIndexOf('void flushAnnotationIntegration();');
    expect(commitFlush).toBeGreaterThan(0);
    expect(drain.indexOf('const deferredPending =')).toBeLessThan(commitFlush);
    const beforeCall = drain.slice(Math.max(0, commitFlush - 120), commitFlush);
    expect(beforeCall).not.toContain('continue;');
  });

  it('stößt die Einarbeitung auch beim Aufnahme-Stopp ohne offene Sitzung an', () => {
    // Endet der Füll-Modus per „fertig“, ist die Sitzung schon beendet und
    // `finalizeTemplateFillSession` kehrt früh zurück. Ein zurückgehaltener
    // Baustein muss trotzdem geschrieben werden.
    const finalize = page.slice(
      page.indexOf('const finalizeTemplateFillSession = useCallback'),
      page.indexOf('// Drainiert fertige Ergebnisse'),
    );
    const earlyReturn = finalize.indexOf('if (!session) {');
    expect(earlyReturn).toBeGreaterThan(0);
    const earlyBlock = finalize.slice(earlyReturn, earlyReturn + 320);
    expect(earlyBlock).toContain('void flushAnnotationIntegration();');
  });

  it('deckt beide Enden des Füll-Modus ab', () => {
    // „Aufnahme-Stopp“ finalisiert direkt; das ✕ der Karte läuft über den
    // gemeinsamen Abschluss (setzt ein **und** schließt).
    const stopCall = 'finalizeTemplateFillSession(\'Füll-Modus beendet (Aufnahme-Stopp)\')';
    expect(page).toContain(stopCall);
    expect(page).toContain('onClick={finishBaustein}');
  });

  it('übergibt die Angaben aus der Auswahl, statt sie aus dem Text zu raten', () => {
    expect(page).toContain('.map((info) => info.annotation)');
    expect(page).toMatch(/annotations: job\.annotations/);
  });

  it('schreibt nur im Plain-Pfad, nicht neben dem Baustein-Pfad', () => {
    // Sonst gäbe es zwei Schreiber auf dasselbe Feld.
    expect(page).toMatch(/if \(annotations\.length > 0 && usePlainField\)/);
    expect(page).toContain('const templatePathActive = autoIntegrateTemplateAudioRef.current || showMultiBausteinModeRef.current;');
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
      page.indexOf('const flushAnnotationIntegration = useCallback('),
      page.indexOf('const commitVoiceTemplate = useCallback('),
    );
    expect(flush).toContain('continue;');
    // Kein setError im Rückfall-Zweig: Der Befund ist vollständig.
    expect(flush).not.toContain('setError');
  });
});
/**
 * Anzeige und Direkt-Diktat warten auf die Einarbeitung.
 *
 * Vorher landete die Klammer-Fassung sofort im Feld **und** in der Ziel-App und
 * wurde eine Sekunde später ersetzt. Im Feld war das ein sichtbares Aufflackern;
 * in der Ziel-App endgültig, weil der Injektor Text nur anhängen kann
 * (`inject-text`, kein Zurücknehmen).
 *
 * Jetzt wird der Block **zurückgehalten** und genau einmal geschrieben/gesendet —
 * die eingearbeitete Fassung, sonst die Klammer-Fassung.
 */
describe('Zurückgehaltener Baustein (Anzeige und Direkt-Diktat)', () => {
  const replace = page.slice(
    page.indexOf('const replaceTextAtEndOrInsertDelta = useCallback'),
    page.indexOf('const showPersistentCaret'),
  );
  const write = page.slice(
    page.indexOf('const writeBlockIntoField = useCallback('),
    page.indexOf('const flushAnnotationIntegration = useCallback('),
  );
  const flush = page.slice(
    page.indexOf('const flushAnnotationIntegration = useCallback('),
    page.indexOf('const commitVoiceTemplate = useCallback('),
  );
  const commit = page.slice(
    page.indexOf('const commitVoiceTemplate = useCallback'),
    page.indexOf('Werte-Karte während des Füll-Modus'),
  );
  const finalize = page.slice(
    page.indexOf('const finalizeTemplateFillSession = useCallback'),
    page.indexOf('// Drainiert fertige Ergebnisse'),
  );
  const drain = page.slice(
    page.indexOf('const drainVadCommitQueue = useCallback'),
    page.indexOf('// VAD Utterance Handler'),
  );

  it('führt die Zurückhaltung unter einem sprechenden Namen', () => {
    // Sie betrifft Anzeige **und** Injektion, nicht nur die Injektion.
    expect(page).toMatch(/const deferredBlocksRef = useRef<Set<string>>\(new Set\(\)\)/);
    expect(commit).toContain('deferredBlocksRef.current.add(inserted.trim())');
  });

  it('vergleicht getrimmt (das Delta trägt den Trenner von appendVoiceBlock)', () => {
    // Ohne das Trimmen greift die Zurückhaltung nie: getIncrementalTranscript
    // liefert ein Delta mit führendem Leerzeichen, das nie dem Block entspricht.
    expect(replace).toContain('deferredBlocksRef.current.has(incomingDelta.trim())');
    expect(page).toMatch(/deferredBlocksRef\.current\.delete\(block\.trim\(\)\)/);
  });

  it('injiziert nichts, wenn der Block zurückgehalten wird', () => {
    expect(replace).toMatch(/if \(incomingDelta && incomingDelta\.trim\(\) && !injectDeferred\) \{/);
    // Und macht es im Log sichtbar.
    expect(replace).toContain('injektionZurueckgehalten: injectDeferred');
  });

  it('hält die Anzeige beim Aufnahme-Stopp zurück', () => {
    expect(finalize).toMatch(
      /if \(!deferredBlocksRef\.current\.has\(inserted\.trim\(\)\)\) \{/,
    );
    // Der Textlauf wird trotzdem fortgeschrieben (sonst geriete nachfolgendes
    // Diktat vor den Baustein).
    expect(finalize).toContain('committedUtterancesRef.current = next.trim() ? [next] : [];');
  });

  it('hält die Anzeige auch im VAD-Pfad zurück ("fertig")', () => {
    expect(drain).toMatch(
      /const deferredPending = \[\.\.\.deferredBlocksRef\.current\]\.some\(\(block\) => fullText\.includes\(block\)\)/,
    );
    expect(drain).toMatch(/if \(!deferredPending\) \{\s*replaceTextAtEndOrInsertDelta\(targetField, fullText, incomingDelta\);/);
  });

  it('schreibt den Block ersatzweise an seiner Stelle, sonst angehängt', () => {
    // Zwei Fälle: schon im Feld (ersetzen) · zurückgehalten (anhängen).
    expect(write).toContain('findInsertedTemplateBlock(currentFieldText, job.block)');
    expect(write).toContain('currentFieldText.slice(0, located.start) + text + currentFieldText.slice(located.end)');
    expect(write).toContain('appendVoiceBlock(currentFieldText, text)');
  });

  it('schreibt den Block beim Anhängen über den Formate-Pfad', () => {
    // Sonst gingen Fett/Kursiv des Bausteins verloren.
    expect(write).toContain('replaceTextAtEndOrInsertDelta(job.field, nextText, getIncrementalTranscript(currentFieldText, nextText))');
    // Der Suchanker der Formate muss auf die fertige Fassung umgeschrieben werden.
    expect(write).toMatch(/const entry = pending\.findIndex\(\(item\) => job\.block\.includes\(item\.text\)\)/);
    expect(write).toContain('pending[entry] = { ...pending[entry], text };');
  });

  it('schreibt und sendet genau einmal, in jedem Ausgang', () => {
    // Alle Ausgänge laufen über denselben Helfer (`write`) — für den Weg der
    // gespeicherten Vorlage schreibt er ins Feld **und** gibt die Injektion frei.
    // Ein vergessener Ausgang hiesse: Baustein fehlt.
    expect(flush).toContain('write(adapted);');
    expect((flush.match(/write\(job\.block\)/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(write).toContain('releaseDeferredInject(job.block, text)');
    // Auch der übersprungene Fall (aktiver Baustein) setzt den Block — über den
    // gemeinsamen Helfer, damit es dafür nur eine Stelle gibt.
    expect(flush).toContain('flushDeferredBlocksNow(grund)');
  });

  it('nutzt den vorhandenen Injektor, statt einen neuen Weg zu bauen', () => {
    expect(page).toMatch(/const releaseDeferredInject = useCallback\(\(block: string, text\?: string\) => \{/);
    expect(page).toMatch(/queueLiveInject\(text \?\? block\)/);
  });
});
/**
 * Regression 19.10.2026: Seit dem Anhängen als eigener Block lief die
 * LLM-Einarbeitung nicht mehr — Werte blieben als Klammer stehen
 * („Schober: cm (5)“).
 *
 * Ursache: Beide Auftragsarten wurden nur im Textstrom-Pfad gequeued, und
 * `flushVoiceTemplateJobs` brach im Mehr-Baustein-Modus ab.
 */
describe('LLM-Einarbeitung im Block-Pfad', () => {
  const commit = page.slice(
    page.indexOf('const commitVoiceTemplate = useCallback('),
    page.indexOf('/** Werte-Karte während des Füll-Modus'),
  );
  const flushVoice = page.slice(
    page.indexOf('const flushVoiceTemplateJobs = useCallback('),
    page.indexOf('const releaseDeferredInject = useCallback('),
  );
  const writeIntoField = page.slice(
    page.indexOf('const writeBlockIntoField = useCallback('),
    page.indexOf('const writeDeferredBlock = useCallback('),
  );

  it('queued Klammer-Angaben mit Block-ID und als erzwungenen Auftrag', () => {
    expect(commit).toContain('blockId,');
    expect(commit).toContain('force: true,');
    // Genau **einmal** pro Block — sonst würde zweimal eingearbeitet.
    expect((commit.match(/pendingAnnotationJobsRef\.current\.push\(/g) ?? []).length).toBe(2);
  });

  it('queued die Werte-Einarbeitung mit asBlock', () => {
    expect(commit).toContain('asBlock: appendAsBlock');
    expect(commit).toContain('command.needsIntegration && (usePlainField || appendAsBlock)');
  });

  it('lässt Block-Aufträge auch bei aktivem Baustein laufen', () => {
    expect(flushVoice).toContain('job.asBlock ? blockMode : !templatePathActive');
    expect(flushVoice).not.toContain('if (autoIntegrateTemplateAudioRef.current || showMultiBausteinModeRef.current) return;');
  });

  it('schreibt das Ergebnis in den EditorBlock zurück', () => {
    expect(flushVoice).toContain('writeBlockIntoFieldRef.current?.(');
    expect(writeIntoField).toContain('if (job.blockId) {');
    expect(writeIntoField).toContain('candidate.id === job.blockId');
    expect(writeIntoField).toContain('setEditorBlocksByField');
  });

  it('wird nach jedem Commit angestoßen (auch im Mehr-Baustein-Modus)', () => {
    const drain = page.slice(
      page.indexOf('const drainVadCommitQueue = useCallback'),
      page.indexOf('// VAD Utterance Handler'),
    );
    const multiBranch = drain.indexOf('showMultiBausteinModeRef.current && activeBlockIdRef.current');
    const flushCall = drain.lastIndexOf('void flushVoiceTemplateJobs();');
    expect(multiBranch).toBeGreaterThan(0);
    expect(flushCall).toBeGreaterThan(multiBranch);
  });
});
