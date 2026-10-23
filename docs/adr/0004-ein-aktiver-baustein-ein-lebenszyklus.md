# Ein aktiver Baustein, ein Lebenszyklus

Es gibt genau **einen** aktiven Baustein, und er besitzt den gesamten Lebenszyklus. Der **Füll-Modus**
ist eine Phase dieses Bausteins, kein zweiter Zustand daneben. Die **Bedienart** (sprachgeführt /
mausgeführt) beschreibt nur die Absicht des Arztes und schaltet **kein** Verhalten ab: Eine Ansage
wird nie stillschweigend ignoriert, weil gerade „die Maus dran war“.

Bisher lagen zwei Zustandshalter nebeneinander (`activeTemplateContext` und
`templateFillSessionRef`). Folge: Während des Füllens zeigte die grüne Box nichts oder den
**vorigen** Baustein, und „abbrechen“ setzte den Baustein ein und **öffnete** ihn anschließend.

## Entscheidungen

- **„abbrechen“ schließt** den Baustein, genau wie „fertig“. Abbrechen heißt „ich will hier raus“,
  nicht „behalte mich hier“.
- **Schließ-Befehle gelten nur bei aktivem Baustein.** Ohne Baustein werden „fertig“ und
  „abbrechen“ ganz normal diktiert — „Patient möchte Behandlung abbrechen“ ist ein Satz, kein
  Befehl. Die bestehende Wortzahl-Grenze (`COMMAND_MAX_WORDS = 3`) bleibt der Schutz davor.
- **Der Anker** ist der Satz, auf den sich eine Äußerung **ohne Schlagwort** bezieht. Er entsteht
  durch jede Auswahl, per Klick wie per Sprache. Ein Schlagwort schlägt ihn immer. Er gilt für eine
  Äußerung und endet mit ihr, mit der nächsten Auswahl oder mit dem Schließen.
- **Ein Ziel für nicht untergebrachte Angaben**: das Protokoll **Nicht eingebaut**. Es hält
  deterministische Reste **und** abgelehnte **Einarbeitungen** fest, wird **nie** automatisch
  geleert (nur vom Arzt) und ist immer sichtbar, sobald es Inhalt hat — unabhängig von Feld, Modus
  und Vorschaukarte.
- **Der Leerlauf** (30 s) bleibt faul geprüft, wird aber sichtbar: Die Karte zeigt bei der nächsten
  Gelegenheit „abgelaufen — nächste Äußerung setzt ein“. Kein Timer schreibt Text.
- **Positionen sind getrennt einstellbar**: Baustein-Karte und Protokoll haben je einen eigenen
  `localStorage`-Schlüssel (`center | side`), weil der Arzt die Karte seitlich wollen kann, während
  das Protokoll unter den Textfeldern steht.

## Betrachtete Alternativen

- **Zwei Betriebsmodi, die das Verhalten schalten.** Abgelehnt: Der Arzt wechselt die Bedienart
  mitten im Baustein. Ein Modus, der Sprachbefehle abschaltet, produziert genau die Stille, die als
  Fehler empfunden wird.
- **„Nicht eingebaut“ als Warnung, die mit dem nächsten Baustein verschwindet.** Abgelehnt: Die
  Warnung ist häufig falsch (das Modell hat die Angabe sinngemäß eingebaut, nur nicht wörtlich),
  während der wirklich interessante Fall — eine **abgelehnte Einarbeitung** — sonst spurlos bliebe.
- **Klick-Auswahl ohne Anker.** Abgelehnt: Klick auf „Trauma“, dann „seit 3 Tagen“ ohne Schlagwort
  landete am Ende des Befunds, während die grüne Box weiter „Trauma“ hervorhob.

## Konsequenzen

- Der Zustand wird an **einer** Stelle geführt; die Vorschau ist eine Sicht darauf, kein eigener
  Halter.
- Ein stehengebliebener Klammerausdruck ist erklärbar: Er steht im Protokoll mit Grund.
- Höchstens **eine** Äußerung kann am falschen Satz landen, und sie ist als **Klammerfassung**
  sichtbar.
