Status: ready-for-agent

# 01: Entscheidungsleiter als reine Klassifikation

**What to build:** Eine Äußerung, die während eines aktiven Bausteins oder einer Füll-Sitzung
eintrifft, wird an **einer** Stelle eingeordnet — statt an zwei: einmal beim laufenden Commit und
einmal beim Aufnahme-Stopp. Die Einordnung sagt nur, **was** die Äußerung ist, und ändert noch
nichts. Für den Arzt ändert sich nichts: Was heute zum Baustein geht, geht weiter zum Baustein.

Das ist der Vorbereitungsschritt. Er ist nötig, weil die Regeln heute an zwei Eintrittspunkten
liegen und eine Korrektur am einen den anderen verfehlt.

**Blocked by:** None (can start immediately)

- [ ] Die sechs Regeln der Leiter stehen in **einem** reinen Modul: Füll-Sitzung läuft, Schließbefehl,
      Schlagwort, Anker, Vorlagenname, Diktat. Reihenfolge wie in der Spezifikation.
- [ ] Das Modul liefert eine Einordnung samt Nutzlast (erkannte Vorlage, Schlagwörter, Rest-Text),
      aber keine Zustandsänderung und keine Textoperation.
- [ ] Beide Eintrittspunkte (laufender Commit und Aufnahme-Stopp) benutzen dieselbe Einordnung.
- [ ] Das Modul hat keinen React-, DOM-, Netz- oder Datenbank-Bezug und läuft unter Jest ohne Umgebung.
- [ ] Ein tabellengetriebener Test deckt jede Regel mit mindestens einem benannten Fall ab, inklusive
      „ähm" (bleibt offen), „Trauma fertig" (Schlagwort schlägt Befehl) und „Die Therapie ist fertig
      geplant" (kein Befehl).
- [ ] Die Quelltext-Tests, die für den Lebenszyklus reguläre Ausdrücke auf die Seitenkomponente
      anwenden, sind durch Verhaltenstests am Modul ersetzt — **aber nur die, deren Verhalten das
      Modul wirklich übernimmt.** Block-Einfügen und Zurückhalten bleiben vorerst durch ihre
      bisherigen Tests abgesichert.
- [ ] Alle vorhandenen Tests laufen unverändert grün; die Anwendung verhält sich sichtbar gleich.
