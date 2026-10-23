Status: ready-for-agent

# 02: Vom Klassifizieren zum Entscheiden

**What to build:** Die Einordnung aus Ticket 01 wird zur **Entscheidung**: Sie bekommt den Zustand
und gibt den neuen Zustand plus eine geordnete Liste von Wirkungen zurück. Der aktive Baustein ist
damit der einzige Besitzer des Lebenszyklus; die Füll-Sitzung ist eine Phase von ihm, kein zweiter
Zustand daneben. Die Seitenkomponente führt nur noch aus und entscheidet nichts mehr selbst.

**Blocked by:** 01

- [ ] Der Entscheidungszustand enthält: aktiven Baustein (oder keinen), Füll-Sitzung (oder keine),
      Auswahl der optionalen Sätze, Anker, Protokoll, Kennzeichen „Leerlauf abgelaufen".
- [ ] Die Entscheidungsfunktion hat die Form `(Zustand, Äußerung, Zeitpunkt, Vorlagen) → (Zustand,
      Wirkungen)` und ist rein.
- [ ] Alle Wirkungsarten der Spezifikation existieren als benannte Fälle (einsetzen, schließen,
      leeren Freitext-Block öffnen, Diktat übernehmen, Protokoll ergänzen, Einarbeitung anstoßen).
- [ ] Die Seitenkomponente führt die Wirkungen aus und trifft **keine** eigene Einordnung mehr.
- [ ] Während des Füll-Modus ist derselbe Baustein aktiv wie der, der gefüllt wird — die grüne Box
      zeigt ihn (bisher zeigte sie nichts oder den vorigen).
- [ ] Eine Entscheidung ohne Wirkung ist nicht möglich; eine Äußerung kann nicht stillschweigend
      verschwinden. Ein Test prüft, dass jede Äußerung mindestens eine Wirkung erzeugt.
- [ ] Alle vorhandenen Tests laufen grün; die Anwendung verhält sich bis auf die Anzeige in der
      grünen Box sichtbar gleich.

## Umsetzung (22.10.2026)

`lib/bausteinLifecycle.ts` mit `decide(state, utterance, context) → (state, effects)`, geprüft in
`__tests__/bausteinLifecycle.test.ts`. Die Seitenkomponente hält den Zustand in **einem** Ref
(`lifecycleRef`) und führt die Wirkungen über `applyLifecycleEffect` aus.

**Korrektur einer Annahme:** Der Pfad beim Aufnahme-Stopp (`applyTemplateChanges`) ist **kein**
zweiter Eintrittspunkt in dieselbe Leiter, sondern ein eigener, nicht-deterministischer Weg: Er gibt
gesammeltes Diktat an das Modell. Er bleibt unverändert, wird aber während eines Füll-Modus
übersprungen — sonst würde derselbe Text ein zweites Mal eingearbeitet.

**Zwei Wirkungsarten mehr als in der Spezifikation** (dort stehen sechs):

- `apply-selection` — schreibt die gewählten Sätze in den Text. Ohne diese Wirkung bliebe die
  Auswahl nur im Zustand stehen und der Text unverändert.
- `show-preview` — zieht Karte und grüne Box nach. Nötig, weil der Zustand jetzt der Besitzer ist
  und die React-Zustände nur Sichten darauf sind.
- `append-to-run` und `ignore` kommen aus zwei Sonderfällen: Werte, die unverändert an den Textlauf
  gehen, und eine bewusst verworfene Äußerung.

**Die React-Zustände bleiben als Sichten.** `activeTemplateContext`, `activeOptionalSelections` und
`templateFillSessionRef` werden über `openBaustein`, `closeBaustein` und `applyActiveOptionalSelections`
mitgeschrieben. Eine vollständige Zusammenlegung hätte über 50 Stellen betroffen; sie ist bewusst
nicht Teil dieses Tickets — die **Entscheidung** liegt aber bereits an einer Stelle.
**Korrektur (22.10.2026):** Das Kriterium „die grüne Box zeigt den Baustein während des Füll-Modus“
führte zu **zwei** Anzeigen gleichzeitig: Die grüne Box erschien zentral (weil der Baustein jetzt
aktiv ist) und die Karte zusätzlich seitlich (weil sie im Füll-Modus immer seitlich gezeigt wird).
Der Baustein bleibt Besitzer des Lebenszyklus, wird aber nur noch **einmal** angezeigt; die
Entscheidung liegt in `lib/bausteinAnzeige.ts` (Ticket 06). Im Füll-Modus gewinnt die Karte, weil
sie die noch fehlenden Werte zeigt.
