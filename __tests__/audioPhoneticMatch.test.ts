/**
 * Tests für den Phone-Arbiter (lib/audioPhoneticMatch.ts).
 *
 * Die Tests arbeiten mit synthetischen Phone-Ketten, damit sie unabhängig von
 * einem laufenden Sidecar sind. Die erwarteten Siege entsprechen dem
 * Referenzpaar-Set aus tickets/phonem-sidecar/README.md.
 */

import {
  arbitrate,
  bestWindow,
  collapsePhones,
  isSuspiciousWord,
  phoneSimilarity,
  prefilterCandidates,
  normalizeWord,
} from '@/lib/audioPhoneticMatch';

// ── Synthetisches G2P: Wort → Phone-Token ────────────────────────────────
const G2P: Record<string, string[]> = {
  gonalgie: ['ɡ', 'o', 'n', 'a', 'l', 'ɡ', 'i'],
  gonarthrose: ['ɡ', 'o', 'n', 'a', 'r', 't', 'r', 'o', 'z', 'e'],
  coxalgie: ['k', 'o', 'k', 's', 'a', 'l', 'ɡ', 'i'],
  coxarthrose: ['k', 'o', 'k', 's', 'a', 'r', 't', 'r', 'o', 'z', 'e'],
  hausarzt: ['h', 'a', 'ʊ', 's', 'a', 'r', 't', 's', 't'],
  haushalt: ['h', 'a', 'ʊ', 's', 'h', 'a', 'l', 't'],
  hämaturie: ['h', 'ɛ', 'm', 'a', 't', 'u', 'r', 'iː'],
  hämatorie: ['h', 'ɛ', 'm', 'a', 't', 'o', 'r', 'iː'],
};

function g2pOf(word: string): string[] | null {
  return G2P[normalizeWord(word)] ?? null;
}

const g2p = async (w: string) => g2pOf(w);

// ── Reine Hilfsfunktionen ─────────────────────────────────────────────────

describe('collapsePhones', () => {
  it('führt Vokale in Klassen über und kollabiert Längen', () => {
    expect(collapsePhones(['ɡ', 'oː', 'n'])).toEqual(['ɡ', 'O', 'n']);
    // benachbarte identische Klassen werden zusammengefasst
    expect(collapsePhones(['a', 'a', 'aː'])).toEqual(['A']);
  });
});

describe('phoneSimilarity', () => {
  it('ist 1 bei identischen Ketten', () => {
    expect(phoneSimilarity(['a', 'b'], ['a', 'b'])).toBe(1);
  });
  it('ist 0 bei leerer Kette', () => {
    expect(phoneSimilarity([], ['a'])).toBe(0);
  });
  it('liegt zwischen 0 und 1 bei Abweichung', () => {
    const s = phoneSimilarity(['a', 'b', 'c'], ['a', 'b', 'd']);
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(1);
  });
});

describe('bestWindow', () => {
  it('findet exaktes Fenster innerhalb längerer Kette', () => {
    const phones = ['x', 'x', 'a', 'b', 'c', 'x'];
    const win = bestWindow(phones, ['a', 'b', 'c']);
    expect(win.similarity).toBe(1);
    expect(win.startIdx).toBe(2);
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

describe('prefilterCandidates', () => {
  it('findet Gonalgie als Kandidat für Gonarthrose (Textähnlichkeit)', () => {
    const cands = prefilterCandidates('Gonarthrose', ['Gonalgie', 'Coxarthrose', 'Hausarzt']);
    expect(cands).toContain('Gonalgie');
  });
  it('nimmt Kölner-Code-Kollisionen immer auf', () => {
    // Hämaturie / Hämatorie haben denselben Kölner-Code
    const cands = prefilterCandidates('Hämaturie', ['Hämatorie']);
    expect(cands).toContain('Hämatorie');
  });
});

// ── Arbiter: Regeln A–D ───────────────────────────────────────────────────

describe('arbitrate', () => {
  const audioGonalgie = G2P.gonalgie;

  it('Regel C: zwei attestierte Fachbegriffe → nur markieren, nie tauschen', async () => {
    const ops = await arbitrate({
      text: 'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      phones: audioGonalgie,
      terms: ['Gonalgie', 'Gonarthrose'],
      g2p,
      mode: 'full',
    });
    const op = ops.find((o) => normalizeWord(o.originalText) === 'gonarthrose');
    expect(op).toBeDefined();
    expect(op!.suggestedText).toBe('Gonalgie');
    expect(op!.action).toBe('mark');
    expect(op!.margin).toBeGreaterThanOrEqual(0.15);
  });

  it('Regel A: nicht attestiertes Wort → full ersetzt, detect markiert', async () => {
    const full = await arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      phones: audioGonalgie,
      terms: ['Gonalgie'], // Gonarthrose NICHT attestiert
      g2p,
      mode: 'full',
    });
    expect(full.find((o) => o.originalText === 'Gonarthrose')?.action).toBe('replace');

    const detect = await arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      phones: audioGonalgie,
      terms: ['Gonalgie'],
      g2p,
      mode: 'detect',
    });
    const op = detect.find((o) => o.originalText === 'Gonarthrose');
    expect(op?.action).not.toBe('replace');
    expect(op?.action).toBe('suggest');
  });

  it('Regel B: häufiges Alltagswort → nur Option, nie still ersetzen', async () => {
    const ops = await arbitrate({
      text: 'Der Haushalt des Patienten',
      phones: G2P.hausarzt, // Akustik sagt "Hausarzt"
      terms: ['Hausarzt'],
      g2p,
      mode: 'full',
    });
    const op = ops.find((o) => o.originalText === 'Haushalt');
    expect(op).toBeDefined();
    expect(op!.suggestedText).toBe('Hausarzt');
    expect(op!.action).toBe('suggest');
  });

  it('Regel D: zu kleine Marge → keine Aktion', async () => {
    const ops = await arbitrate({
      text: 'Der Patient hat eine Gonarthrose',
      phones: G2P.gonarthrose, // Akustik = geschriebenes Wort
      terms: ['Gonalgie', 'Gonarthrose'],
      g2p,
      mode: 'full',
    });
    expect(ops.find((o) => normalizeWord(o.originalText) === 'gonarthrose')).toBeUndefined();
  });

  it('unterdrückt doppelte Operationen pro Wort', async () => {
    const ops = await arbitrate({
      text: 'Gonarthrose und Gonarthrose',
      phones: audioGonalgie,
      terms: ['Gonalgie'],
      g2p,
      mode: 'detect',
    });
    expect(ops.filter((o) => o.originalText === 'Gonarthrose')).toHaveLength(1);
  });

  it('liefert leere Liste ohne Phone/Terme/g2p', async () => {
    expect(await arbitrate({ text: 'Gonarthrose', phones: [], terms: ['Gonalgie'], g2p })).toEqual([]);
    expect(await arbitrate({ text: 'Gonarthrose', phones: audioGonalgie, terms: [], g2p })).toEqual([]);
    expect(await arbitrate({ text: '', phones: audioGonalgie, terms: ['Gonalgie'], g2p })).toEqual([]);
  });

  it('wirft nicht, wenn g2p Fehler liefert', async () => {
    const broken = async () => { throw new Error('g2p kaputt'); };
    const ops = await arbitrate({
      text: 'Gonarthrose',
      phones: audioGonalgie,
      terms: ['Gonalgie'],
      g2p: broken,
    });
    expect(ops).toEqual([]);
  });
});
