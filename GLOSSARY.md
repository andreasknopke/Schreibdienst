# Schreibdienst

Diktat- und Textbaustein-Programm für Arztpraxen und Kliniken. Der Arzt diktiert, das Programm erkennt Sprachbefehle, setzt Bausteine ein und formt den Text für Befund, Arztbrief und Anamnese.

## Sprache

**Baustein**:
Ein wiederverwendbarer Textblock mit Platzhaltern, den der Arzt per Klick oder Sprachbefehl einsetzt. Der kleinste Nutzen-Träger des Programms.
_Avoid_: Textbaustein, Vorlage, Template

**Briefvorlage**:
Ein Baustein, der einen ganzen Brief abbildet und in **Abschnitte** gegliedert ist. Statt vieler kleiner Bausteine trägt er die wiederkehrenden Sätze aller Abschnitte. Technisch ein Baustein — der eigene Name hält den Unterschied beim Sprechen und Schreiben fest.
_Avoid_: Vorlage, Große Vorlage, Mastervorlage, Template

**Abschnitt**:
Ein benannter Teil einer Briefvorlage (etwa Anamnese, Befund, Testergebnisse). Ein Abschnitt steht als **Marker** im Text der Briefvorlage; dieser Marker ist die einzige Quelle für die Gliederung.
_Avoid_: Sektion, Kapitel, Rubrik

**Grundtext**:
Der Text eines Abschnitts, der immer im Befund steht — unabhängig davon, welche **Sätze** der Arzt ansagt.
_Avoid_: Grundgerüst, Basis, Rumpf

**Satz**:
Ein wählbarer Textbaustein innerhalb eines Abschnitts, der nur dann in den Befund kommt, wenn der Arzt ihn ansagt oder anklickt. Gehört zu genau einem Abschnitt.
_Avoid_: Optionssatz, optionaler Satz, Standardabsatz

**Schlagwort**:
Das Wort, das der Arzt sagt, um einen Satz auszuwählen. Es wird vom Autor festgelegt, nie geraten.
_Avoid_: Trigger, Auslösewort, Kennwort, Stichwort

**Variante**:
Eine weitere Sprechweise desselben Satzes mit eigenem Wortlaut (etwa „Schmerzen Unterleib“ neben „Schmerzen“). Trifft eine Variante und das Schlagwort beide, gewinnt die genauere Sprechweise.
_Avoid_: Alternative, Unterpunkt

**Verneinung**:
Eine als solche gekennzeichnete Variante („kein Trauma“). Sie setzt ein ✗ in die Checkliste; ihr Wortlaut ist freiwillig.
_Avoid_: Negation, Gegenteil

**Zusatzangabe**:
Was der Arzt **neben** einem Schlagwort sagt und das zum selben Satz gehört — nachgestellt („Trauma **seit 3 Tagen**“) oder vorangestellt („**gutes** Erscheinungsbild“, durch Komma abgetrennt). Sie wird an ihren Satz gehängt, nicht gesammelt ans Ende gestellt.
_Avoid_: Einschub, Ergänzung, Annotation

**Füll-Modus**:
Der Zustand nach dem Aufruf einer Vorlage: Das Programm sammelt Schlagwörter und Feldwerte, ohne den Befund zu schreiben. Er endet durch „fertig“, Leerlauf, Aufnahme-Stopp oder Diktat.
_Avoid_: Sammelmodus, Wartemodus

**Aktiver Baustein**:
Ein bereits eingesetzter Baustein, in den weitere Ansagen einfließen sollen. Wird in der grünen Box angezeigt.
_Avoid_: Offener Baustein, Kontext
