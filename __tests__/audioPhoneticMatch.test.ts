/**
 * Tests für den Phone-Arbiter (lib/audioPhoneticMatch.ts).
 *
 * Der Arbiter konsumiert die Kandidaten-Rangliste des Sidecars
 * (similarity = 1 − distance/max(ref_len, fensterlänge)). Die Tests arbeiten
 * mit synthetischen Ranglisten, damit sie keinen Sidecar brauchen.
 */

import {
  arbitrate,
  applyAudioPhoneticHints,
  buildCandidateWords,
  diagnoseArbitration,
  extractSuspiciousWords,
  isSuspiciousWord,
  normalizeWord,
  prefilterCandidates,
  type AudioPhoneticOperation,
  type CandidateScore,
} from '@/lib/audioPhoneticMatch';

describe('normalizeWord', () => {
  it('kleinschreibt und entfernt Nicht-Buchstaben', () => {
    expect(normalizeWord('Gonalgie,')).toBe('gonalgie');
    expect(normalizeWord('Hämaturie')).toBe('hämaturie');
  });
});

describe('isSuspiciousWord', () => {
  it('erkennt medizinische Suffixe', () => {
    expect(isSuspiciousWord('Gonalgie')).toBe(true);
    expect(isSuspiciousWord('Gonarthrose')).toBe(true);
    expect(isSuspiciousWord('Hämaturie')).toBe(true);
  });
  it('erkennt häufige Alltagswörter (Regel-B-Schutz)', () => {
    expect(isSuspiciousWord('Haushalt')).toBe(true);
    expect(isSuspiciousWord('Forschung')).toBe(true);
  });
  it('ignoriert kurze/kleingeschriebene/gewöhnliche Wörter', () => {
    expect(isSuspiciousWord('und')).toBe(false);
    expect(isSuspiciousWord('rechte')).toBe(false);
    expect(isSuspiciousWord('klinik')).toBe(false);
  });
});

describe('extractSuspiciousWords', () => {
  it('liefert verdächtige Wörter in Reihenfolge, dedupliziert', () => {
    const words = extractSuspiciousWords('Eine Gonalgie. Die Gonalgie und Gonarthrose.');
    expect(words).toEqual(['Gonalgie', 'Gonarthrose']);
  });
  it('ignoriert nichterfüllende Wörter', () => {
    // "Hand" (4 Buchstaben, kein Suffix/anerkanntes Alltagswort) bleibt außen vor.
    expect(extractSuspiciousWords('der rechte Hand und ein Arm')).toEqual([]);
  });
});

describe('prefilterCandidates', () => {
  it('findet Gonalgie als Kandidat für Gonarthrose (Textähnlichkeit)', () => {
    const cands = prefilterCandidates('Gonarthrose', ['Gonalgie', 'Coxarthrose', 'Hausarzt']);
    expect(cands).toContain('Gonalgie');
  });
  it('nimmt Kölner-Code-Kollisionen immer auf', () => {
    // Hämaturie / Hämatorie haben denselben Kölner-Code (Vokaltilgung)
    expect(prefilterCandidates('Hämaturie', ['Hämatorie'])).toContain('Hämatorie');
  });
  it('nimmt Terme mit gemeinsamem Wortanfang auf (Gon…-Verwechslung)', () => {
    const cands = prefilterCandidates('Gonarthrose', ['Gonalgie'], 0.9, 24);
    // 0.9-Floor würde Gonalgie (Textähnlichkeit 0.455) ausschließen – der
    // gemeinsame Anfang "Gon" muss es trotzdem aufnehmen.
    expect(cands).toContain('Gonalgie');
  });
  it('schließt das Wort selbst aus', () => {
    expect(prefilterCandidates('Gonalgie', ['Gonalgie'])).toEqual([]);
  });
  it('mit großem Wörterbuch nur mit ausreichendem Limit vollständig', () => {
    // Viele textähnlichere "Gonarthrose"-Varianten, die einen kleinen Top-N füllen.
    const terms = [
      'Gonarthritis', 'Gonarthrosen', 'Gonarthroskopie', 'Gonarthropathie',
      'Gonarthroseart', 'Gonarthrosebild', 'Gonarthroseform', 'Gonarthrosegrad',
      'Gonarthrotisch', 'Gonarthrosebefund', 'Gonarthrosepatient',
      'Gonarthroseschmerz', 'Gonarthroseverlauf', 'Gonarthrosezeichen',
      'Gonarthrosestadium', 'Gonarthroseursache', 'Gonarthrosetherapie',
      'Gonarthroseprothese', 'Gonarthroseoperation', 'Gonarthrosechirurgie',
      'Gonarthrosekomplikation', 'Gonarthroseendoprothese',
      'Gonalgie',
    ];
    // Mit dem neuen Limit (Default 300) ist Gonalgie dabei.
    expect(prefilterCandidates('Gonarthrose', terms, 0.25, 300)).toContain('Gonalgie');
  });
});

describe('buildCandidateWords', () => {
  it('enthält das geschriebene Wort UND seine Kandidaten', () => {
    const words = buildCandidateWords('Der Patient hat eine Gonarthrose', ['Gonalgie', 'Coxarthrose']);
    const norm = words.map(normalizeWord);
    expect(norm).toContain('gonarthrose'); // geschriebenes Wort
    expect(norm).toContain('gonalgie');    // Kandidat
  });
  it('dedupliziert', () => {
    const words = buildCandidateWords('Gonarthrose und Gonarthrose', ['Gonalgie']);
    const norm = words.map(normalizeWord);
    expect(norm.filter((w) => w === 'gonarthrose')).toHaveLength(1);
  });
});

// ── Arbiter: Regeln A–D ───────────────────────────────────────────────────

const scores = (entries: Array<[string, number]>): CandidateScore[] =>
  entries.map(([word, similarity]) => ({ word, similarity, at: 6.4 }));

describe('arbitrate', () => {
  const gonalgie = scores([['Gonarthrose', 0.40], ['Gonalgie', 0.65]]);

  it('Regel C: zwei attestierte Fachbegriffe → nur markieren, nie tauschen', () => {
    const ops = arbitrate({
      text: 'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      candidateScores: gonalgie,
      terms: ['Gonalgie', 'Gonarthrose'],
      mode: 'full',
    });
    const op = ops.find((o) => o.originalText === 'Gonarthrose');
    expect(op).toBeDefined();
    expect(op!.suggestedText).toBe('Gonalgie');
    expect(op!.action).toBe('mark');
    expect(op!.margin).toBeGreaterThanOrEqual(0.15);
  });

  it('Regel A: nicht attestiertes Wort → full ersetzt, detect schlägt vor', () => {
    const full = arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: gonalgie,
      terms: ['Gonalgie'], // Gonarthrose NICHT attestiert
      mode: 'full',
    });
    expect(full.find((o) => o.originalText === 'Gonarthrose')?.action).toBe('replace');

    const detect = arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: gonalgie,
      terms: ['Gonalgie'],
      mode: 'detect',
    });
    expect(detect.find((o) => o.originalText === 'Gonarthrose')?.action).toBe('suggest');
  });

  it('Regel B: häufiges Alltagswort → nur Option, nie still ersetzen', () => {
    const ops = arbitrate({
      text: 'Der Haushalt des Patienten',
      candidateScores: scores([['Haushalt', 0.40], ['Hausarzt', 0.66]]),
      terms: ['Hausarzt'],
      mode: 'full',
    });
    const op = ops.find((o) => o.originalText === 'Haushalt');
    expect(op).toBeDefined();
    expect(op!.suggestedText).toBe('Hausarzt');
    expect(op!.action).toBe('suggest');
  });

  it('Regel D: zu kleine Marge → keine Aktion', () => {
    const ops = arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonarthrose', 0.60], ['Gonalgie', 0.62]]),
      terms: ['Gonalgie', 'Gonarthrose'],
      mode: 'full',
    });
    expect(ops.find((o) => normalizeWord(o.originalText) === 'gonarthrose')).toBeUndefined();
  });

  it('überspringt Wörter ohne akustischen Score', () => {
    const ops = arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonalgie', 0.65]]), // Gonarthrose fehlt
      terms: ['Gonalgie'],
      mode: 'full',
    });
    expect(ops).toEqual([]);
  });

  it('unterdrückt doppelte Operationen pro Wort', () => {
    const ops = arbitrate({
      text: 'Gonarthrose und Gonarthrose',
      candidateScores: gonalgie,
      terms: ['Gonalgie'],
      mode: 'detect',
    });
    expect(ops.filter((o) => o.originalText === 'Gonarthrose')).toHaveLength(1);
  });

  it('liefert leere Liste ohne Scores/Terme/Text', () => {
    expect(arbitrate({ text: 'Gonarthrose', candidateScores: [], terms: ['Gonalgie'] })).toEqual([]);
    expect(arbitrate({ text: 'Gonarthrose', candidateScores: gonalgie, terms: [] })).toEqual([]);
    expect(arbitrate({ text: '', candidateScores: gonalgie, terms: ['Gonalgie'] })).toEqual([]);
  });

  it('Regel D: Marge unter Schwelle wird verworfen (Gonalgie-Fall)', () => {
    // Reale Messwerte: Gonalgie 0.43, Gonarthrose 0.40 → Marge 0.03
    const ops = arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonarthrose', 0.40], ['Gonalgie', 0.43]]),
      terms: ['Gonalgie', 'Gonarthrose'],
      mode: 'detect',
      delta: 0.15,
    });
    expect(ops).toEqual([]);
  });

  it('Mindest-Ähnlichkeit: schwacher Kandidat im Rauschband wird verworfen', () => {
    // Marge gross genug, aber Kandidat absolut zu schwach → wegen minSimilarity weg
    const base = {
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonarthrose', 0.40], ['Anthrone', 0.62]]),
      terms: ['Anthrone', 'Gonarthrose'],
      mode: 'detect' as const,
      delta: 0.15,
    };
    expect(arbitrate({ ...base, minSimilarity: 0.6 })).toHaveLength(1);
    expect(arbitrate({ ...base, minSimilarity: 0.75 })).toEqual([]);
  });

  it('Realfall: Akustik sagt Gonalgie, Voxtral schreibt Gonarthrose', () => {
    // Werte aus dem Server-Log (Phone-Kette enthielt ɡ ɔ n aɪ l ɡ iː).
    const ops = arbitrate({
      text: 'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      candidateScores: scores([
        ['Patient', 0.714],
        ['Kniegelenks', 0.667],
        ['Gonarthrose', 0.300],   // geschrieben, akustisch schwach
        ['Gonalgie', 0.714],      // akustisch stark (war vorher nicht in der Liste!)
        ['Gonarthritis', 0.455],
        ['Anthrone', 0.429],
      ]),
      terms: ['Gonalgie', 'Gonarthrose'],
      mode: 'detect',
      delta: 0.15,
      minSimilarity: 0.6,
    });
    const op = ops.find((o) => normalizeWord(o.originalText) === 'gonarthrose');
    expect(op).toBeDefined();
    expect(op!.suggestedText).toBe('Gonalgie');
    expect(op!.action).toBe('mark'); // Regel C: zwei Fachbegriffe
    expect(op!.margin).toBeCloseTo(0.414, 3);
  });
});

describe('diagnoseArbitration', () => {
  it('meldet auch verworfene Wörter mit Marge und Schwelle', () => {
    const diag = diagnoseArbitration({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonarthrose', 0.40], ['Gonalgie', 0.43]]),
      terms: ['Gonalgie', 'Gonarthrose'],
      mode: 'detect',
      delta: 0.15,
    });
    const d = diag.find((x) => x.word === 'Gonarthrose');
    expect(d).toBeDefined();
    expect(d!.term).toBe('Gonalgie');
    expect(d!.margin).toBeCloseTo(0.03, 3);
    expect(d!.passesThreshold).toBe(false);
  });

  it('meldet passesMinSim', () => {
    const diag = diagnoseArbitration({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonarthrose', 0.40], ['Anthrone', 0.55]]),
      terms: ['Anthrone', 'Gonarthrose'],
      mode: 'detect',
      delta: 0.15,
      minSimilarity: 0.6,
    });
    const d = diag.find((x) => x.word === 'Gonarthrose');
    expect(d!.passesThreshold).toBe(true);
    expect(d!.passesMinSim).toBe(false);
  });

  it('markiert Wörter ohne akustischen Score', () => {
    const diag = diagnoseArbitration({
      text: 'Der Patient hat eine Gonarthrose',
      candidateScores: scores([['Gonalgie', 0.65]]), // Gonarthrose fehlt
      terms: ['Gonalgie'],
      mode: 'detect',
    });
    expect(diag.find((x) => x.word === 'Gonarthrose')?.simWritten).toBeNull();
  });
});

describe('applyAudioPhoneticHints', () => {
  const hint = (over: Partial<AudioPhoneticOperation>): AudioPhoneticOperation => ({
    originalText: 'Gonarthrose',
    suggestedText: 'Gonalgie',
    action: 'suggest',
    similarityWritten: 0.4,
    similarityCandidate: 0.43,
    margin: 0.03,
    atSeconds: 6.4,
    ...over,
  });

  it('suggest → Klammer-Option [geschrieben/kandidat]', () => {
    expect(applyAudioPhoneticHints('Eine Gonarthrose des Knies', [hint({})]))
      .toBe('Eine [Gonarthrose/Gonalgie] des Knies');
  });

  it('mark → ebenfalls Klammer-Option (nie stille Ersetzung)', () => {
    expect(applyAudioPhoneticHints('Eine Gonarthrose', [hint({ action: 'mark' })]))
      .toBe('Eine [Gonarthrose/Gonalgie]');
  });

  it('replace → direkte Ersetzung', () => {
    expect(applyAudioPhoneticHints('Eine Gonarthrose', [hint({ action: 'replace' })]))
      .toBe('Eine Gonalgie');
  });

  it('respektiert Wortgrenzen', () => {
    // "Gonarthrosexyz" darf nicht getroffen werden
    expect(applyAudioPhoneticHints('Gonarthrosexyz', [hint({})])).toBe('Gonarthrosexyz');
  });

  it('leere Operationen ändern nichts', () => {
    expect(applyAudioPhoneticHints('Eine Gonarthrose', [])).toBe('Eine Gonarthrose');
  });
});
