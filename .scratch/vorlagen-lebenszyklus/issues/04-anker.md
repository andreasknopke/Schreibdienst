Status: ready-for-agent

# 04: Anker

**What to build:** Klickt der Arzt einen Satz an und sagt danach etwas **ohne Schlagwort** („seit 3
Tagen"), landet die Angabe bei genau diesem Satz — als Klammerfassung hinter ihm, die anschließend
eingearbeitet wird. Bisher landete sie am Ende des Befunds, während die grüne Box weiter den
angeklickten Satz hervorhob.

Der Anker entsteht durch **jede** Auswahl, per Klick wie per Sprache: Auswahl ist Auswahl. Ein
gesagtes Schlagwort schlägt ihn immer. Er gilt für eine Äußerung und endet mit ihr, mit der nächsten
Auswahl, dem Schließen des Bausteins oder dem Ende des Füll-Modus.

**Blocked by:** 02

- [ ] Ein Klick auf einen Satz setzt den Anker.
- [ ] Eine Äußerung mit Schlagwort setzt die Auswahl und den Anker; das Schlagwort schlägt einen
      vorhandenen Anker.
- [ ] Eine Äußerung ohne Schlagwort und ohne erkannten Vorlagennamen wird zur Klammerfassung des
      Ankers und stößt die Einarbeitung an.
- [ ] Der Anker gilt für genau eine Äußerung; die nächste Äußerung ohne Schlagwort geht wieder an das
      Ende des Bausteins.
- [ ] Eine neue Auswahl, das Schließen des Bausteins und das Ende des Füll-Modus heben den Anker auf.
- [ ] Die grüne Box zeigt den Anker an, damit der Arzt vorhersagen kann, wohin die nächste Angabe geht.
- [ ] Ein Test deckt den Fehlerfall aus der Praxis ab: Baustein mit „Trauma" und „Erscheinungsbild",
      Klick auf „Erscheinungsbild", Ansage „gutes" → die Angabe steht bei „Erscheinungsbild".

## Umsetzung (22.10.2026)

Regel 4 in `lib/bausteinUtterance.ts` liefert `anchored-annotation`; `decide` macht daraus eine
**Klammerfassung** an genau diesem Satz und stößt das Schreiben samt **Einarbeitung** an
(`apply-selection` mit `source: 'anchor'`). Der Bausteinname wird einmal geparst und schlägt den
Anker, ebenso Schlagwort und Schließbefehl.

**Dabei gefundener Fehler (betraf auch Ticket 02):** Die Sichten wurden **vor** den Wirkungen
abgeglichen. `applyActiveOptionalSelections` liest die bisherige Auswahl als Vergleichsstand — stand
der Ref schon auf der neuen, sah `patchOptionalSentenceLines` keinen Unterschied und schrieb nichts.
Die Schlagwort-Auswahl im Sprach-Pfad war damit wirkungslos; nur der Klick-Pfad funktionierte. Jetzt
laufen die Wirkungen zuerst, danach der Abgleich (mit Nachziehen von Füll-Modus und Auswahl).

**Zwei Entscheidungen über den Wortlaut des Tickets hinaus:**

1. **Nur Punkte mit Satz werden Anker.** Eine reine Verneinungs-Markierung („kein Trauma“ ohne
   Wortlaut) hat kein Ziel, an das eine Angabe passt.
2. **Längengrenze von 8 Wörtern.** Ein dikierter Absatz bleibt Diktat. Ohne Grenze würde nach einem
   Klick der ganze Absatz als eine endlose Klammer am angeklickten Satz hängen und der Arzt käme nur
   über ein Schlagwort oder Schließen heraus.

**Offen:** Die Angabe ist in der grünen Box und in der seitlichen Karte sichtbar, aber der Anker
selbst bleibt nur bis zur nächsten Äußerung gültig — ein Diktat länger als 8 Wörter lässt ihn
verfallen, ohne dass der Arzt das angezeigt bekommt.

