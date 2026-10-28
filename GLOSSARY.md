# Schreibdienst

Diktat- und Textbaustein-Programm für Arztpraxen und Kliniken. Der Arzt diktiert, das Programm erkennt Sprachbefehle, setzt Bausteine ein und formt den Text für Befund, Arztbrief und Anamnese.

## Sprache

**Baustein**:
Ein wiederverwendbarer Textblock mit Platzhaltern, den der Arzt per Klick oder Sprachbefehl einsetzt. Der kleinste Nutzen-Träger des Programms.
_Avoid_: Textbaustein, Vorlage, Template

**Briefvorlage**:
Ein Baustein, der einen ganzen Brief abbildet. Statt vieler kleiner Bausteine trägt er die wiederkehrenden Sätze des Briefs. Technisch ein Baustein — der eigene Name hält den Unterschied beim Sprechen und Schreiben fest.
_Avoid_: Vorlage, Große Vorlage, Mastervorlage, Template

**Grundtext**:
Der Text einer Briefvorlage, der immer im Befund steht — unabhängig davon, welche
**Sätze** der Arzt ansagt.
_Avoid_: Grundgerüst, Basis, Rumpf, Abschnittstext

**Satz**:
Ein wählbarer Textbaustein einer Vorlage, der nur dann in den Befund kommt, wenn
der Arzt ihn ansagt oder anklickt. Die gewählten Sätze werden als Block **ans
Feldende** angehängt; eine Zuordnung zu Textabschnitten gibt es nicht.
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
Der Baustein, den der Arzt gerade führt — gleich ob er noch Werte sammelt (Füll-Modus) oder schon im Text steht. Er ist der einzige Besitzer des Lebenszyklus: Es gibt immer höchstens einen, und alles, was der Arzt als Nächstes sagt, gehört zu ihm. Er wird an **einer** Stelle gezeigt: in der grünen Box oder — während des Füll-Modus und bei seitlicher Position — in der Karte der Werkzeugleiste.
Es gibt ihn **nur für die Dauer des Einfügens**. Mit „fertig“ endet er; der eingesetzte Text bleibt als Block stehen und ist danach reiner Text.
_Avoid_: Offener Baustein, Kontext, Füll-Modus (das ist eine Phase des aktiven Bausteins, nicht sein Nachbar)

**Bearbeiten**:
Was der **KI-Chat** in der rechten Werkzeugleiste tut: Ein Modell arbeitet eine getippte Anweisung in vorhandenen Text ein, statt ihn zu ersetzen. Der Umschalter darüber bestimmt den Bereich — **Abschnitt** (der aktive Block), **Ganzes Textfeld** (alle Blöcke des aktiven Feldes) oder **Ganzer Brief** (der Haupttext); es ist immer genau einer gewählt. Er braucht nur, dass Text dasteht. Er ist **nicht** der Einfüge-Modus und auch kein Diktat-Modus: Das Mikrofon diktiert weiterhin normal, solange kein **Aktiver Baustein** läuft.
_Avoid_: Umschreiben, Editieren, Baustein bearbeiten, Stern (das war der frühere Knopf am Block)

**Bedienart**:
Wie der Arzt eine Vorlage führt. **Sprachgeführt**: möglichst ohne Maus, alles per Sprachbefehl. **Mausgeführt**: Vorlage wählen, Sätze anklicken, Baustein schließen. Dazwischen ist beides gemischt erlaubt — die Bedienart beschreibt die Absicht, nicht eine Sperre.
_Avoid_: Modus, Betriebsmodus, Eingabemodus

**Klammerfassung**:
Der Zwischenstand, in dem eine Äußerung wortgetreu in runden Klammern hinter ihrem Satz steht (`Memory test = [positiv/negativ] (Patient fiel durch)`). Sie ist sichtbar, weil sie zugleich die Markierung für die **Einarbeitung** ist. Ersetzt den früheren Weg, Klammern schon beim Erkennen deterministisch zu füllen.
_Avoid_: Klammer-Einschub, Annotation, Rohfassung

**Einarbeitung**:
Der zweite, asynchrone Schritt: Ein Modell arbeitet die **Klammerfassung** grammatisch in ihren Satz ein oder in die dort stehenden **Eingabefelder**. Gelingt es nicht verlustfrei, bleibt die Klammer stehen — Lesbarkeit ist wichtiger als Form.
_Avoid_: Nachbearbeitung, Anpassung, Integration

**Eingabefeld**:
Ein Platzhalter in der Vorlage, der durch einen angesagten Wert ersetzt wird: `[Wert]`, `[puls=72]`, `Schober: (Schober)`. Es ist **kein** Satz und **keine** Auswahl.
_Avoid_: Feld, Variable, Platzhalter

**Auswahlklammer**:
Eine Klammer mit Schrägstrich, aus der genau eine (`[links/rechts]`) oder mehrere (`[[morgens/abends]]`) Optionen zutreffen. Sie beschreibt eine Auswahl, keinen Wert.
_Avoid_: Optionsklammer, Mehrfachauswahl

**Anker**:
Der **Satz**, auf den sich die nächste Äußerung ohne **Schlagwort** bezieht. Er entsteht durch jede Auswahl — per Klick **oder** per Sprache, denn Auswahl ist Auswahl. Ein **Schlagwort** in der Äußerung schlägt den Anker immer. Er gilt für **eine** Äußerung und endet mit ihr, mit der nächsten Auswahl oder mit dem Schließen des Bausteins.
_Avoid_: aktiver Satz, letzter Satz, Fokus

**Nicht eingebaut**:
Das Protokoll der Sitzung: Angaben, die nirgends untergebracht wurden, und **Einarbeitungen**, die abgelehnt wurden. Es ist ein Protokoll, keine Warnung — es verschwindet nicht von selbst, weil ein abgelehnter Einarbeitungsversuch sonst spurlos bliebe.
_Avoid_: Rest, Verlust, Fehlerliste
