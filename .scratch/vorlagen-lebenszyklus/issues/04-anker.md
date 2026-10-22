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
