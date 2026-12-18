/**
 * Tests: Medikationsschema-Rettungsnetz über die Phone-Kette.
 *
 * Ärzte diktieren Dosierschemata ziffernweise („eins null null"). Das STT
 * schreibt daraus „1,00"/„100", „,500"/„1,500" oder „111". Nur die Phone-Kette
 * verrät, dass drei einzelne Zahlwörter (ohne „komma") gesprochen wurden.
 */

import { findSpokenDosageOccurrences, rescueSpokenDosages } from '@/lib/spokenDosage';
import { rescueSpokenDosagesFromPrefetch } from '@/lib/phonemCorrection';
import { tokenizeTranscriptWithG2p } from '@/lib/germanG2p';
import type { PhonemResult } from '@/lib/phonemSidecar';

function phonesOf(text: string): string[] {
  return tokenizeTranscriptWithG2p(text).flatMap((token) => token.primary);
}

function phonemResult(phones: string[]): PhonemResult {
  return { phones, frames: [], dur: 3, infer_s: 0.4 };
}

function setEnv(vars: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

const SPOKEN_EXAMPLE = `
Therapieempfehlungen ambulante Befundkontrollen Wiedervorstellung
Medikation bei Entlassung
Pantothyroid vierzig Milligramm eins null null
HCT fünfundzwanzig Milligramm einhalb null null
Amlodipin fünf Milligramm eins null null
Olmesartan zwanzig Milligramm eins null null
Dekristol tausend internationale Einheiten eins null null
Novalgin dreißig Tropfen bei Bedarf bis viermal täglich
`;

describe('findSpokenDosageOccurrences', () => {
  it('erkennt eins null null, einhalb null null und eins eins eins', () => {
    const occurrences = findSpokenDosageOccurrences(
      phonesOf('eins null null einhalb null null eins eins eins'),
    );
    expect(occurrences.map((o) => o.formatted)).toEqual(['1-0-0', '1/2-0-0', '1-1-1']);
  });

  it('erkennt „ein halb" getrennt gesprochen als 1/2-Slot', () => {
    const occurrences = findSpokenDosageOccurrences(phonesOf('ein halb null null'));
    expect(occurrences.map((o) => o.formatted)).toEqual(['1/2-0-0']);
  });

  it('erkennt gesprochenes „komma" nicht als Dosierschema', () => {
    expect(findSpokenDosageOccurrences(phonesOf('eins komma null null'))).toEqual([]);
  });

  it('erkennt „einhundert" nicht als Schema', () => {
    expect(findSpokenDosageOccurrences(phonesOf('einhundert'))).toEqual([]);
  });

  it('toleriert ein vom CTC verschlucktes Phone in „eins"', () => {
    const phones = phonesOf('eins null null');
    // /s/ aus „eins" fehlt: aɪ n s n ʊ l n ʊ l -> aɪ n n ʊ l n ʊ l
    phones.splice(2, 1);
    expect(findSpokenDosageOccurrences(phones).map((o) => o.formatted)).toEqual(['1-0-0']);
  });

  it('wertet unbekannte Sidecar-Tokens („??") als Joker, z. B. bei „null"', () => {
    const occurrences = findSpokenDosageOccurrences(
      'aɪ n s n ?? l n ?? l'.split(' '),
    );
    expect(occurrences.map((o) => o.formatted)).toEqual(['1-0-0']);
  });

  it('behandelt auch sonstige unbekannte Phone-Symbole als Joker', () => {
    const occurrences = findSpokenDosageOccurrences(
      'aɪ n s n ɵ l n ɵ l'.split(' '),
    );
    expect(occurrences.map((o) => o.formatted)).toEqual(['1-0-0']);
  });

  it('behandelt Vokale außerhalb des IPA-Vokabulars (z. B. „U") als Joker', () => {
    // Manche Sidecar-Modelle liefern X-SAMPA-artige Tokens (aI, U) statt IPA.
    const occurrences = findSpokenDosageOccurrences('aI n s n U l n U l'.split(' '));
    expect(occurrences.map((o) => o.formatted)).toEqual(['1-0-0']);
  });
});

describe('echte Sidecar-Kette aus dem Online-Betrieb', () => {
  // „Okay, ich diktiere jetzt. Medikation Doppelpunkt Novalgin 10 mg 100,
  //  dann Dekristol 20 mg 110." – Sidecar liefert für „null" das unbekannte
  //  Token `??` und für das zweite „eins" ein /ts/ statt /s/.
  const SIDECAR_PHONES =
    'oː k eː ç d ɪ k t iː r eː ɛ s t m ɛ d iː k a ts j oː n ə d ɔ b ə p ɔ ŋ t ' +
    'n oː v aɪ l ɡ iː n ts eː n m ɪ l ɪ k ɾ a m aɪ n s n ?? l n oː l d a n d eː k ɾ ɪ s t r oː l ' +
    'ts v a n ts ɪ ç m ɪ l ɪ k ɾ a m aɪ n s aɪ n ts n ?? l';
  const TEXT =
    'Okay, ich diktiere jetzt. Medikation Doppelpunkt Novalgin 10 mg 100, dann Dekristol 20 mg 110.';

  it('erkennt 1-0-0 und 1-1-0 trotz „??" und /ts/-Variante', () => {
    const phones = SIDECAR_PHONES.split(' ');
    const occurrences = findSpokenDosageOccurrences(phones);
    expect(occurrences.map((o) => o.formatted)).toEqual(['1-0-0', '1-1-0']);
  });

  it('schreibt beide Schemata im Text um', () => {
    const res = rescueSpokenDosages(TEXT, SIDECAR_PHONES.split(' '));
    expect(res.text).toBe(
      'Okay, ich diktiere jetzt. Medikation Doppelpunkt Novalgin 10 mg 1-0-0, dann Dekristol 20 mg 1-1-0.',
    );
    expect(res.replaced).toBe(2);
  });
});

describe('rescueSpokenDosages', () => {
  it('schreibt verfälschte Schemata im Medikationsabschnitt um', () => {
    const text = [
      'Therapieempfehlungen:',
      'Ambulante Befundkontrollen, Wiedervorstellung am Punkt, um Punkt.',
      '',
      'Medikation bei Entlassung:',
      'Pantothyroid 40 mg 1,00',
      'HCT 25 mg ,500',
      'Amlodipin 5 mg 1,500',
      'Olmesartan 20 mg 100',
      'Dekristol 1000IE 111',
      'Novalgin 30 Tropfen bei Bedarf bis 4x/d',
    ].join('\n');

    const res = rescueSpokenDosages(text, phonesOf(SPOKEN_EXAMPLE));
    expect(res.text).toBe(
      [
        'Therapieempfehlungen:',
        'Ambulante Befundkontrollen, Wiedervorstellung am Punkt, um Punkt.',
        '',
        'Medikation bei Entlassung:',
        'Pantothyroid 40 mg 1-0-0',
        'HCT 25 mg 1/2-0-0',
        'Amlodipin 5 mg 1-0-0',
        'Olmesartan 20 mg 1-0-0',
        'Dekristol 1000IE 1-0-0',
        'Novalgin 30 Tropfen bei Bedarf bis 4x/d',
      ].join('\n'),
    );
    expect(res.replaced).toBe(5);
    expect(res.occurrences).toBe(5);
  });

  it('funktioniert bei einer einzeiligen, komma-getrennten STT-Liste', () => {
    const text =
      'Medikation bei Entlassung: Pantothal 40 mg 1,00, HCT 25 mg 1,500, Amlodipin 5 mg 1,00, ' +
      'Olmesatan 20 mg 1,00, Dekos. Toll 1000 IE 100. Nur wegen 30 Tropfen bei Bedarf bis viermal täglich.';
    const res = rescueSpokenDosages(text, phonesOf(SPOKEN_EXAMPLE));
    expect(res.text).toBe(
      'Medikation bei Entlassung: Pantothal 40 mg 1-0-0, HCT 25 mg 1/2-0-0, Amlodipin 5 mg 1-0-0, ' +
        'Olmesatan 20 mg 1-0-0, Dekos. Toll 1000 IE 1-0-0. Nur wegen 30 Tropfen bei Bedarf bis viermal täglich.',
    );
    expect(res.replaced).toBe(5);
  });

  it('lässt Zahlen außerhalb des Medikationsabschnitts unangetastet', () => {
    const text = [
      'Befund:',
      'Leukozyten 100',
      '',
      'Medikation:',
      'Amlodipin 5 mg 1,00',
    ].join('\n');

    const res = rescueSpokenDosages(
      text,
      phonesOf('Befund Leukozyten hundert Medikation Amlodipin fünf Milligramm eins null null'),
    );
    expect(res.text).toBe(
      ['Befund:', 'Leukozyten 100', '', 'Medikation:', 'Amlodipin 5 mg 1-0-0'].join('\n'),
    );
    expect(res.replaced).toBe(1);
  });

  it('ändert nichts, wenn gesprochen ein Komma vorkam', () => {
    const text = ['Medikation:', 'Amlodipin 5 mg 1,00'].join('\n');
    const res = rescueSpokenDosages(
      text,
      phonesOf('Medikation Amlodipin fünf Milligramm eins komma null null'),
    );
    expect(res.text).toBe(text);
    expect(res.replaced).toBe(0);
  });

  it('ändert nichts außerhalb eines Medikationsabschnitts ohne Einheit', () => {
    const text = 'Leukozyten 100';
    const res = rescueSpokenDosages(text, phonesOf('Leukozyten eins null null'));
    expect(res.text).toBe(text);
    expect(res.skipped).toBe('keine Schema-Kandidaten im Text');
  });

  it('erkennt die Medikationsliste auch ohne Zeilenumbruch (STT-Fließtext)', () => {
    const text =
      'Bei Auftreten von Beschwerden ist eine Wiedervorstellung möglich. Medikation bei Entlassung: ' +
      'Pantothal 40 mg 1,00, HCT 25 mg 1,500, Amlodipin 5 mg 1,00, Olmesatan 20 mg 1,00, Dekos. Toll 1000 IE 100.';
    const res = rescueSpokenDosages(text, phonesOf(SPOKEN_EXAMPLE));
    expect(res.text).toContain('Pantothal 40 mg 1-0-0');
    expect(res.text).toContain('HCT 25 mg 1/2-0-0');
    expect(res.text).toContain('Toll 1000 IE 1-0-0');
    expect(res.replaced).toBe(5);
  });

  it('erkennt das Schema, wenn „12.000 IE“ neben der Einheit steht', () => {
    const text =
      'Medikation bei Entlassung: Pantothol 40 mg 1,00, HCT 25 mg 1,500, Amlodipin 5 mg 1,00, ' +
      'Olmesatan 20 mg 1,00, Dekos. 12.000 IE 100. Nur bei 30 Tropfen bei Bedarf bis viermal täglich.';
    const res = rescueSpokenDosages(text, phonesOf(SPOKEN_EXAMPLE));
    expect(res.text).toContain('Dekos. 12.000 IE 1-0-0');
    expect(res.replaced).toBe(5);
  });

  it('erkennt einen Online-Chunk mit Kontrollwort „Doppelpunkt“', () => {
    const res = rescueSpokenDosages(
      'Medikation Doppelpunkt Dekristol 10 mg 100',
      phonesOf('Medikation Doppelpunkt Dekristol zehn Milligramm eins null null'),
    );
    expect(res.text).toBe('Medikation Doppelpunkt Dekristol 10 mg 1-0-0');
  });

  it('erkennt einen einzelnen Medikamenteneintrag ohne Abschnittstitel (Online-Chunk)', () => {
    const res = rescueSpokenDosages(
      'Pantothal 40 mg 1,00',
      phonesOf('Pantothal vierzig Milligramm eins null null'),
    );
    expect(res.text).toBe('Pantothal 40 mg 1-0-0');
  });

  it('ändert nichts, wenn eine Zahl im Text fehlt (Anzahl weicht ab)', () => {
    const text = ['Medikation:', 'Pantothyroid 40 mg 1,00'].join('\n');
    const res = rescueSpokenDosages(
      text,
      phonesOf('Medikation Pantothyroid vierzig Milligramm eins null null HCT einhalb null null'),
    );
    expect(res.text).toBe(text);
    expect(res.skipped).toBe('Anzahl gesprochener Schemata weicht von der Textliste ab');
    expect(res.formatted).toEqual(['1-0-0', '1/2-0-0']);
  });

  it('löst Joker-Slots anhand der erkannten Zahl auf (111 bleibt 1-1-1, nicht 1-1-0)', () => {
    const res = rescueSpokenDosages(
      'Medikation: Novalgin 10 mg 111',
      'aɪ n s aɪ n s ? ? ?'.split(' '),
    );
    expect(res.text).toBe('Medikation: Novalgin 10 mg 1-1-1');
    expect(res.formatted).toEqual(['1-1-1']);
  });

  it('löst Joker-Slots auch für 100 und 1,00 als 1-0-0 auf', () => {
    for (const candidate of ['100', '1,00']) {
      const res = rescueSpokenDosages(
        `Medikation: Novalgin 10 mg ${candidate}`,
        'aɪ n s ? ? ? ? ? ?'.split(' '),
      );
      expect(res.text).toBe('Medikation: Novalgin 10 mg 1-0-0');
    }
  });

  it('schreibt nicht um, wenn der Joker-Slot der erkannten Zahl widerspricht', () => {
    const text = 'Medikation: Novalgin 10 mg 111';
    const res = rescueSpokenDosages(text, 'aɪ n s aɪ n s n ?? l'.split(' '));
    expect(res.text).toBe(text);
    expect(res.replaced).toBe(0);
    expect(res.skipped).toBe('erkannte Zahl widerspricht Joker-Slot im gesprochenen Schema');
    expect(res.formatted).toEqual(['1-1-0']);
  });
});

describe('rescueSpokenDosagesFromPrefetch', () => {
  const savedEnv = { ...process.env };
  afterEach(() => setEnv(savedEnv));

  it('liefert null, wenn der Phonem-Kanal aus ist', async () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined, PHONEM_MODE: 'full' });
    expect(
      await rescueSpokenDosagesFromPrefetch(
        'Medikation:\nAmlodipin 5 mg 1,00',
        Promise.resolve(phonemResult(phonesOf('Medikation Amlodipin fünf Milligramm eins null null'))),
      ),
    ).toBeNull();
  });

  it('liefert null im Modus detect (Trockenlauf)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'detect' });
    expect(
      await rescueSpokenDosagesFromPrefetch(
        'Medikation:\nAmlodipin 5 mg 1,00',
        Promise.resolve(phonemResult(phonesOf('Medikation Amlodipin fünf Milligramm eins null null'))),
      ),
    ).toBeNull();
  });

  it('setzt das Schema im Modus full', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await rescueSpokenDosagesFromPrefetch(
      'Medikation:\nAmlodipin 5 mg 1,00',
      Promise.resolve(phonemResult(phonesOf('Medikation Amlodipin fünf Milligramm eins null null'))),
    );
    expect(res?.text).toBe('Medikation:\nAmlodipin 5 mg 1-0-0');
  });
});
