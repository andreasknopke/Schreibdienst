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

## Umsetzung (22.10.2026)

Eine Zeile in `lib/bausteinLifecycle.ts`: `closeAfterInsert` gilt für `complete` **und** `abort`.
Der Füll-Modus endet in beiden Fällen; eingesetzt wird der bisherige Stand, nichts geht verloren.

**Zwei Lücken, die die Prüfung gefunden hat** (beide behoben, beide betrafen „fertig“ genauso):

1. **Block steht schon im Text.** `commitVoiceTemplate` setzt dann nichts ein — und schloss deshalb
   auch nicht. „fertig“/„abbrechen“ ließen den Arzt im Baustein. Beide Wege ziehen das Schließen
   jetzt nach, wenn nichts eingesetzt wurde.
2. **Der Knopf hatte dieselbe Lücke** (`if (!inserted) return`). Damit ist die Gleichheit beider
   Wege nicht nur behauptet, sondern hergestellt.

**Offen, absichtlich:** `closeBaustein` räumt weiterhin `templateUnusedText`. Damit verschwinden
nicht untergebrachte Angaben beim Abschließen. Das ist **Ticket 05** („Einträge werden nie durch
Öffnen, Einsetzen oder Schließen eines Bausteins entfernt“) und wird dort behoben, nicht hier.

**Zum Parity-Test:** Die Seitenkomponente lässt sich nicht rendern, deshalb prüft der Test in
`activeTemplateOptionalSentences.test.ts` nur die **Verdrahtung** beider Wege. Das Verhalten selbst
deckt `bausteinLifecycle.test.ts` ab („fertig“ und „abbrechen“ ergeben dieselben Wirkungen).

