Status: ready-for-agent

# 06: Nicht eingebaut — eine Anzeige

**What to build:** Das Protokoll erscheint an **einer** Stelle statt an dreien, und zwar immer, sobald
es Inhalt hat — unabhängig davon, welches Feld aktiv ist, in welchem Modus der Arzt ist und ob eine
Vorschaukarte offen ist. Heute steht es an zwei Stellen in der Seitenkomponente und einmal in der
Vorschaukarte, eine davon nur im Befund-Modus, und man musste scrollen, um es zu sehen.

Die Position ist einstellbar wie bei der Baustein-Karte, aber **getrennt** gespeichert: Der Arzt kann
die Karte seitlich wollen und das Protokoll trotzdem zentral unter den Textfeldern.

**Blocked by:** 05

- [ ] Es gibt genau **eine** Anzeige für das Protokoll; die beiden bisherigen Stellen und der Eintrag
      in der Vorschaukarte sind entfernt.
- [ ] Die Anzeige erscheint, sobald das Protokoll Inhalt hat, und verschwindet nicht beim Wechsel des
      Feldes oder Modus.
- [ ] Die Anzeige hat einen Schließen-Knopf; nur er leert das Protokoll.
- [ ] Die Position lässt sich zwischen seitlich und zentral umschalten und wird über Sitzungen hinweg
      gemerkt — unter einem **eigenen** Schlüssel, unabhängig von der Baustein-Karte.
- [ ] In der zentralen Position ist die Anzeige unter den Textfeldern angeheftet und bleibt erreichbar,
      ohne dass der Text weggescrollt werden muss.
- [ ] Für die Höhe gilt die Repo-Regel: Flex-Aufteilung oder `vh`/`calc`, nie eine Prozent-Höhe gegen
      eine flex-berechnete Elternhöhe.
- [ ] Ein Layout-Test prüft, dass die Anzeige bei vorhandenem Inhalt im Baum steht, auch wenn kein
      Baustein aktiv ist.
