Status: ready-for-agent

# 03: „abbrechen" schließt den Baustein

**What to build:** Sagt der Arzt „abbrechen", wird der Baustein mit dem bisherigen Stand eingesetzt
und **geschlossen** — Vorschau geräumt, grüne Box weg, Auswahl verworfen. Bisher setzte „abbrechen"
den Baustein ein und öffnete ihn anschließend wieder, also genau das Gegenteil.

Zusätzlich abgesichert, weil ein Umbau es leicht kaputt machen würde: ohne aktiven Baustein bleiben
„fertig" und „abbrechen" gewöhnliche Wörter im Diktat, und eine lange Äußerung, die das Wort enthält,
bleibt ein Satz.

**Blocked by:** 02

- [ ] „abbrechen" setzt die bisher eingegebenen Werte in den Text ein (nichts geht verloren) und
      schließt den Baustein.
- [ ] Nach „abbrechen" ist kein Baustein aktiv, die Vorschau ist geräumt und hinter dem Baustein
      steht ein leerer Freitext-Block für weiteres Diktat.
- [ ] „Patient möchte Behandlung abbrechen" wird ohne aktiven Baustein ganz normal diktiert.
- [ ] „Die Therapie ist fertig geplant" beendet auch mit aktivem Baustein nichts.
- [ ] „Trauma fertig" wählt weiterhin den Satz **und** schließt — das Schlagwort geht nicht verloren.
- [ ] Ein Test hält fest, dass beide Wege (Sprache und Knopf in der grünen Box) dasselbe Ergebnis
      liefern.
