/**
 * Abschnitte einer Briefvorlage — die Gliederung, gelesen aus dem Text.
 *
 * **Idee.** Eine Briefvorlage gliedert sich in Abschnitte (Anamnese, Befund,
 * Testergebnisse). Die Gliederung steht als **Marker im Text**: eine Zeile, die
 * nur aus dem Namen und einem Doppelpunkt besteht.
 *
 *     Anamnese:
 *     Der Patient berichtet über ein Trauma.
 *
 *     Befund:
 *     Unauffälliger Untersuchungsbefund.
 *
 * **Warum im Text und nicht in einer Tabelle.** Der Text der Vorlage *ist* der
 * Brief. Stünde die Gliederung zusätzlich in der Datenbank, gäbe es zwei Quellen,
 * die auseinanderlaufen können (Marker verschoben, Abschnitt gelöscht). Siehe
 * `docs/adr/0001-abschnitte-als-marker.md`.
 *
 * **Die Regel ist nicht neu.** Sie entscheidet seit jeher beim PDF- und
 * Word-Export, was als Überschrift formatiert wird — dort steht sie zweimal
 * (`lib/exportPdf.ts`, `lib/formatMedical.ts`, identisch). Hier ist sie
 * einziges Vorkommen, damit Anzeige und Auswertung nicht auseinanderlaufen.
 *
 * **Kein Scheinabschnitt aus Brieftext.** `Diagnose: Gonarthrose` ist **kein**
 * Marker, denn hinter dem Doppelpunkt steht Inhalt. Nur eine Zeile, die
 * ausschließlich aus dem Namen besteht, gliedert.
 *
 * Reine Textlogik ohne React, DB oder Parser-Abhängigkeit — dadurch testbar.
 */

/**
 * Die Marker-Regel. Bewusst **wörtlich** die des Exports: Eine zweite, leicht
 * abweichende Regel wäre genau die Doppelquelle, die dieses Modul verhindern soll.
 *
 * - Großbuchstabe am Anfang, Name mindestens drei Zeichen
 * - nichts hinter dem Doppelpunkt außer Leerraum (deshalb kein Brieftext-Match)
 * - führender Leerraum ist **nicht** erlaubt (Grenze beim Einlesen von PDFs)
 */
const SECTION_MARKER_PATTERN = /^([A-ZÄÖÜ][\wÄÖÜäöüß ]{2,}):\s*$/;

/**
 * Ein Abschnitt einer Briefvorlage.
 *
 * Die beiden Bereiche sind getrennt, weil sie verschiedene Dinge sind: Der
 * Marker bleibt als Überschrift stehen und wird **nie** verändert; der Inhalt
 * ist der Bereich, an dessen Ende die gewählten Sätze eingefügt werden.
 */
export interface TemplateSection {
  /** Der Name des Abschnitts, ohne Doppelpunkt (`Anamnese`). */
  name: string;
  /** Zeichenindex des Zeilenanfangs der Markerzeile. */
  markerStart: number;
  /** Zeichenindex direkt hinter der Markerzeile (Anfang des Inhalts). */
  bodyStart: number;
  /**
   * Zeichenindex, an dem der Inhalt endet: Anfang des nächsten Markers, beim
   * letzten Abschnitt das Ende des Texts. Hier gehören die gewählten Sätze hin.
   */
  bodyEnd: number;
}

/**
 * Ist diese Zeile ein Abschnitts-Marker? Gibt den Namen zurück oder `null`.
 *
 * Erwartet eine **einzelne** Zeile ohne Zeilenumbruch.
 *
 * **Einziger Unterschied zu den alten Kopien** (gegengeprüft über 26 Proben):
 * Der Name wird getrimmt. `Anamnese :` liefert hier `Anamnese`, vorher
 * `Anamnese ` (mit Leerzeichen). Beim Export war das unsichtbar (eine
 * Überschrift mit Leerzeichen am Ende rendert gleich); für uns ist es nötig,
 * weil der Name als **Schlüssel** dient: Der Satz speichert seinen Abschnitt als
 * Name, und `Anamnese` muss dabei `Anamnese` treffen.
 */
export function isSectionMarkerLine(line: string): string | null {
  const match = line.match(SECTION_MARKER_PATTERN);
  return match ? match[1].trim() : null;
}

/**
 * Liest die Abschnitte einer Vorlage in der Reihenfolge des Texts.
 *
 * Text **vor** dem ersten Marker ist kein Abschnitt: Er gehört zum Briefkopf
 * oder ist Fließtext. Sätze ohne Abschnitt kommen deshalb ans Ende der Vorlage
 * (siehe `docs/adr/0003-saetze-ans-abschnittsende.md`).
 *
 * Doppelte Namen werden **nicht** verschluckt — beide Marker erscheinen. Ein
 * doppelter Name ist ein Eingabefehler und wird in der Oberfläche gemeldet, nicht
 * hier stillschweigend bereinigt.
 */
export function parseSectionMarkers(content: string): TemplateSection[] {
  if (!content) return [];

  // Marker mit ihren Offsets einsammeln. `split('\n')` genügt: Ein `\r` bleibt
  // am Zeilenende stehen und wird von der Marker-Regel (`\s*$`) toleriert.
  const markers: Array<{ name: string; markerStart: number; bodyStart: number }> = [];
  let offset = 0;
  for (const line of content.split('\n')) {
    const name = isSectionMarkerLine(line);
    if (name) {
      markers.push({
        name,
        markerStart: offset,
        // +1 für den Zeilenumbruch; am Textende gibt es keinen, deshalb begrenzen.
        bodyStart: Math.min(offset + line.length + 1, content.length),
      });
    }
    offset += line.length + 1;
  }

  return markers.map((marker, index) => ({
    name: marker.name,
    markerStart: marker.markerStart,
    bodyStart: marker.bodyStart,
    bodyEnd: index + 1 < markers.length ? markers[index + 1].markerStart : content.length,
  }));
}
