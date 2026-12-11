import { parseSpeaKINGXml } from '@/lib/speaKingXml';
import { normalizeDateOnly, normalizeDateTime, parseDateParts } from '@/lib/dateNormalization';

const xml = (subject: string, deadline = '2026-12-01T08:15:00.0000000+01:00') => `<?xml version="1.0" encoding="utf-8"?>
<dictation>
  <uid>aa04a03f-dc78-4a45-89c8-453c219049d0</uid>
  <creator>schipper</creator>
  <priority>1</priority>
  <deadline>${deadline}</deadline>
  <typist>schipper</typist>
  <data>
    <key element="caseid">6295366</key>
    <key element="subjectname">Mewes, Bianca</key>
    <key element="subjectdate">${subject}</key>
    <key element="section">Innere Medizin</key>
  </data>
  <audio>
    <item>
      <filename>aa04a03f-dc78-4a45-89c8-453c219049d0.webm</filename>
    </item>
  </audio>
</dictation>`;

describe('normalizeDateOnly', () => {
  it('liest .NET-Zeitstempel mit sieben Nachkommastellen und Offset', () => {
    // Genau der Wert aus dem Fehlerlog: MySQL lehnte ihn als DATE ab.
    expect(normalizeDateOnly('1952-05-24T00:00:00.0000000+02:00')).toBe('1952-05-24');
  });

  it('verschiebt den Kalendertag nicht über den Offset', () => {
    // 00:30 +02:00 wäre in UTC noch der Vortag – das Geburtsdatum bleibt aber
    // der geschriebene Kalendertag.
    expect(normalizeDateOnly('2001-01-01T00:30:00+02:00')).toBe('2001-01-01');
  });

  it('akzeptiert reine ISO- und deutsche Schreibweise', () => {
    expect(normalizeDateOnly('1952-05-24')).toBe('1952-05-24');
    expect(normalizeDateOnly('24.05.1952')).toBe('1952-05-24');
    expect(normalizeDateOnly(' 5.3.1970 ')).toBe('1970-03-05');
  });

  it('verwirft unbrauchbare Werte statt sie an MySQL weiterzureichen', () => {
    expect(normalizeDateOnly('')).toBeUndefined();
    expect(normalizeDateOnly(undefined)).toBeUndefined();
    expect(normalizeDateOnly('unbekannt')).toBeUndefined();
    expect(normalizeDateOnly('1952-02-31')).toBeUndefined();
    expect(normalizeDateOnly('1952-13-01')).toBeUndefined();
  });
});

describe('normalizeDateTime', () => {
  it('erzeugt ein MySQL-taugliches DATETIME', () => {
    expect(normalizeDateTime('2026-12-01T08:15:00.0000000+01:00')).toBe('2026-12-01 08:15:00');
  });

  it('ergänzt fehlende Sekunden und Uhrzeiten', () => {
    expect(normalizeDateTime('2026-12-01T08:15')).toBe('2026-12-01 08:15:00');
    expect(normalizeDateTime('01.12.2026 08:15:30')).toBe('2026-12-01 08:15:30');
    expect(normalizeDateTime('2026-12-01')).toBe('2026-12-01 00:00:00');
  });

  it('gibt null-Teile für kaputte Eingaben zurück', () => {
    expect(parseDateParts('2026-12-01T25:00:00')).toBeNull();
    expect(normalizeDateTime('')).toBeUndefined();
  });
});

describe('parseSpeaKINGXml', () => {
  it('liefert das Geburtsdatum als DATE-taugliches YYYY-MM-DD', () => {
    const meta = parseSpeaKINGXml(xml('1952-05-24T00:00:00.0000000+02:00'));

    expect(meta.patientDob).toBe('1952-05-24');
    expect(meta.patientName).toBe('Mewes, Bianca');
    expect(meta.priority).toBe('urgent');
    expect(meta.orderNumber).toBe('6295366/aa04a03f-dc78-4a45-89c8-453c219049d0');
    expect(meta.audioFilename).toBe('aa04a03f-dc78-4a45-89c8-453c219049d0.webm');
  });

  it('normalisiert auch den Termin (deadline)', () => {
    const meta = parseSpeaKINGXml(xml('1952-05-24T00:00:00.0000000+02:00'));

    expect(meta.termin).toBe('2026-12-01 08:15:00');
  });

  it('reicht unbrauchbare Datumswerte nicht roh an die Datenbank weiter', () => {
    const meta = parseSpeaKINGXml(xml(''));

    expect(meta.patientDob).toBeUndefined();
  });

  it('wirft bei fehlendem <dictation>-Element', () => {
    expect(() => parseSpeaKINGXml('<root/>')).toThrow(/No <dictation> element/);
  });
});
