/**
 * Tests: deutsches/medizinisches Regel-G2P.
 *
 * Geprüft werden die für die Verwechslungserkennung entscheidenden
 * Eigenschaften – nicht eine linguistisch perfekte Transkription:
 *  - Koda-/r/ erzeugt Varianten mit ʁ und ɐ,
 *  - Diphthonge/Affrikaten erzeugen auch gesplittete Varianten,
 *  - Minimalpaare unterscheiden sich in der Phone-Anzahl.
 */

import {
  wordToIpaVariants,
  wordToPrimaryIpa,
  tokenizeTranscriptWithG2p,
  __clearG2pCache,
} from '@/lib/germanG2p';

describe('wordToPrimaryIpa', () => {
  it('liefert für Arteria 7 Phone (inkl. Vokal zwischen t und r)', () => {
    const phones = wordToPrimaryIpa('Arteria');
    expect(phones).toHaveLength(7);
    expect(phones[0]).toBe('a');
    expect(phones).toContain('t');
    expect(phones).toContain('ʁ');
  });

  it('liefert für Atria nur 5 Phone', () => {
    const phones = wordToPrimaryIpa('Atria');
    expect(phones).toHaveLength(5);
    expect(phones).toEqual(['a', 't', 'ʁ', 'ɪ', 'a']);
  });

  it('unterscheidet Arteria und Atria in der Phone-Anzahl', () => {
    expect(wordToPrimaryIpa('Arteria').length).toBeGreaterThan(wordToPrimaryIpa('Atria').length);
  });

  it('transkribiert Gonarthrose und Gonalgie unterschiedlich', () => {
    expect(wordToPrimaryIpa('Gonarthrose').length).toBe(10);
    expect(wordToPrimaryIpa('Gonalgie').length).toBe(7);
    expect(wordToPrimaryIpa('Gonarthrose')).not.toEqual(wordToPrimaryIpa('Gonalgie'));
  });

  it('liefert leer für leere Eingabe', () => {
    expect(wordToPrimaryIpa('')).toEqual([]);
    expect(wordToPrimaryIpa('---')).toEqual([]);
  });
});

describe('wordToIpaVariants', () => {
  it('enthält für Arteria sowohl konsonantisches als auch vokalisiertes r', () => {
    const variants = wordToIpaVariants('Arteria');
    expect(variants.length).toBeGreaterThan(1);
    const strings = variants.map((v) => v.join(' '));
    expect(strings.some((s) => s.includes('ʁ'))).toBe(true);
    expect(strings.some((s) => s.includes('ɐ'))).toBe(true);
    // Alle Varianten haben die gleiche Silbenzahl (7 Phone).
    for (const v of variants) expect(v).toHaveLength(7);
  });

  it('liefert Diphthong sowohl als Einzellaut als auch gesplittet', () => {
    const variants = wordToIpaVariants('Hausarzt');
    const strings = variants.map((v) => v.join(' '));
    expect(strings.some((s) => s.includes('aʊ'))).toBe(true);
    expect(strings.some((s) => s.includes('a ʊ'))).toBe(true);
  });

  it('deckelt die Variantenzahl', () => {
    const variants = wordToIpaVariants('Verwirrungszustandsbeschreibung');
    expect(variants.length).toBeLessThanOrEqual(6);
    expect(variants.length).toBeGreaterThan(0);
  });

  it('verarbeitet Umlaute', () => {
    expect(wordToPrimaryIpa('Ödem')[0].startsWith('ø')).toBe(true);
    expect(wordToPrimaryIpa('Übelkeit').length).toBeGreaterThan(3);
  });
});

describe('tokenizeTranscriptWithG2p', () => {
  afterEach(() => __clearG2pCache());

  it('liefert Wörter mit Offsets und Varianten', () => {
    const text = 'Stenose der Arteria carotis';
    const tokens = tokenizeTranscriptWithG2p(text);
    expect(tokens.map((t) => t.word)).toEqual(['Stenose', 'der', 'Arteria', 'carotis']);
    const arteria = tokens[2];
    expect(text.slice(arteria.start, arteria.end)).toBe('Arteria');
    expect(arteria.variants.length).toBeGreaterThan(0);
    expect(arteria.normalized).toBe('arteria');
  });

  it('ignoriert Satzzeichen und Zahlen', () => {
    const tokens = tokenizeTranscriptWithG2p('Befund: 3 Atria, 2 Arterien.');
    expect(tokens.map((t) => t.word)).toEqual(['Befund', 'Atria', 'Arterien']);
  });
});
