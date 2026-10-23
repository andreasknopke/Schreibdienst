Status: ready-for-agent

# Vorlagen-Lebenszyklus

## Problem Statement

Der Arzt kann einen **Baustein** per Klick oder per Sprachbefehl öffnen, Werte und **Schlagwörter**
ansagen, Zusatzangaben machen und ihn mit „fertig“ oder „abbrechen“ schließen. Die Regeln dafür
sind über Jahre gewachsen und funktionieren im Normalfall — aber nicht zuverlässig:

- Die grüne Box zeigt während des **Füll-Modus** nichts oder noch den **vorigen** Baustein, weil
  Füll-Modus und **Aktiver Baustein** zwei getrennte Zustände sind.
- „abbrechen“ setzt den Baustein ein und **öffnet** ihn anschließend — das Gegenteil von abbrechen.
- Wer per Maus einen **Satz** anklickt und danach ohne **Schlagwort** etwas sagt („seit 3 Tagen“),
  findet den Text am Ende des Befunds wieder, während die grüne Box weiter den angeklickten Satz
  hervorhebt.
- Angaben, die nirgends untergebracht wurden, verschwinden beim nächsten Baustein spurlos — dabei
  steht die Liste an drei verschiedenen Stellen und ist teils nur nach Scrollen sichtbar.
- Abgelehnte **Einarbeitungen** (der Text wäre verloren gegangen) werden überhaupt nicht gemeldet;
  die Klammer bleibt einfach stehen.
- Nach 30 s Leerlauf sieht die Karte unverändert „aktiv“ aus, obwohl der Modus beim nächsten Wort
  endet.

Für den Arzt heißt das: Er kann sich auf die Anzeige nicht verlassen und weiß nicht, ob eine
Äußerung angekommen ist. Er muss kontrollieren statt zu diktieren.

## Solution

Der **Aktive Baustein** wird zum einzigen Besitzer des Lebenszyklus. Der **Füll-Modus** ist eine
Phase dieses Bausteins, kein zweiter Zustand daneben. Alle Regeln, die bisher über die
Seitenkomponente verteilt sind, werden zu **einer** reinen Entscheidungsfunktion zusammengefasst:
Sie bekommt den aktuellen Zustand und eine Äußerung und antwortet mit dem neuen Zustand plus einer
Liste von Wirkungen. Die Oberfläche führt diese Wirkungen aus, statt selbst zu entscheiden.

Dazu kommen die Entscheidungen aus ADR-0004: „abbrechen“ schließt, Schließbefehle gelten nur bei
aktivem Baustein, der **Anker** macht eine Äußerung ohne Schlagwort einem Satz zuordenbar, und
**Nicht eingebaut** wird ein Sitzungsprotokoll, das nie von selbst verschwindet.

## User Stories

1. Als Arzt will ich, dass immer höchstens ein Baustein aktiv ist, damit ich nicht raten muss, wohin meine nächste Ansage geht.
2. Als Arzt will ich während des Füllens denselben Baustein in der grünen Box sehen, den ich gerade fülle, damit die Anzeige nicht lügt.
3. Als Arzt will ich, dass „abbrechen“ den Baustein schließt, damit ich aus dem Modus herauskomme.
4. Als Arzt will ich, dass „abbrechen“ die bisher eingesetzten Werte im Text lässt, damit ich nichts verliere.
5. Als Arzt will ich, dass „fertig“ den Baustein schließt und die Vorschau räumt, damit ich weiterdiktieren kann.
6. Als Arzt will ich nach „fertig“ direkt einen leeren Freitext-Block bekommen, damit mein nächstes Diktat nicht in die Vorlage läuft.
7. Als Arzt will ich, dass „fertig“ und „abbrechen“ ohne offenen Baustein ganz normal diktiert werden, damit „Patient möchte Behandlung abbrechen“ ein Satz bleibt.
8. Als Arzt will ich, dass eine lange Äußerung, die das Wort „fertig“ enthält, nicht als Befehl gilt, damit ich Sätze nicht versehentlich abräume.
9. Als Arzt will ich, dass ein Füllwort wie „ähm“ den Füll-Modus offen lässt, damit eine Denkpause nicht den Baustein einsetzt.
10. Als Arzt will ich, dass ich einen Baustein per Klick öffnen und danach mit Sprache weiterführen kann, damit ich die Bedienart mitten im Baustein wechseln kann.
11. Als Arzt will ich, dass die Bedienart nur bestimmt, was hervorgehoben wird, und niemals eine Ansage stumm schluckt, damit ich nicht gegen eine unsichtbare Wand spreche.
12. Als Arzt will ich, dass ein angeklickter Satz zum **Anker** wird, damit meine nächste Angabe ohne Schlagwort dort landet.
13. Als Arzt will ich, dass ein gesagtes Schlagwort den Anker immer schlägt, damit eine explizite Ansage nie überstimmt wird.
14. Als Arzt will ich, dass der Anker nur für eine Äußerung gilt, damit ein längerer Diktatabsatz nicht an einem Satz klebt.
15. Als Arzt will ich, dass eine neue Auswahl, das Schließen des Bausteins oder das Ende des Füll-Modus den Anker aufhebt, damit er nicht unbemerkt weiterlebt.
16. Als Arzt will ich den Anker in der grünen Box sehen, damit ich vorhersagen kann, wo meine nächste Angabe landet.
17. Als Arzt will ich, dass eine Äußerung ohne Schlagwort und ohne Anker an das Ende des Bausteins geht, damit der Normalfall einfach bleibt.
18. Als Arzt will ich, dass Angaben, die nirgends untergebracht wurden, an **einer** Stelle erscheinen, damit ich nicht an drei Orten suchen muss.
19. Als Arzt will ich, dass dieses Protokoll immer sichtbar ist, sobald es Inhalt hat — unabhängig von Feld, Modus und Vorschaukarte —, damit ich es nicht durch Scrollen suchen muss.
20. Als Arzt will ich, dass das Protokoll nicht von selbst geleert wird, damit eine Angabe nicht mitten im Fluss verschwindet.
21. Als Arzt will ich, dass jede Zeile im Protokoll den Baustein nennt, zu dem sie gehört, damit ein gewachsener Eintrag als Verlauf lesbar bleibt.
22. Als Arzt will ich das Protokoll im Zentrum unter den Textfeldern anheften können, damit es dort steht, wo ich den Text prüfe.
23. Als Arzt will ich die Position von Baustein-Karte und Protokoll getrennt einstellen, damit ich die Karte seitlich sparen und das Protokoll trotzdem zentral haben kann.
24. Als Arzt will ich, dass eine abgelehnte Einarbeitung im Protokoll mit Grund erscheint, damit eine stehengebliebene Klammer erklärt ist.
25. Als Arzt will ich, dass Werte, die das Modell erfolgreich eingearbeitet hat, nicht als „nicht eingebaut“ gemeldet werden, damit das Protokoll nicht ständig falschen Alarm gibt.
26. Als Arzt will ich, dass nach Ablauf der Leerlaufzeit die Karte das anzeigt, damit ich weiß, dass die nächste Äußerung den Baustein einsetzt.
27. Als Arzt will ich, dass die Leerlaufzeit keinen Text von selbst schreibt, damit ich die Kontrolle über das Feld behalte.
28. Als Arzt will ich, dass ein **Schlagwort** in einer Äußerung mehrere Sätze auf einmal auswählen kann, damit schnelles Diktat ohne Pausen funktioniert.
29. Als Arzt will ich, dass eine **Verneinung** per Sprache und per Klick erreichbar ist, damit beide Wege gleichwertig sind.
30. Als Arzt will ich, dass eine erneute Nennung derselben Vorlage den Baustein nicht doppelt einsetzt, damit der Befund nicht zwei Fassungen enthält.
31. Als Arzt will ich, dass genannte Werte in einen bereits aktiven Baustein fließen statt einen zweiten einzusetzen, damit ich nachbessern kann.
32. Als Arzt will ich, dass eine **Auswahlklammer** nur dann deterministisch gefüllt wird, wenn ich das Optionswort wörtlich sage, damit nichts geraten wird.
33. Als Arzt will ich, dass eine Auswahlklammer aus einer Äußerung wie „Patient fiel durch“ durch die **Einarbeitung** zu „negativ“ werden kann, damit ich nicht in Klammer-Syntax sprechen muss.
34. Als Arzt will ich, dass runde Klammern in der Vorlage als **Eingabefeld** gelten und runde Klammern im eingesetzten Text als **Klammerfassung**, damit die Herkunft und nicht die Form über die Bedeutung entscheidet.
35. Als Arzt will ich, dass eine misslungene Einarbeitung die Klammer stehen lässt statt Text zu erfinden, damit der Befund nie falsch wird.
36. Als Arzt will ich, dass im Sprach-Pfad Zusatzangaben nur angehängt und nie ersetzt werden, damit die bereits gesendete Fassung in der Ziel-App nicht unkorrigierbar wird.
37. Als Arzt will ich, dass im Klick-Pfad dasselbe passiert wie im Sprach-Pfad, damit ich beim Mischen der Bedienarten kein anderes Verhalten bekomme.
38. Als Arzt will ich, dass ein neuer Baustein den vorigen sauber beendet, damit kein halb gefüllter Baustein im Feld stehen bleibt.
39. Als Arzt will ich, dass ein Themenwechsel den Baustein einsetzt und die Äußerung normal weiterläuft, damit ich nicht mitten im Satz unterbrochen werde.
40. Als Arzt will ich, dass Fließtext vor dem Vorlagennamen sofort übernommen wird, damit er nicht verloren geht.
41. Als Arzt will ich, dass Fließtext in derselben Ansage wie die Schlagwörter hinter dem Baustein landet, damit ich in einem Atemzug sprechen kann.
42. Als Arzt will ich, dass „Vorlage Anamnese Trauma fertig“ in einer Äußerung funktioniert, damit ich nicht zwei Runden brauche.
43. Als Arzt will ich, dass das Protokoll nur von mir geleert wird, damit ich entscheide, wann ein Hinweis erledigt ist.
44. Als Arzt will ich einen Schließen-Knopf am Protokoll, damit ich es ohne Maus-Umwege wegräumen kann.
45. Als Arzt will ich, dass jede Entscheidung der Zustandslogik ohne Browser prüfbar ist, damit Fehler in den Regeln als Test auffallen und nicht erst am Patientenfenster.

## Implementation Decisions

### Ein Modul, eine Entscheidung

Es entsteht **ein** reines Modul für den Lebenszyklus. Seine öffentliche Form ist eine
Entscheidungsfunktion:

- **Eingabe**: der aktive Baustein (oder keiner), die laufende Füll-Sitzung (oder keine), die
  Äußerung, der Zeitpunkt, die bekannten Vorlagen.
- **Ausgabe**: der neue Zustand (aktiver Baustein, Füll-Sitzung, Auswahl, **Anker**, Protokoll) und
  eine geordnete Liste von **Wirkungen**.

Das Modul enthält **keinen** React-, DOM-, Netz- oder Datenbank-Bezug. Es entscheidet, es führt
nicht aus.

### Wirkungen statt Nebenwirkungen

Die Seitenkomponente führt die Wirkungen aus. Die Wirkungsarten sind Teil des Vertrags:

| Wirkung | Bedeutung |
|---|---|
| `Baustein einsetzen` | Der Baustein geht mit dem bisherigen Stand in den Text. |
| `Baustein schließen` | Vorschau, grüne Box und Auswahl werden geräumt. |
| `Leeren Freitext-Block öffnen` | Hinter dem geschlossenen Baustein ein neues Diktatfeld. |
| `Diktat übernehmen` | Die Äußerung läuft durch den normalen Textpfad. |
| `Protokoll ergänzen` | Eine Zeile für **Nicht eingebaut**. |
| `Einarbeitung anstoßen` | **Klammerfassungen** werden an das Modell gegeben. |

Eine Entscheidung, die keine Wirkung erzeugt, ist ein Fehler — insbesondere darf eine Äußerung
**nie** stillschweigend verschwinden.

### Die Entscheidungsleiter

Die Reihenfolge ist Teil der Entscheidung und wird in der Spezifikation festgehalten, weil sie
mehrfach Ursache von Fehlern war:

1. **Läuft eine Füll-Sitzung?** Dann zuerst prüfen, ob die Äußerung dieselbe Vorlage erneut nennt
   (weiterführen statt neu einsetzen), dann, ob sie den Leerlauf beendet, sonst die Äußerung auf
   die Sitzung anwenden.
2. **Ist ein Baustein aktiv und die Äußerung ein eigenständiger Schließbefehl?** Dann schließen
   (`fertig`) beziehungsweise schließen (`abbrechen`).
3. **Ist ein Baustein aktiv und die Äußerung enthält ein Schlagwort?** Dann Auswahl übernehmen und
   den **Anker** setzen.
4. **Ist ein Baustein aktiv, kein Schlagwort, aber ein Anker?** Dann die Äußerung zur
   **Klammerfassung** des Ankers machen und die **Einarbeitung** anstoßen.
5. **Nennt die Äußerung einen Vorlagennamen?** Dann weiterführen, deduplizieren, Füll-Modus starten
   oder einsetzen.
6. **Sonst:** Diktat.

### Eigenständiger Schließbefehl

Ein Schließbefehl zählt nur, wenn **beides** gilt: Der Baustein ist aktiv, und die Äußerung besteht
aus dem Befehl allein. Die bestehende Wortzahl-Grenze bleibt der Schutz gegen Sätze wie „Die
Therapie ist fertig geplant“. Die Befehlswörter und die Grenze werden **einmal** definiert und von
allen Pfaden geteilt — heute liegen sie an mehreren Stellen mit leicht abweichendem Verhalten.

### Anker

- Entsteht durch **jede** Auswahl: Klick und Sprache gleichwertig.
- Ein **Schlagwort** in der Äußerung schlägt ihn.
- Gilt für **eine** Äußerung.
- Endet mit der Äußerung, der nächsten Auswahl, dem Schließen des Bausteins oder dem Ende des
  Füll-Modus.
- Wird in der grünen Box angezeigt.

### Bedienart

Die **Bedienart** ist eine reine Anzeige-Entscheidung. Sie steuert, welche Fläche betont wird
(Schlagwortliste gegenüber Klick-Flächen), und schaltet **kein** Verhalten ab. Deshalb ist sie kein
Teil des Entscheidungszustands.

### Nicht eingebaut

Wird ein Sitzungsprotokoll im Entscheidungszustand, mit Bausteinname und Grund je Zeile. Gespeist
aus zwei Quellen:

1. **Deterministische Reste**: Werte, die keinem **Eingabefeld** zugeordnet werden konnten, **nur
   wenn keine Einarbeitung lief**. Werte, die an das Modell gingen, zählen nicht als „nicht
   eingebaut“.
2. **Abgelehnte Einarbeitungen**: Lehnt die Sicherung ein Modellergebnis ab, wird das mit Grund
   protokolliert.

Es wird ausschließlich vom Arzt geleert (Schließen-Knopf), nie durch Öffnen, Einsetzen oder
Schließen eines Bausteins.

### Einheitliche Anwendung der Auswahl

Der bisherige Unterschied zwischen Sprach-Pfad (nur anhängen) und Klick-Pfad (ersetzen) wird
vereinheitlicht: Der Entscheidungszustand trägt die Information, ob nur angehängt werden darf, und
alle Pfade verhalten sich danach gleich. Ein Mischen der Bedienarten darf kein anderes Ergebnis
liefern als zwei getrennte Sitzungen.

### Klammern

- **Auswahlklammern** werden nur bei wörtlich genannten Optionswörtern deterministisch aufgelöst.
- Alles andere geht als **Klammerfassung** an die **Einarbeitung**; die Einarbeitung darf eine
  Auswahlklammer auflösen, wenn der Einschub direkt daneben steht (ADR-0003).
- Die **Herkunft** entscheidet über runde Klammern: in der Vorlage **Eingabefeld**, im eingesetzten
  Text hinter einem Satz **Klammerfassung**.

### Leerlauf

Die Leerlaufzeit bleibt faul geprüft: Der Zustandswechsel passiert erst bei der nächsten Äußerung,
kein Zeitgeber schreibt Text. Der Entscheidungszustand trägt ein Kennzeichen „abgelaufen“, das die
Oberfläche anzeigt.

### Oberfläche

- **Eine** Anzeige für **Nicht eingebaut**, nicht drei. Sichtbar sobald Inhalt vorhanden, ohne
  Rücksicht auf Feld, Modus oder geöffnete Karte.
- Zwei unabhängige Positions-Einstellungen nach dem **Muster** der bestehenden Baustein-Karte:
  eine für die Baustein-Karte, eine für das Protokoll, jeweils `center | side`, getrennt
  gespeichert.
- In der Position `center` wird das Protokoll unter den Textfeldern angeheftet. Für die Höhe gilt
  die bestehende Regel des Repos: Flex-Aufteilung oder `vh`/`calc`, **nie** Prozent-Höhe gegen eine
  flex-berechnete Elternhöhe.
- Die grüne Box zeigt den **Anker**.

## Testing Decisions

**Gute Tests** prüfen äußeres Verhalten: eine Äußerung und ein Zustand hinein, ein neuer Zustand und
Wirkungen heraus. Sie prüfen **nicht**, wie die Entscheidung intern aufgebaut ist, welche Funktion
sie aufruft oder wie die Seitenkomponente verdrahtet ist.

- **Einziger neuer Testpunkt** ist das Entscheidungsmodul. Es wird tabellengetrieben geprüft: eine
  Liste von Fällen aus (Zustand, Äußerung) nach (Zustand, Wirkungen), damit jede Regel der Leiter
  einen benannten Fall hat.
- **Vorhandene Vorbilder** sind die reinen Zustandstests der Füll-Sitzung und der optionalen Sätze;
  sie zeigen, dass die Logik ohne Browser prüfbar ist, und werden als Stil übernommen.
- **Die Quelltext-Tests** für den Lebenszyklus (reguläre Ausdrücke auf die Seitenkomponente) werden
  durch Verhaltenstests am Entscheidungsmodul ersetzt. Sie prüfen heute die Form des Codes, nicht
  sein Verhalten, und haben Fehler wie „abbrechen öffnet“ nicht gefunden. Layout-Tests für
  Anheften und Leisten bleiben, weil sie echte Anzeige-Eigenschaften prüfen.
- **Ein Verdrahtungstest** bleibt zulässig für das, was das Modul nicht abdeckt: dass die
  Seitenkomponente tatsächlich alle Wirkungen ausführt und keine eigene Entscheidung trifft.
- **Die Einarbeitungs-Sicherung** wird um den Fall erweitert, dass eine Auswahlklammer aufgelöst
  wird; sie muss weiterhin jeden Inhaltsverlust ablehnen.

## Out of Scope

- Das Datenbankschema der Bausteine und die Vorlagen-Verwaltung.
- Die Erkennung der Baustein- und Vorlagennamen selbst (bestehende Erkennung bleibt).
- Die Gestaltung der Werkzeugleiste und das Anheften der KI-Leiste.
- Die Sprach- und Text-Pipeline außerhalb der Äußerungs-Zuordnung (Formatierung, Löschbefehle,
  Absätze).
- Das Modell selbst und die Qualität seiner Antworten — nur, wann es gefragt wird und was mit
  seiner Antwort geschieht.
- Weitere Bausteine und Vorlagen-Inhalte.

## Further Notes

- Die Entscheidungen stehen in ADR-0003 (Klammerfassung statt Auflösung) und ADR-0004 (ein aktiver
  Baustein, ein Lebenszyklus). Beide sind bindend; Abweichungen sind zu benennen, nicht still zu
  überschreiben.
- Der bestehende Quelltext enthält mehrere Stellen, die dieser Spezifikation widersprechen; sie sind
  als Fehler zu behandeln, nicht als Vorlage: „abbrechen“ setzt ein und öffnet danach, das
  Protokoll wird beim Öffnen und Einsetzen geleert, und die Anzeige des Füll-Modus läuft an der
  grünen Box vorbei.
- Der Umbau ist groß. Er lohnt sich, weil jede weitere Regel danach an einer Stelle steht und
  geprüft werden kann, statt in einer Komponente mit mehreren tausend Zeilen zu verschwinden.
- Begriffe sind `GLOSSARY.md` zu entnehmen und dort zu verwenden: **Baustein**, **Satz**,
  **Schlagwort**, **Variante**, **Verneinung**, **Zusatzangabe**, **Füll-Modus**, **Aktiver
  Baustein**, **Bedienart**, **Klammerfassung**, **Einarbeitung**, **Eingabefeld**,
  **Auswahlklammer**, **Anker**, **Nicht eingebaut**.
