/**
 * Tests: Wortweise Ausrichtung Text ↔ Phone-Kette (lib/alignTextToPhones.ts).
 *
 * Kernidee: Der Text wird links nach rechts Wort für Wort „verzehrt"; ein
 * Eingriff passiert NUR, wenn der AKUSTIK-Ausschnitt an der Wortposition einen
 * anderen Wörterbuch-Begriff ergibt als das geschriebene Wort. Verglichen wird
 * Voxtrals Wort gegen die Phones – nicht Wort gegen Wort.
 */

import { alignTextToPhones } from '@/lib/alignTextToPhones';
import { buildKpTermIndex } from '@/lib/phonemeCologne';

// Phone der Aufnahme aus dem Server-Log:
// "d ɛ ɾ p a ts ɛ n t a t aɪ n ə ɡ ɔ n aɪ l ɡ iː d ə s r ɛ ç t ɪ n k n iː ɡ ə l ɪ ŋ s"
const FULL_PHONES = [
  'd', 'ɛ', 'ɾ', 'p', 'a', 'ts', 'ɛ', 'n', 't', 'a', 't', 'aɪ', 'n', 'ə',
  'ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː', 'd', 'ə', 's', 'r', 'ɛ', 'ç', 't', 'ɪ', 'n',
  'k', 'n', 'iː', 'ɡ', 'ə', 'l', 'ɪ', 'ŋ', 's',
];

// Wortgrenzen: nach diesen Phone-Indizes liegt eine Pause.
// Der|Patient|hat|eine|Gonalgie|des|rechten|Kniegelenks
const WORD_BOUNDARIES = [2, 8, 10, 13, 20, 23, 29];

function framesWithPauses(n: number, pauseAfter: number[], intraMs = 20, pauseMs = 300): number[] {
  const pauseSet = new Set(pauseAfter);
  const frames: number[] = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    frames.push(t / 1000);
    t += pauseSet.has(i) ? pauseMs : intraMs;
  }
  return frames;
}

const FRAMES = framesWithPauses(FULL_PHONES.length, WORD_BOUNDARIES);

function opts(terms: string[], mode: 'detect' | 'full' = 'full') {
  return { mode, kpIndex: buildKpTermIndex(terms) };
}

describe('alignTextToPhones', () => {
  it('korrigiert still Gonarthrose → Gonalgie, wenn die Akustik Gonalgie sagt', () => {
    const terms = ['Gonalgie', 'Gonarthrose'];
    const ops = alignTextToPhones(
      'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      FULL_PHONES,
      FRAMES,
      opts(terms),
    );
    expect(ops).toHaveLength(1);
    expect(ops[0].originalText).toBe('Gonarthrose');
    expect(ops[0].suggestedText).toBe('Gonalgie');
    expect(ops[0].action).toBe('replace');
  });

  it('funktioniert auch OHNE frames/Pausen (reiner Code-Abgleich)', () => {
    const terms = ['Gonalgie', 'Gonarthrose'];
    const ops = alignTextToPhones(
      'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      FULL_PHONES,
      [],
      opts(terms),
    );
    expect(ops.map((o) => `${o.originalText}→${o.suggestedText}`)).toEqual(['Gonarthrose→Gonalgie']);
  });

  it('mode=detect markiert statt zu ersetzen', () => {
    const terms = ['Gonalgie', 'Gonarthrose'];
    const ops = alignTextToPhones(
      'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      FULL_PHONES,
      FRAMES,
      opts(terms, 'detect'),
    );
    expect(ops).toHaveLength(1);
    expect(ops[0].action).toBe('mark');
  });

  it('tut nichts, wenn das Wort schon stimmt (Gonalgie)', () => {
    const terms = ['Gonalgie', 'Gonarthrose'];
    const ops = alignTextToPhones(
      'Der Patient hat eine Gonalgie des rechten Kniegelenks',
      FULL_PHONES,
      FRAMES,
      opts(terms),
    );
    expect(ops).toEqual([]);
  });

  it('korrigiert semantische Ersetzung ohne Lautähnlichkeit (ungenügend → insuffizient)', () => {
    // Gesprochen "insuffizient", Voxtral schreibt "ungenügend". Verglichen wird
    // das geschriebene Wort gegen die AKUSTIK – die enthält "insuffizient" und
    // wird im Wörterbuch gefunden. Beide Wörter müssen sich NICHT ähneln.
    const P = ['ɛ', 's', 'ɪ', 's', 't', 'ɪ', 'n', 'z', 'ʊ', 'f', 'ɪ', 'ts', 'i', 'ɛ', 'n', 't'];
    const terms = ['insuffizient'];
    const ops = alignTextToPhones('Es ist ungenügend', P, framesWithPauses(P.length, [1, 4]), opts(terms));
    expect(ops).toHaveLength(1);
    expect(ops[0].originalText).toBe('ungenügend');
    expect(ops[0].suggestedText).toBe('insuffizient');
    expect(ops[0].action).toBe('replace');
  });

  it('feuert NICHT auf ein unbekanntes Wort ("Rheumatologin" → nicht "Rheuma")', () => {
    const terms = ['Rheuma'];
    const phones = ['ʁ', 'ɔ', 'ɪ', 'm', 'a'];
    const frames = [0, 0.02, 0.04, 0.06, 0.08];
    const ops = alignTextToPhones('Die Rheumatologin stellt sich vor', phones, frames, opts(terms));
    expect(ops).toEqual([]);
  });

  it('erzeugt kein Fehl-Eingriff durch Orthographie-Rauschen (Patient → ts)', () => {
    // "Patient" ergibt im Text Code 1262, akustisch 1862 (ts) – darf keinen
    // Eingriff auslösen. Nur "Gonarthrose" wird korrigiert.
    const terms = ['Gonalgie', 'Gonarthrose'];
    const ops = alignTextToPhones(
      'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      FULL_PHONES,
      FRAMES,
      opts(terms),
    );
    expect(ops.map((o) => o.originalText)).toEqual(['Gonarthrose']);
  });

  it('liefert leer bei leerer Phone-Kette', () => {
    const terms = ['Gonalgie', 'Gonarthrose'];
    const ops = alignTextToPhones('Eine Gonarthrose', [], [], opts(terms));
    expect(ops).toEqual([]);
  });
});
