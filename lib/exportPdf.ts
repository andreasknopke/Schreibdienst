"use client";

import { jsPDF } from 'jspdf';
import { buildRichTextSegments, type RichTextFormatRange } from '@/lib/richTextFormatting';

/**
 * Erzeugt das Dokument direkt als PDF-Datei im Browser und lädt sie herunter.
 *
 * Hintergrund: `window.print()` zeigt immer den Druckdialog des Systems, der
 * nicht unterdrückt werden kann. Für einen direkten Export wird das PDF daher
 * hier gesetzt. Der Text bleibt dabei markierbar und durchsuchbar (kein
 * Bild-Rendering).
 */

// A4, Ränder und Schrift wie in der bisherigen Druckvorlage
// (siehe printRichText in app/page.tsx): 2 cm Rand, Times 12 pt, 1,5-zeilig.
const MARGIN_MM = 20;
const FONT_SIZE_PT = 12;
const TITLE_FONT_SIZE_PT = 16;
const LINE_HEIGHT_MM = FONT_SIZE_PT * 1.5 * 0.352778; // 12 pt × 1,5 ≈ 6,35 mm
const TITLE_FONT = 'times';
const BODY_FONT = 'times';
const UNDERLINE_OFFSET_MM = 0.6;

type Token = {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
};

function fontStyleFor(bold: boolean, italic: boolean): string {
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

/**
 * Zerlegt eine Zeile in Wort-Tokens mit ihrer Formatierung. Die Tokens werden
 * an Formatgrenzen getrennt, damit gemischte Auszeichnungen erhalten bleiben.
 */
function tokenizeLine(line: string, formats: RichTextFormatRange[]): Token[] {
  if (!line) return [];

  const segments = buildRichTextSegments(line, formats);
  const tokens: Token[] = [];

  for (const segment of segments) {
    // Leerzeichen bleiben erhalten, damit die Wortabstände stimmen.
    const parts = segment.text.split(/(\s+)/).filter((part) => part.length > 0);
    for (const part of parts) {
      tokens.push({
        text: part,
        bold: Boolean(segment.bold),
        italic: Boolean(segment.italic),
        underline: Boolean(segment.underline),
      });
    }
  }

  return tokens;
}

/**
 * Verschiebt die Formatbereiche eines Dokuments auf den Ausschnitt einer Zeile.
 * `lineStart` ist der Offset der Zeile im Gesamttext.
 */
function formatsForLine(
  formats: RichTextFormatRange[],
  lineStart: number,
  lineLength: number,
): RichTextFormatRange[] {
  const lineEnd = lineStart + lineLength;
  return formats
    .filter((range) => range.end > lineStart && range.start < lineEnd)
    .map((range) => ({
      ...range,
      start: Math.max(0, range.start - lineStart),
      end: Math.min(lineLength, range.end - lineStart),
    }))
    .filter((range) => range.end > range.start);
}

/** Überschrift im Stil von `ensureSections` / dem .docx-Export. */
function isHeadingLine(line: string): string | null {
  const match = line.match(/^([A-ZÄÖÜ][\wÄÖÜäöüß ]{2,}):\s*$/);
  return match ? match[1] : null;
}

export function exportPdf(
  text: string,
  mode: 'arztbrief' | 'befund',
  formats: RichTextFormatRange[] = [],
): void {
  const title = mode === 'befund' ? 'Befundbericht' : 'Arztbrief';

  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN_MM * 2;
  // Unterkante, ab der eine neue Seite begonnen wird.
  const bottomLimit = pageHeight - MARGIN_MM;

  // `y` ist die Grundlinie der aktuellen Zeile.
  let y = MARGIN_MM + LINE_HEIGHT_MM;

  const startNewPage = () => {
    doc.addPage();
    y = MARGIN_MM + LINE_HEIGHT_MM;
  };

  // Titel
  doc.setFont(TITLE_FONT, 'bold');
  doc.setFontSize(TITLE_FONT_SIZE_PT);
  doc.text(title, MARGIN_MM, y);
  y += LINE_HEIGHT_MM * 1.6;

  doc.setFontSize(FONT_SIZE_PT);

  const lines = text.split('\n');
  let offset = 0;

  for (const rawLine of lines) {
    const lineStart = offset;
    offset += rawLine.length + 1; // +1 für das entfernte '\n'

    if (y > bottomLimit) startNewPage();

    const line = rawLine.trimEnd();
    const heading = isHeadingLine(line);

    if (heading) {
      // Etwas Luft über der Überschrift, sofern sie nicht am Seitenanfang steht.
      if (y > MARGIN_MM + LINE_HEIGHT_MM * 1.5) y += LINE_HEIGHT_MM * 0.5;
      doc.setFont(BODY_FONT, 'bold');
      doc.text(heading, MARGIN_MM, y);
      doc.setFont(BODY_FONT, 'normal');
      y += LINE_HEIGHT_MM * 1.2;
      continue;
    }

    if (!line) {
      // Leerzeile: nur Höhe verbrauchen (etwas weniger als eine volle Zeile).
      y += LINE_HEIGHT_MM * 0.7;
      continue;
    }

    const tokens = tokenizeLine(line, formatsForLine(formats, lineStart, line.length));
    let cursorX = MARGIN_MM;
    let lineHasContent = false;

    for (const token of tokens) {
      const isWhitespace = /^\s+$/.test(token.text);

      if (isWhitespace) {
        // Führende Leerzeichen einer Zeile nicht als Einrückung übernehmen.
        if (!lineHasContent) continue;
        doc.setFont(BODY_FONT, 'normal');
        cursorX += doc.getTextWidth(token.text);
        continue;
      }

      doc.setFont(BODY_FONT, fontStyleFor(token.bold, token.italic));
      const tokenWidth = doc.getTextWidth(token.text);

      if (lineHasContent && cursorX + tokenWidth > MARGIN_MM + contentWidth) {
        // Umbruch: der Cursor beginnt am linken Rand neu.
        y += LINE_HEIGHT_MM;
        if (y > bottomLimit) startNewPage();
        cursorX = MARGIN_MM;
        lineHasContent = false;
      }

      doc.text(token.text, cursorX, y);
      if (token.underline) {
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.2);
        doc.line(cursorX, y + UNDERLINE_OFFSET_MM, cursorX + tokenWidth, y + UNDERLINE_OFFSET_MM);
      }

      cursorX += tokenWidth;
      lineHasContent = true;
    }

    y += LINE_HEIGHT_MM;
  }

  doc.save(`${title}.pdf`);
}
