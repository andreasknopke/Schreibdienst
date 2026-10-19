# Eine Briefvorlage ist ein Baustein

Eine **Briefvorlage** wird technisch wie jeder andere **Baustein** behandelt: gleiche Tabelle,
gleiche Ordner, gleicher Editor, gleiche Auswahl in der Werkzeugleiste. Es gibt **keinen** eigenen
Objekttyp. Der eigene Name hält nur den Unterschied beim Sprechen und Schreiben fest — nicht in
der Datenhaltung.

## Betrachtete Alternativen

- **Eigener Objekttyp** (eigene Tabelle, eigener Editor, eigene Auswahl). Abgelehnt: Das hieße ein
  zweiter Ordnerbaum, ein zweiter Editor, eine zweite Auswahl, eine zweite Rechteprüfung — viel
  Duplikat. Und der Arzt müsste zwei Listen durchsuchen, um „Anamnese“ zu finden.
- **Ein Flag** `isBriefvorlage` als reine Anzeige-Kennzeichnung. Nicht nötig: Der Unterschied
  zeigt sich am Text der Vorlage. Ein Flag wäre eine zweite Wahrheit.

## Konsequenzen

- Die **optionalen Sätze** liegen in `templates.optional_sentences`; die gewählten Sätze werden
  als Block ans Feldende gehängt. Es gibt **kein** Feld `section` — eine Zuordnung zu
  Textabschnitten wurde entfernt (das Block-System des Editors ersetzt sie).
