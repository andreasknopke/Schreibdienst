Status: ready-for-agent

# 01: Entscheidungsleiter als reine Klassifikation

**What to build:** Eine Äußerung, die während eines aktiven Bausteins oder einer Füll-Sitzung
eintrifft, wird an **einer** Stelle eingeordnet: in einem reinen Modul statt als Kette verschachtelter
Bedingungen in der Seitenkomponente. Die Einordnung sagt nur, **was** die Äußerung ist, und ändert
noch nichts. Für den Arzt ändert sich nichts: Was heute zum Baustein geht, geht weiter zum Baustein.

Das ist der Vorbereitungsschritt: Er macht die Regeln prüfbar, bevor Ticket 02 sie zu einer
Entscheidung mit Wirkungen erhebt.

**Blocked by:** None (can start immediately)

- [ ] Die sechs Regeln der Leiter stehen in **einem** reinen Modul: Füll-Sitzung läuft, Schließbefehl,
      Schlagwort, Anker, Vorlagenname, Diktat. Reihenfolge wie in der Spezifikation.
- [ ] Der Regel 4 (Anker) ist in diesem Ticket noch ein Platzhalter: Der Anker existiert noch nicht,
      die Regel greift also nie. Sie wird erst in Ticket 04 wirksam.
- [ ] Das Modul liefert eine Einordnung samt Nutzlast (erkannte Vorlage, Schlagwörter, Rest-Text),
      aber keine Zustandsänderung und keine Textoperation.
- [ ] Der eine Eintrittspunkt (laufender Commit-Durchlauf) benutzt das Modul. Der zweite Pfad
      (Sammel-Einarbeitung beim Aufnahme-Stopp über `applyTemplateChanges`) ist **nicht** dieselbe
      Leiter, sondern ein eigener, nicht-deterministischer Weg für dieselbe Absicht — er bleibt in
      diesem Ticket unverändert und wird in Ticket 02 mitgeführt.
- [ ] Das Modul hat keinen React-, DOM-, Netz- oder Datenbank-Bezug und läuft unter Jest ohne Umgebung.
- [ ] Ein tabellengetriebener Test deckt jede Regel mit mindestens einem benannten Fall ab, inklusive
      „ähm" (bleibt offen), „Trauma fertig" (Schlagwort schlägt Befehl) und „Die Therapie ist fertig
      geplant" (kein Befehl).
- [ ] Die Quelltext-Tests, die für den Lebenszyklus reguläre Ausdrücke auf die Seitenkomponente
      anwenden, sind durch Verhaltenstests am Modul ersetzt — **aber nur die, deren Verhalten das
      Modul wirklich übernimmt.** Block-Einfügen und Zurückhalten bleiben vorerst durch ihre
      bisherigen Tests abgesichert.
- [ ] Alle vorhandenen Tests laufen unverändert grün; die Anwendung verhält sich sichtbar gleich.

## Umsetzung (22.10.2026)

`lib/bausteinUtterance.ts`, geprüft in `__tests__/bausteinUtterance.test.ts` (tabellengetrieben).
Die Leiter in `drainVadCommitQueue` ruft nur noch `classifyUtterance(...)` auf und führt die Fälle aus.

Zwei Abweichungen vom ursprünglichen Code, beide durch die Kriterien oben gedeckt:

1. **Schlagwort vor Schließbefehl.** Vorher lief die Schließprüfung zuerst, und „Trauma fertig"
   (zwei Wörter, unter der Wortzahl-Grenze) schloss den Baustein, ohne „Trauma" zu wählen. Jetzt
   wählt die Äußerung den Satz **und** schließt danach.
2. **Ein `fill-end` ordnet die Äußerung neu ein**, statt mit dem alten Stand weiterzurechnen — nach
   dem Einsetzen haben sich `lastInsert` und der Textlauf geändert.

Die vier Quelltext-Tests in `activeTemplateOptionalSentences.test.ts` prüfen weiter die
**Verdrahtung** (nur anhängen im Sprach-Pfad, Log-Felder, Reihenfolge vor dem Diktat-Pfad); die
**Regeln** selbst liegen jetzt in `bausteinUtterance.test.ts`.

