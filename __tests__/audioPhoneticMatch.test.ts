/**
 * Tests für die gemeinsamen Phone-Kanal-Hilfsfunktionen
 * (lib/audioPhoneticMatch.ts) – Normalisierung, Wortlisten, Anwenden auf Text.
 *
 * Die eigentliche Phonem-Erkennung (Kölner Phonetik auf IPA) wird in
 * __tests__/phonemeCologne.test.ts getestet.
 */

import {
  applyAudioPhoneticHints,
  extractSuspiciousWords,
  isSuspiciousWord,
  normalizeWord,
  type AudioPhoneticOperation,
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
  });
  it('erkennt häufige Alltagswörter (Regel-B-Schutz)', () => {
    expect(isSuspiciousWord('Haushalt')).toBe(true);
  });
  it('ignoriert kurze/gewöhnliche Wörter', () => {
    expect(isSuspiciousWord('und')).toBe(false);
    expect(isSuspiciousWord('rechte')).toBe(false);
  });
});

describe('extractSuspiciousWords', () => {
  it('liefert verdächtige Wörter in Reihenfolge, dedupliziert', () => {
    expect(extractSuspiciousWords('Eine Gonalgie. Die Gonalgie und Gonarthrose.'))
      .toEqual(['Gonalgie', 'Gonarthrose']);
  });
});

describe('applyAudioPhoneticHints', () => {
  const hint = (over: Partial<AudioPhoneticOperation>): AudioPhoneticOperation => ({
    originalText: 'Gonarthrose',
    suggestedText: 'Gonalgie',
    action: 'suggest',
    similarityWritten: 0,
    similarityCandidate: 0,
    margin: 0,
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
    expect(applyAudioPhoneticHints('Gonarthrosexyz', [hint({})])).toBe('Gonarthrosexyz');
  });

  it('leere Operationen ändern nichts', () => {
    expect(applyAudioPhoneticHints('Eine Gonarthrose', [])).toBe('Eine Gonarthrose');
  });
});
