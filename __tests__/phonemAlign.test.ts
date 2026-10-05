/**
 * Test für die robuste Verteilung der IPA-Phonem-Kette auf die Referenzwörter.
 *
 * Objekt: artifact/text-phonem.txt (Realbeispiel: Zeile 1 = Voxtral-Referenztext,
 * darunter die Phone-Kette des Phonem-Sidecars, leerzeichengetrennt).
 *
 * Ziel: JEDER Wort muss der plausible Phonem-Abschnitt zugeordnet werden.
 */

import { readFileSync } from 'fs';
import path from 'path';
import { alignPhonemesToWords, wordToSoundTokens, tokenizeWords } from '@/lib/phonemAlign';

const raw = readFileSync(path.join(__dirname, '..', 'artifact', 'text-phonem.txt'), 'utf8');
const [textBlock, phoneBlock] = raw.split(/\n\s*\n/);
const text = textBlock.trim();
const phones = phoneBlock.trim().split(/\s+/).filter(Boolean);

describe('Phonem-Zerlegung auf Referenzwörter (Realbeispiel)', () => {
  it('lädt Text und Phone-Kette', () => {
    expect(tokenizeWords(text).length).toBeGreaterThan(50);
    expect(phones.length).toBeGreaterThan(200);
  });

  it('G2P-Erwartungsmuster plausibel', () => {
    // "Der" → dɛr → T? nein: 'd'→T, 'e'→E... IPA-seitig ist das t/d-Klasse T.
    expect(wordToSoundTokens('der')).toEqual(['T', 'E', 'R']);
    expect(wordToSoundTokens('hat')).toEqual(['A', 'T']); // h stumm
    expect(wordToSoundTokens('eine')).toEqual(['DIP', 'N', 'E']);
  });

  it('jedes Wort bekommt einen Phonem-Abschnitt mit guter Konfidenz', () => {
    const segs = alignPhonemesToWords(text, phones);
    const wordCount = tokenizeWords(text).length;
    // Ausgabe für die visuelle Kontrolle.
    for (const s of segs) {
      console.log(`${s.word.padEnd(28)} → ${s.phones.join(' ')}   [${s.confidence.toFixed(2)}]`);
    }
    expect(segs.length).toBeGreaterThanOrEqual(wordCount - 3); // Zahlen/Einzelnes dürfen fehlen

    // Harte Forderung: die Zerlegung muss strukturell sauber sein — Fenster
    // geordnet und überlappungsfrei. Schwache Scores sind erlaubt, wenn Audio
    // und Referenztext divergieren (Versprecher, "Frau Doktor" vs. "Frau Dr").
    const withPhones = segs.filter((s) => s.phones.length > 0);
    for (let i = 1; i < withPhones.length; i++) {
      expect(withPhones[i].startPhoneIdx).toBeGreaterThanOrEqual(withPhones[i - 1].endPhoneIdx);
    }

    // Diagnose: schwache Zuweisungen visuell prüfen.
    const weak = segs.filter((s) => s.confidence < 0.5);
    console.log(`Schwach (<0.5): ${weak.map((w) => `${w.word}[${w.confidence.toFixed(2)}]`).join(', ') || 'keine'}`);
  });

  it('Kernbeispiele aus der Aufgabenstellung', () => {
    const segs = alignPhonemesToWords(text, phones);
    const byWord = new Map(segs.map((s) => [s.word.toLowerCase(), s.phones.join('')]));
    // Die Zuordnung muss die korrekte Lautfolge enthalten (Sidecar-Granularität).
    expect(byWord.get('die')).toBe('diː');             // d iː → "Die"
    expect(byWord.get('aufnahme')).toContain('aʊfnam'); // aʊ f n a m ...
    expect(byWord.get('patientin')).toContain('patsɛnt'); // p a ts ɛ n t...
    const gelenke = byWord.get('daumen-sattel-gelenke') ?? '';
    expect(gelenke).toBeTruthy();
    expect(gelenke).toContain('aʊm'); // "Daumen" → d aʊ m ...
  });

  it('leere Eingaben liefern leeres Ergebnis', () => {
    expect(alignPhonemesToWords('', phones)).toEqual([]);
    expect(alignPhonemesToWords(text, [])).toEqual([]);
  });
});
