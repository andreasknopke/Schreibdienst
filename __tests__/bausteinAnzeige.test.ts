/**
 * Genau **eine** Anzeige für den aktiven Baustein (gemeldet 22.10.2026).
 *
 * Fehlerbild: Nach dem Öffnen einer Vorlage erschien „Aktiver Baustein“ sowohl
 * zentral (grüne Box) als auch seitlich (Karte in der Werkzeugleiste).
 *
 * Ursache: Ticket 02 machte den Baustein während des Füll-Modus zum aktiven
 * Baustein; die Karte wird im Füll-Modus zusätzlich immer seitlich gezeigt.
 * Beide Anzeigen entschieden unabhängig voneinander.
 *
 * Deshalb entscheidet jetzt `bausteinAnzeige`. Der Kern dieser Tests ist die
 * Vollständigkeit: **Jede** Kombination der Eingaben liefert genau ein
 * Ergebnis — zwei gleichzeitig sind nicht darstellbar.
 */
import { bausteinAnzeige, type BausteinAnzeigeInput } from '@/lib/bausteinAnzeige';

/** Alle 16 Kombinationen der vier Schalter. */
const alleFaelle: BausteinAnzeigeInput[] = [];
for (const hasActiveBaustein of [false, true]) {
  for (const hasRecognition of [false, true]) {
    for (const fillMode of [false, true]) {
      for (const location of ['center', 'side'] as const) {
        alleFaelle.push({ hasActiveBaustein, hasRecognition, fillMode, location });
      }
    }
  }
}

const beschreibung = (input: BausteinAnzeigeInput) =>
  `aktiv=${input.hasActiveBaustein} karte=${input.hasRecognition} fuell=${input.fillMode} ort=${input.location}`;

describe('bausteinAnzeige — genau eine Anzeige', () => {
  it('liefert für jede Kombination genau ein Ergebnis', () => {
    expect(alleFaelle).toHaveLength(16);
    for (const input of alleFaelle) {
      const ziel = bausteinAnzeige(input);
      expect(['green-box', 'card', 'none']).toContain(ziel.kind);
      expect(['center', 'side']).toContain(ziel.place);
    }
  });

  it('zeigt im Füll-Modus die Karte und nicht zusätzlich die grüne Box', () => {
    // Der gemeldete Fehler: Vorlage geöffnet → Füll-Modus → zwei Anzeigen.
    for (const location of ['center', 'side'] as const) {
      expect(
        bausteinAnzeige({
          hasActiveBaustein: true,
          hasRecognition: true,
          fillMode: true,
          location,
        }).kind,
      ).toBe('card');
    }
  });

  it('lässt den Füll-Modus am gewählten Ort stehen', () => {
    // Wunsch 26.10.2026: Die Vorschau im Füll-Modus war fest seitlich und blau
    // und ließ sich nicht in die Mitte holen — sie ist aber derselbe Baustein
    // wie die grüne Box.
    const basis = { hasActiveBaustein: true, hasRecognition: true, fillMode: true } as const;
    expect(bausteinAnzeige({ ...basis, location: 'center' })).toEqual({
      kind: 'card',
      place: 'center',
    });
    expect(bausteinAnzeige({ ...basis, location: 'side' })).toEqual({
      kind: 'card',
      place: 'side',
    });
  });

  it('zeigt zentral die grüne Box, seitlich die Karte', () => {
    const basis = { hasActiveBaustein: true, hasRecognition: true, fillMode: false };
    expect(bausteinAnzeige({ ...basis, location: 'center' })).toEqual({
      kind: 'green-box',
      place: 'center',
    });
    expect(bausteinAnzeige({ ...basis, location: 'side' })).toEqual({
      kind: 'card',
      place: 'side',
    });
  });

  it('zeigt nichts ohne aktiven Baustein und ohne Vorschau', () => {
    for (const location of ['center', 'side'] as const) {
      expect(
        bausteinAnzeige({
          hasActiveBaustein: false,
          hasRecognition: false,
          fillMode: false,
          location,
        }).kind,
      ).toBe('none');
    }
  });

  it('zeigt ohne aktiven Baustein nie die grüne Box', () => {
    for (const input of alleFaelle) {
      if (!input.hasActiveBaustein) expect(bausteinAnzeige(input).kind).not.toBe('green-box');
    }
  });

  it('zeigt ohne Vorschau-Sicht nie die Karte', () => {
    for (const input of alleFaelle) {
      if (!input.hasRecognition) expect(bausteinAnzeige(input).kind).not.toBe('card');
    }
  });

  it('ist eine reine Funktion: gleiche Eingabe, gleiche Ausgabe', () => {
    for (const input of alleFaelle) {
      expect(bausteinAnzeige({ ...input })).toEqual(bausteinAnzeige({ ...input }));
    }
  });
});
