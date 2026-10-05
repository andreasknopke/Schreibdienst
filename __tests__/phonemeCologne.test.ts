/**
 * Tests: Kölner Phonetik auf IPA-Phonemen.
 *
 * Kernidee: die Phone werden über die Kölner Ziffernklassen in denselben Code
 * umgerechnet wie die Textwörter, dann im Wörterbuch-Index nachgeschlagen.
 */

import {
  cologneFromPhonemes,
  phoneToKpDigits,
  buildKpTermIndex,
  scanPhonemesForTerms,
  findCorrespondingWord,
  isConfusable,
  decisionsFromPhonemeMatches,
  type PhonemeDictMatch,
} from '@/lib/phonemeCologne';
import { colognePhonetic, buildPhoneticIndex } from '@/lib/phoneticMatch';

// Phone der Aufnahme aus dem Server-Log (Ausschnitt).
const GONALGIE_PHONES = ['ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː'];
const GONARTHROSE_PHONES = ['ɡ', 'ɔ', 'n', 'a', 'r', 't', 'r', 'o', 'z', 'ə'];

describe('phoneToKpDigits', () => {
  it('mappt Vokale auf 0', () => {
    for (const v of ['a', 'ɔ', 'aɪ', 'iː', 'ɛ', 'ə']) {
      expect(phoneToKpDigits(v)).toEqual([0]);
    }
  });
  it('mappt Konsonanten nach KP-Klasse', () => {
    expect(phoneToKpDigits('ɡ')).toEqual([4]);
    expect(phoneToKpDigits('n')).toEqual([6]);
    expect(phoneToKpDigits('l')).toEqual([5]);
    expect(phoneToKpDigits('r')).toEqual([7]);
    expect(phoneToKpDigits('ts')).toEqual([8]);
    expect(phoneToKpDigits('ts')).toEqual([8]);
  });
  it('ignoriert h/j', () => {
    expect(phoneToKpDigits('h')).toEqual([]);
    expect(phoneToKpDigits('j')).toEqual([]);
  });
});

describe('cologneFromPhonemes', () => {
  it('ergibt für Gonalgie-Phone den GLEICHEN Code wie colognePhonetic("Gonalgie")', () => {
    expect(cologneFromPhonemes(GONALGIE_PHONES)).toBe('4654');
    expect(colognePhonetic('Gonalgie')).toBe('4654');
    expect(cologneFromPhonemes(GONALGIE_PHONES)).toBe(colognePhonetic('Gonalgie'));
  });

  it('ergibt für Gonarthrose-Phone den Code von colognePhonetic("Gonarthrose")', () => {
    expect(cologneFromPhonemes(GONARTHROSE_PHONES)).toBe(colognePhonetic('Gonarthrose'));
  });

  it('unterscheidet Gonalgie (4654) klar von Gonarthrose (467278)', () => {
    expect(cologneFromPhonemes(GONALGIE_PHONES)).not.toBe(cologneFromPhonemes(GONARTHROSE_PHONES));
    expect(cologneFromPhonemes(GONALGIE_PHONES)).toBe('4654');
    expect(cologneFromPhonemes(GONARTHROSE_PHONES)).toBe('467278');
  });

  it('liefert leer für leere Eingabe', () => {
    expect(cologneFromPhonemes([])).toBe('');
  });
});

describe('buildKpTermIndex + scanPhonemesForTerms', () => {
  const terms = ['Gonalgie', 'Gonarthrose', 'Gonarthritis', 'Kniegelenk'];
  const index = buildKpTermIndex(terms);

  it('Index enthält Gonalgie unter Code 4654', () => {
    expect(index.get('4654')?.map((e) => e.term)).toContain('Gonalgie');
  });

  it('findet Gonalgie in einer längeren Phone-Kette (voller Satz)', () => {
    // Voller Satz aus dem Log: "Der Patient hat eine Gonalgie des rechten Kniegelenks"
    const phones = [
      'd', 'ɛ', 'ɾ', 'p', 'a', 'ts', 'eː', 'a', 'n', 't', 'h', 'a',
      't', 'aɪ', 'n', 'ɜ', 'ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː',
      'd', 'ə', 's', 'r', 'ɛ', 'ç', 't', 'ə', 'n', 'k', 'n', 'iː', 'ɡ', 'ə', 'l', 'ɛ', 'ŋ', 's',
    ];
    const matches = scanPhonemesForTerms(phones, index);
    expect(matches.map((m) => m.term)).toContain('Gonalgie');
    // Gonarthrose darf NICHT gefunden werden (Akustik enthält kein "arthrose").
    expect(matches.map((m) => m.term)).not.toContain('Gonarthrose');
  });

  it('findet nichts, wenn die Akustik den Term nicht enthält', () => {
    const matches = scanPhonemesForTerms(GONARTHROSE_PHONES, buildKpTermIndex(['Gonalgie']));
    expect(matches).toEqual([]);
  });
});

describe('isConfusable', () => {
  it('erkennt Gonalgie/Gonarthrose als verwechselbar', () => {
    expect(isConfusable('Gonalgie', 'Gonarthrose')).toBe(true);
    expect(isConfusable('Gonarthrose', 'Gonalgie')).toBe(true);
  });
  it('verwirft Rauschfälle aus dem Log', () => {
    // Diese Paare erzeugte der frühere, zu lockere Abgleich.
    expect(isConfusable('nodal', 'Normal')).toBe(false);
    expect(isConfusable('Mitose', 'Mittellinienverlagerung')).toBe(false);
    expect(isConfusable('DNase', 'Das')).toBe(false);
    expect(isConfusable('Zoonose', 'Zyanose')).toBe(false); // verschiedene Terme
  });
});

describe('scanPhonemesForTerms – Rauschunterdrückung', () => {
  it('ignoriert kurze Akronym-Terme (Code-Kollisionen)', () => {
    // "MR", "mg", "RR" haben winzige Codes und würden in jeder Kette treffen.
    const idx = buildKpTermIndex(['MR', 'RR', 'mg', 'ml']);
    const matches = scanPhonemesForTerms(GONALGIE_PHONES, idx, { minLetters: 5 });
    expect(matches).toEqual([]);
  });

  it('ignoriert Terme mit zu kurzem Kölner-Code (2–3 Ziffern)', () => {
    // "Rheuma" hat Code "76" (2 Ziffern) und kollidiert massenhaft – wird
    // standardmäßig übersprungen. Nur mit minCodeLength 1 wird es gefunden.
    const RHEUMA_PHONES = ['ʁ', 'ɔ', 'ɪ', 'm', 'a'];
    const idx = buildKpTermIndex(['Rheuma']);
    expect(scanPhonemesForTerms(RHEUMA_PHONES, idx)).toEqual([]);
    expect(scanPhonemesForTerms(RHEUMA_PHONES, idx, { minCodeLength: 1 }).map((m) => m.term)).toContain('Rheuma');
  });
});

describe('findCorrespondingWord', () => {
  it('ordnet dem Term Gonalgie das geschriebene Gonarthrose zu', () => {
    expect(findCorrespondingWord('Der Patient hat eine Gonarthrose des Knies', 'Gonalgie'))
      .toBe('Gonarthrose');
  });
});

describe('decisionsFromPhonemeMatches', () => {
  // Beide Begriffe im Wörterbuch (Nutzer-Szenario).
  const terms = ['Gonalgie', 'Gonarthrose'];
  const index = buildKpTermIndex(terms);
  const phones = [
    'd', 'ɛ', 'ɾ', 'p', 'a', 'ts', 'eː', 'a', 'n', 't', 'h', 'a',
    't', 'aɪ', 'n', 'ɜ', 'ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː',
    'd', 'ə', 's', 'r', 'ɛ', 'ç', 't', 'ə', 'n',
  ];
  const matches = scanPhonemesForTerms(phones, index);
  // SCHIEDSRICHTER-GATE: beide Begriffe sind Selbsttreffer im Wörterbuch.
  const textIndex = buildPhoneticIndex(terms.map((t) => ({ wrong: t, correct: t })));

  it('Phonem gewinnt: Text Gonarthrose → Gonalgie wird ERSETZT (full)', () => {
    const ops = decisionsFromPhonemeMatches(
      'Der Patient hat eine Gonarthrose des rechten Kniegelenks',
      matches,
      { terms, mode: 'full', textIndex },
    );
    const op = ops.find((o) => o.originalText === 'Gonarthrose');
    expect(op).toBeDefined();
    expect(op!.suggestedText).toBe('Gonalgie');
    expect(op!.action).toBe('replace'); // Phonem immer vorziehen
  });

  it('deterministisch ohne Nutzerauswahl: keine Klammer-Option', () => {
    const ops = decisionsFromPhonemeMatches('Eine Gonarthrose', matches, { terms, mode: 'full', textIndex });
    // genau eine Operation, kein 'mark'/'suggest'
    expect(ops).toHaveLength(1);
    expect(ops[0].action).toBe('replace');
  });

  it('mode=detect trocknet: nur markieren, nicht ersetzen', () => {
    const ops = decisionsFromPhonemeMatches('Eine Gonarthrose', matches, { terms, mode: 'detect', textIndex });
    expect(ops.find((o) => o.originalText === 'Gonarthrose')?.action).toBe('mark');
  });

  it('überspringt Terme, die schon richtig im Text stehen', () => {
    const gonalgieMatches = scanPhonemesForTerms(GONALGIE_PHONES, index);
    const ops = decisionsFromPhonemeMatches(
      'Der Patient hat eine Gonalgie des Knies',
      gonalgieMatches,
      { terms, mode: 'full', textIndex },
    );
    expect(ops).toEqual([]);
  });

  it('bestätigt das Phonem das geschriebene Wort, wird NICHT ersetzt (Infiltrate)', () => {
    // Realfall: Akustik "ɪ n f ɪ l t r ɑː t ə" → Code 0635272 → Infiltrate (im
    // Wörterbuch). "infaust" hat denselben Anfangs-Code 0638 und passte zuvor
    // fälschlich als "verwechselbar" – darf aber NICHTS tun, weil das Phonem
    // das geschriebene Wort selbst bestätigt.
    const words = ['Infiltrate', 'infaust'];
    const idx = buildKpTermIndex(words);
    const phonPhones = ['ɪ', 'n', 'f', 'ɪ', 'l', 't', 'r', 'ɑː', 't', 'ə'];
    const ms = scanPhonemesForTerms(phonPhones, idx);
    // "Infiltrate" ist in den Treffern …
    expect(ms.map((m) => m.term)).toContain('Infiltrate');
    const wordTextIndex = buildPhoneticIndex(words.map((w) => ({ wrong: w, correct: w })));
    // … und deshalb bleibt der Text unverändert.
    const ops = decisionsFromPhonemeMatches(
      'keine Infiltrate',
      ms,
      { terms: words, mode: 'full', textIndex: wordTextIndex },
    );
    expect(ops).toEqual([]);
  });
});

describe('decisionsFromPhonemeMatches – Schiedsrichter-Gate', () => {
  // Simuliert: die Akustik enthält "Rheuma" (Code 76). Das Wörterbuch kennt nur
  // "Rheuma" – "Rheumatologin" hingegen nicht.
  const rheumaMatch = (): PhonemeDictMatch => ({
    term: 'Rheuma',
    code: '76',
    startPhoneIdx: 0,
    endPhoneIdx: 4,
    atSeconds: 0,
    phoneCount: 4,
  });
  const terms = ['Rheuma'];

  it('feuert NICHT auf ein unbekanntes Wort ("Rheumatologin" → nicht "Rheuma")', () => {
    const textIndex = buildPhoneticIndex(terms.map((t) => ({ wrong: t, correct: t })));
    const ops = decisionsFromPhonemeMatches(
      'Die Rheumatologin stellt sich vor',
      [rheumaMatch()],
      { terms, mode: 'full', textIndex },
    );
    expect(ops).toEqual([]);
  });

  it('ohne Gate würde "Rheumatologin" → "Rheuma" passieren (Kontrollfall)', () => {
    // Ohne textIndex (Gate) feuert der Schiedsrichter – genau das verhindert das Gate.
    const ops = decisionsFromPhonemeMatches(
      'Die Rheumatologin stellt sich vor',
      [rheumaMatch()],
      { terms, mode: 'full' },
    );
    expect(ops.map((o) => `${o.originalText}→${o.suggestedText}`)).toContain('Rheumatologin→Rheuma');
  });

  it('feuert NICHT auf ein unbekanntes Wort ("Schulungsunterlagen")', () => {
    const textIndex = buildPhoneticIndex(terms.map((t) => ({ wrong: t, correct: t })));
    const ops = decisionsFromPhonemeMatches(
      'Die Schulungsunterlagen sind vorbereitet',
      [rheumaMatch()],
      { terms, mode: 'full', textIndex },
    );
    expect(ops).toEqual([]);
  });
});
