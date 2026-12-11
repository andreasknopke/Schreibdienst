/**
 * Parser für SpeaKING-`.dictation`-XML (Auftrags-Metadaten).
 *
 * Ausgelagert aus `app/api/import-dictation/route.ts`, damit die
 * Interpretationslogik (Datumsformate, Prioritäten, Fallback der
 * Auftragsnummer) ohne Next-Route und ohne Datenbank testbar ist.
 *
 * Wichtig: SpeaKING kommt aus einer .NET-Welt. Datumswerte tragen dort
 * sieben Nachkommastellen und einen Offset (`1952-05-24T00:00:00.0000000+02:00`).
 * Solche Rohwerte lehnt MySQL ab (`Incorrect date value`) und `new Date()`
 * parst sie nicht, deshalb laufen alle Datumsfelder über
 * `lib/dateNormalization.ts`.
 */

import { XMLParser } from 'fast-xml-parser';
import { normalizeDateOnly, normalizeDateTime } from '@/lib/dateNormalization';

export interface SpeaKINGDictationMetadata {
  orderNumber: string;
  username: string;
  priority: 'normal' | 'urgent' | 'stat';
  termin?: string;
  berechtigte?: string[];
  patientName?: string;
  patientDob?: string;
  fachabteilung?: string;
  bemerkung?: string;
  audioFilename?: string;
}

interface SpeaKINGDictation {
  uid: string | number;
  creator: string | number;
  priority: number;
  deadline?: string | number;
  typist?: string | number;
  data?: {
    key: Array<{
      '@_element': string;
      '#text'?: string | number | boolean;
    }> | {
      '@_element': string;
      '#text'?: string | number | boolean;
    };
  };
  audio?: {
    item?: {
      filename: string;
    } | Array<{
      filename: string;
    }>;
  };
  comment?: string | number;
}

/**
 * Parse SpeaKING XML and extract dictation metadata
 */
export function parseSpeaKINGXml(xmlContent: string): SpeaKINGDictationMetadata {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
  });

  const parsed = parser.parse(xmlContent);
  const dictation = parsed.dictation as SpeaKINGDictation;

  if (!dictation) {
    throw new Error('Invalid XML: No <dictation> element found');
  }

  // Extract data keys
  const dataKeys = dictation.data?.key;
  const keyArray = Array.isArray(dataKeys) ? dataKeys : dataKeys ? [dataKeys] : [];
  const normalizeXmlValue = (value: string | number | boolean | undefined): string | undefined => {
    if (value === undefined || value === null) {
      return undefined;
    }

    const normalized = String(value).trim();
    return normalized || undefined;
  };

  const getDataValue = (element: string): string | undefined => {
    const key = keyArray.find(k => k['@_element'] === element);
    return normalizeXmlValue(key?.['#text']);
  };

  // Map priority: 0=normal, 1=urgent, 2=stat
  const priorityMap: Record<number, 'normal' | 'urgent' | 'stat'> = {
    0: 'normal',
    1: 'urgent',
    2: 'stat',
  };

  // Extract audio filename
  let audioFilename: string | undefined;
  if (dictation.audio?.item) {
    const items = Array.isArray(dictation.audio.item) ? dictation.audio.item : [dictation.audio.item];
    if (items.length > 0) {
      audioFilename = items[0].filename;
    }
  }

  // Deadline: .NET-Zeitstempel → MySQL-taugliches DATETIME.
  const termin = normalizeDateTime(dictation.deadline) ?? normalizeDateOnly(dictation.deadline);

  // Parse berechtigte (typist)
  let berechtigte: string[] | undefined;
  if (dictation.typist) {
    const normalizedTypist = normalizeXmlValue(dictation.typist);
    berechtigte = normalizedTypist ? [normalizedTypist] : undefined;
  }

  const caseId = getDataValue('caseid');
  const uid = normalizeXmlValue(dictation.uid) || '';
  const orderNumber = caseId ? `${caseId}/${uid}` : uid;

  return {
    orderNumber,
    username: normalizeXmlValue(dictation.creator) || '',
    priority: priorityMap[dictation.priority] || 'normal',
    termin,
    berechtigte: berechtigte?.map(value => String(value).trim()).filter(Boolean),
    patientName: getDataValue('subjectname'),
    // Geburtsdatum ebenfalls im .NET-Format → `YYYY-MM-DD` für die DATE-Spalte.
    patientDob: normalizeDateOnly(getDataValue('subjectdate')),
    fachabteilung: getDataValue('section'),
    bemerkung: normalizeXmlValue(dictation.comment),
    audioFilename,
  };
}
