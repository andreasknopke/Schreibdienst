# Abschnitte sind Marker im Vorlagentext

Eine **Briefvorlage** ist in **Abschnitte** gegliedert (Anamnese, Befund, Testergebnisse).
Wir legen fest: Die Gliederung steht als **Marker im Text der Vorlage** — eine Zeile, die nur aus
dem Namen und einem Doppelpunkt besteht (`Anamnese:`, `Befund:`). Es gibt **keine** eigene Tabelle
für Abschnitte und **kein** Feld am Satz, das auf eine Abschnitts-ID zeigt.

## Betrachtete Alternativen

- **Eigene Tabelle `template_sections`.** Abgelehnt: Der Text der Vorlage *ist* der Brief — mit
  Markern steht die Struktur genau einmal da. Eine Tabelle wäre eine zweite Quelle, die mit dem
  Text auseinanderlaufen kann (Marker verschoben, Abschnitt gelöscht).
- **Anker am Satz** („nach dem Satz, der mit … beginnt“). Abgelehnt: bricht bei jeder
  Textänderung und ist beim Bearbeiten nicht zu sehen.
- **Unsichtbare ID im Text** (`{{s1}}`). Abgelehnt: Dann ist der Text nicht mehr der Brief, und
  ein unsichtbares Zeichen im Editor ist eine Fehlerquelle.

## Konsequenzen

- Die **Verbindung zwischen Satz und Abschnitt** ist der Abschnittsname (ein Textfeld am Satz).
  Er überlebt das Umsortieren des Textes; beim Umbenennen eines Markers müssen die Sätze
  mitgezogen werden (der Editor bietet das an), und ein Satz, dessen Abschnitt im Text fehlt,
  wird sichtbar gemeldet statt still ans Ende gehängt.
- Marker-Kollisionen mit vorhandener Syntax sind eine **echte** Sorgfaltspflicht: Ein Marker darf
  kein `[...]` enthalten (würde zum Eingabefeld), kein `(X)` neben passender Beschriftung und kein
  `**…**` (würde zu Fett umgewandelt). Eine Zeile, die **nur** `Name:` ist, ist geprüft unkritisch —
  sie bleibt unverändert im Befund. Direkt über einer Optionsklammer wird sie zur Beschriftung;
  das ist gewollt.
- **Zeilen wie `Diagnose: Gonarthrose` sind keine Marker** (es steht Inhalt hinter dem Doppelpunkt).
  Ohne diese Regel entstünden Scheinabschnitte aus echtem Brieftext.
- Zwei Marker mit demselben Namen sind ein Eingabefehler; er wird gemeldet.
