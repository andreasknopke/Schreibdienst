/**
 * Verdrahtungstest: Rückstand aufholen, bevor ein Baustein eingesetzt wird.
 *
 * Fehlerbild aus der Praxis: „Manchmal wird der fertige Text nicht ins Textfeld
 * kopiert — er liegt noch in einem Zwischenspeicher. Beim nächsten Mal sind dann
 * die alte und die neue Vorlage im Feld.“
 *
 * Ursache: Beim **Zurückhalten** (Klammer-Einschübe, die KI arbeitet noch) läuft
 * der Textlauf (`committedUtterancesRef`) schon mit, das **Feld** aber nicht.
 * Wird in dieser Lücke ein neuer Baustein eingesetzt, baut der Commit seinen Text
 * aus dem Textlauf; passt der nicht mehr als Fortsetzung des Feldinhalts, greift
 * der Vollersetzungs-Zweig und schreibt den Textlauf ins Feld — der alte Block
 * erscheint mit dem neuen, oder Feldinhalt geht verloren.
 *
 * Deshalb gibt es zwei Sicherungen: den Rückstand vor jedem Einsetzen aufholen
 * und das Schreiben idempotent machen.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

const commit = page.slice(
  page.indexOf('const commitVoiceTemplate = useCallback('),
  page.indexOf('/** Werte-Karte während des Füll-Modus'),
);
const write = page.slice(
  page.indexOf('const writeBlockIntoField = useCallback('),
  page.indexOf('const flushDeferredBlocksNow = useCallback('),
);
const flushNow = page.slice(
  page.indexOf('const flushDeferredBlocksNow = useCallback('),
  page.indexOf('const flushAnnotationIntegration = useCallback('),
);

describe('Rückstand vor einem neuen Einsetzen aufholen', () => {
  it('hat einen Helfer, der die Warteschlange sofort abarbeitet', () => {
    expect(flushNow).not.toBe('');
    expect(flushNow).toContain('pendingAnnotationJobsRef.current = [];');
    expect(flushNow).toContain('writeDeferredBlock(job, job.block)');
    // Macht es im Log sichtbar, sonst rätselt man, warum die Klammer stehen blieb.
    expect(flushNow).toContain("'Zurückgehaltene Bausteine sofort gesetzt'");
  });

  it('ruft ihn zu Beginn jedes Einsetzens', () => {
    expect(commit).toContain("flushDeferredBlocksNow('neuer Baustein wird eingesetzt')");
    // **Vor** der Dopplungs-Prüfung: Auch die darf nicht auf einen uneins
    // gepufferten Text schauen.
    expect(commit.indexOf('flushDeferredBlocksNow(')).toBeLessThan(
      commit.indexOf('if (isTemplateBlockPresent(existingText, inserted))'),
    );
  });

  it('ruft ihn auch im übersprungenen Fall (aktiver Baustein)', () => {
    const flush = page.slice(
      page.indexOf('const flushAnnotationIntegration = useCallback('),
      page.indexOf('const commitVoiceTemplate = useCallback('),
    );
    // Der Grund steht in einer Variablen, damit Log und Feld-Freigabe denselben
    // Text tragen.
    expect(flush).toContain("const grund = 'Baustein ist aktiv");
    expect(flush).toContain('flushDeferredBlocksNow(grund)');
    // Nicht mehr die eigene Schleife — eine Stelle, ein Verhalten.
    expect(flush).not.toContain('for (const job of skipped) writeDeferredBlock');
  });

  /**
   * Fehlerbild (23.10.2026): Der Füll-Modus endete per Aufnahme-Stopp, der
   * Baustein blieb aktiv („Auto-Einarbeiten“). Die Klammer-Einschübe galten
   * dadurch als „Baustein-Pfad“, wurden verworfen und nie wieder angestoßen —
   * „(positiv)“ und „(negativ)“ blieben dauerhaft im Befund stehen.
   */
  it('führt Aufträge aus, deren Block schon im Feld steht', () => {
    const flush = page.slice(
      page.indexOf('const flushAnnotationIntegration = useCallback('),
      page.indexOf('const commitVoiceTemplate = useCallback('),
    );
    // Beim Einsetzen entsteht der Auftrag mit `settled` …
    const commit = page.slice(
      page.indexOf('const commitVoiceTemplate = useCallback('),
      page.indexOf('const publishFillRecognition'),
    );
    expect(commit).toContain('settled: true');
    // … und `settled` hebt die Zurückhaltung auf.
    expect(flush).toContain('job.force || job.settled');
    expect(flush).toContain('!job.force && !job.settled');
  });

  it('zieht nach der Einarbeitung den Textlauf nach', () => {
    // **Regression 23.10.2026:** Die Einarbeitung schrieb nur den React-Zustand,
    // nicht `committedUtterancesRef`. Danach beschrieb der Textlauf weiterhin die
    // Klammer-Fassung, der Zustand die eingearbeitete — beide liefen auseinander,
    // und die Anzeige hing davon ab, welcher Commit zuletzt dran war.
    const write = page.slice(
      page.indexOf('const writeBlockIntoField = useCallback('),
      page.indexOf('writeBlockIntoFieldRef.current = writeBlockIntoField'),
    );
    expect(write).toContain('syncTextRun(stateKey, nextText)');
    // Nur das Hauptfeld hat einen Textlauf.
    expect(page).toContain("if (stateKey !== 'transcript') return;");
    expect(page).toContain('committedUtterancesRef.current = nextText.trim() ? [nextText] : [];');
  });

  it('hat ihn in den Abhängigkeiten von commitVoiceTemplate', () => {
    // Sonst würde eine veraltete Version aufgerufen. Die Liste steht (noch) in
    // einer Zeile, deshalb tolerant prüfen.
    const depsLine = commit.slice(commit.lastIndexOf('}, ['));
    expect(depsLine).toContain('flushDeferredBlocksNow');
  });
});

describe('Schreiben ist idempotent', () => {
  it('schreibt nur, solange der Block als zurückgehalten gilt', () => {
    // Ohne diese Sperre setzte ein noch laufender KI-Aufruf den Block ein
    // zweites Mal ein, nachdem er vorher schon gesetzt wurde.
    const deferred = page.slice(
      page.indexOf('const writeDeferredBlock = useCallback('),
      page.indexOf('const flushDeferredBlocksNow = useCallback('),
    );
    expect(deferred).toMatch(
      /if \(!deferredBlocksRef\.current\.has\(job\.block\.trim\(\)\)\) return;/,
    );
    // Die Sperre steht **vor** dem Schreiben.
    expect(deferred.indexOf('deferredBlocksRef.current.has(job.block.trim())')).toBeLessThan(
      deferred.indexOf('writeBlockIntoField(job, text)'),
    );
    // Die eigentliche Textoperation greift auf das Feld zu.
    expect(write).toContain('textValueRefs.current[stateKey]');
  });
});

describe('Die beiden übrigen Stellen, an denen Feld und Textlauf auseinanderlaufen', () => {
  const reset = page.slice(
    page.indexOf('const handleReset = useCallback('),
    page.indexOf('const recDbg = useCallback('),
  );
  const start = page.slice(
    page.indexOf('async function startRecordingImpl()'),
    page.indexOf('async function stopRecording()'),
  );

  it('verwirft beim Leeren offene Einschübe, statt sie nachträglich einzusetzen', () => {
    // Sonst schriebe ein noch laufender KI-Auftrag den alten Baustein in das
    // gerade geleerte Feld — „beim nächsten Mal ist die alte Vorlage drin“.
    expect(reset).toContain('pendingAnnotationJobsRef.current = [];');
    expect(reset).toContain('deferredBlocksRef.current.clear();');
    // Die Sperre wirkt über den Wächter in `writeDeferredBlock`. Sie muss vor
    // dem Zurücksetzen des Textlaufs stehen, damit kein Zwischenstand entsteht.
    expect(reset.indexOf('deferredBlocksRef.current.clear()')).toBeLessThan(
      reset.indexOf('committedUtterancesRef.current = [];'),
    );
  });

  it('holt den Rückstand beim Aufnahmestart auf, bevor der Textlauf abgeleitet wird', () => {
    // Der Textlauf wird hier aus dem Feld neu aufgebaut; ein zurückgehaltener
    // Baustein muss vorher hinein, sonst starten beide uneins.
    expect(start).toContain("flushDeferredBlocksNow('neue Aufnahme gestartet')");
    expect(start.indexOf("flushDeferredBlocksNow('neue Aufnahme gestartet')")).toBeLessThan(
      start.indexOf('committedUtterancesRef.current = existingVADText'),
    );
    // Im Auto-Einarbeiten-Modus darf nicht hineingeschrieben werden — und beim
    // Diktat ins KI-Chat-Feld auch nicht, dort gibt es keinen Baustein.
    expect(start).toContain('if (!autoIntegrateActive && !chatDictation) {');
  });
});

/**
 * Regression 19.10.2026: Beim schrittweisen Ansagen optionaler Sätze gingen am
 * Ende alle bereits eingefügten Sätze verloren – nur der zuletzt angesagte blieb
 * stehen. Feld und Textlauf liefen auseinander; ein anschließender
 * Vollersetzungs-/LLM-Schreibvorgang ersetzte den Feldinhalt durch ein Bruchstück.
 *
 * Zwei Sicherungen verhindern das dauerhaft: Der optionale-Sätze-Pfad liest den
 * Feldstand aus dem Ref (kein eingefrorener Closure-Stand) und zieht den
 * Textlauf mit; beide Schreibwege verwerfen ein Ergebnis, das den Text halbiert.
 */
describe('Schutz vor Inhaltsverlust bei Vorlagen', () => {
  const replaceFn = page.slice(
    page.indexOf('const replaceTextAtEndOrInsertDelta = useCallback'),
    page.indexOf('const showPersistentCaret'),
  );
  const applyChanges = page.slice(
    page.indexOf('const applyTemplateChanges = useCallback'),
    page.indexOf('applyTemplateChangesRef.current = applyTemplateChanges'),
  );

  it('verwirft eine Vollersetzung, die den Feldinhalt halbiert', () => {
    expect(replaceFn).toContain('Vollersetzung verworfen');
    expect(replaceFn).toMatch(/fullText\.trim\(\)\.length < currentText\.trim\(\)\.length \* 0\.5/);
    // Der Schutz steht **vor** dem Schreiben.
    expect(replaceFn.indexOf('Vollersetzung verworfen')).toBeLessThan(
      replaceFn.indexOf('return fullText;'),
    );
  });

  it('verwirft eine LLM-Anpassung, die den Text halbiert', () => {
    expect(applyChanges).toContain('KI-Anpassung verworfen (Ergebnis zu kurz)');
    expect(applyChanges).toMatch(/nextText\.trim\(\)\.length < baseText\.trim\(\)\.length \* 0\.5/);
    // Kein Schreiben des Bruchstücks.
    expect(applyChanges.indexOf('KI-Anpassung verworfen')).toBeLessThan(
      applyChanges.indexOf('setFieldTextWithFormats(template.field, nextText, nextFormats)'),
    );
  });
});
