# Eine Briefvorlage ist ein Baustein

Eine **Briefvorlage** wird technisch wie jeder andere **Baustein** behandelt: gleiche Tabelle,
gleiche Ordner, gleicher Editor, gleiche Auswahl in der Werkzeugleiste. Es gibt **keinen** eigenen
Objekttyp. Der eigene Name hält nur den Unterschied beim Sprechen und Schreiben fest — nicht in
der Datenhaltung.

## Betrachtete Alternativen

- **Eigener Objekttyp** (eigene Tabelle, eigener Editor, eigene Auswahl). Abgelehnt: Das hieße ein
  zweiter Ordnerbaum, ein zweiter Editor, eine zweite Auswahl, eine zweite Rechteprüfung — viel
  Duplikat. Und der Arzt müsste zwei Listen durchsuchen, um „Anamnese“ zu finden.
- **Ein Flag** `isBriefvorlage` als reine Anzeige-Kennzeichnung. Nicht nötig: Ob eine Vorlage
  Abschnitte hat, steht bereits im Text (die Marker). Ein Flag wäre eine zweite Wahrheit.

## Konsequenzen

- Die **Sätze** liegen weiter in `templates.optional_sentences`, es kommt nur das Feld
  `section` je Satz dazu. Die bestehende Spalte bleibt gültig; **Bausteine ohne Abschnitte
  verhalten sich unverändert** (Sätze ans Ende) — Abschnitte sind optional je Satz.
- Die Oberfläche darf eine Briefvorlage trotzdem kenntlich machen (Badge, Zählung der
  Abschnitte) — aber abgeleitet aus dem Text, nicht aus einem eigenen Feld.
