# Duplikatsschutz für Diktat-Uploads

## Problem

Identische Diktate werden mehrfach importiert (`.dictation`-XML + WAV über
`/api/import-dictation`, Aufnahmen über `/api/offline-dictations`). Erkennbar
sind sie an der Auftragsnummer (`subjectid/uid`). Der bisherige Schutz griff
nur bei **aktiven** Einträgen (`pending`/`processing`). Sobald ein Diktat
`completed`, `error` oder archiviert war, erzeugte ein erneuter Upload eine
zweite Zeile – in der Warteschlange standen dann z. B. derselbe Auftrag
einmal als „Fertig“ und einmal als „Verarbeitung“.

## Ziel

1. **Upload verhindern:** Existiert für eine Auftragsnummer bereits ein Diktat
   (unabhängig von Status und Archiv-Flag), wird der Upload mit HTTP 409
   abgelehnt. Zusätzlich wird – sobald keine Altdubletten mehr existieren –
   ein globaler UNIQUE-Index auf `order_number` angelegt.
2. **Duplikate löschen:** Das Sekretariat bekommt eine Ansicht, die alle
   Auftragsnummern mit mehr als einem Diktat gruppiert, den zu behaltenden
   Datensatz markiert und das Löschen der übrigen erlaubt.

## Regeln

- Als **Keeper** gilt der am weitesten fortgeschrittene Datensatz:
  `completed` > `processing` > `pending` > `error`. Bei Gleichstand gewinnt
  `manually_edited`, danach die neuere ID.
- Gelöscht werden nur Datensätze, die tatsächlich Teil einer Duplikatgruppe
  und **nicht** Keeper sind. Die Prüfung passiert serverseitig, auch wenn der
  Client bereits eine Auswahl schickt.
- Das Löschen kaskadiert über die bestehenden Fremdschlüssel auf Audio,
  Segmente, Korrekturprotokoll und Benachrichtigungen.
- Es gibt keinen „force“-Upload. Bestehende Einträge werden über die
  Duplikat-Ansicht bereinigt oder einzeln gelöscht.

## Nicht-Ziele

- Automatisches Löschen von Altdubletten (nur auf ausdrückliche Aktion).
- Änderungen an der Sidecar-/Transkriptions-Pipeline.
