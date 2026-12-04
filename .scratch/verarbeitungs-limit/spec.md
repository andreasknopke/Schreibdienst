# Verarbeitungs-Limit für Offline-Diktate

## Problem

Beim Import über `/api/import-dictation` (und bei Aufnahmen) startete jede
Route die Verarbeitung sofort per `processDictation`. Bei mehreren Uploads in
kurzen Abständen standen dadurch beliebig viele Diktate gleichzeitig auf
„in Bearbeitung“. Das überlastet den KI-Server und macht die Warteschlange
unübersichtlich.

## Ziel

- Höchstens **2** Diktate gleichzeitig auf `processing`.
- Alle weiteren bleiben auf `pending` („wartend“) und rücken nach.
- Ein späterer Platz wird automatisch nachbesetzt, ohne dass ein weiterer
  Upload nötig ist.

## Umsetzung

- Neuer reiner Limiter `lib/concurrencyLimiter.ts` (FIFO, `run()`/`stats()`).
- `lib/dictationProcessor.ts` besitzt einen modulweiten Scheduler:
  - `enqueueDictationProcessing(request, id)` reiht ein und dedupliziert
    bereits laufende/wartende IDs (Key: DB-Pool + ID).
  - `processAllPending` reiht wartende Diktate ein; der Limiter startet sie.
- Import-Route ruft nur noch `enqueueDictationProcessing` auf.
- `DICTATION_MAX_CONCURRENCY` (Default 1, 1–8) steuert die Grenze.
- Worker-Nudge übernimmt den Request (inkl. `x-db-token`), damit auch
  Mandanten-Datenbanken verarbeitet werden.
- Verwaiste `processing`-Zeilen (Absturz/Neustart) werden nach 60 Minuten auf
  `error` gesetzt (gedrosselt auf alle 10 Minuten).

## Grenzen

- Der Limiter gilt pro Server-Prozess. Bei mehreren Instanzen läuft jede
  Instanz mit eigener Grenze.
- Die Warteschlange liegt nur im Speicher; die Diktate selbst bleiben in der
  DB auf `pending` und werden nach einem Neustart wieder aufgenommen.
