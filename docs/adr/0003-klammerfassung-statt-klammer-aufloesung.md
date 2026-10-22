# Klammerfassung statt Auflösung beim Erkennen

Eine **Auswahlklammer** wird beim Erkennen nur noch auf **exakte Optionswörter** aufgelöst
(„links“ → `[links/rechts]`); das ist der einzige verbliebene deterministische Pfad, weil er
nichts raten muss. Alles andere — auch „Patient fiel durch“ → `[positiv/negativ]` — läuft über
die **Klammerfassung** und die asynchrone **Einarbeitung**: Der Prompt darf eine Auswahlklammer
auflösen, wenn der Einschub direkt daneben steht. Damit hat jede Klammer genau einen Besitzer.

Zusätzlich gilt: **die Herkunft entscheidet, nicht die Form.** Im gespeicherten Baustein sind
runde Klammern immer **Eingabefelder** (`Schober: (Schober)`); in eingesetztem Text hinter einem
Satz sind sie immer **Klammerfassungen**. Nur die Herkunft trennt die beiden Bedeutungen, nicht
der Klammerinhalt.

## Betrachtete Alternativen

- **Altes System behalten** (Klammern beim Erkennen füllen). Abgelehnt: Es muss raten, und Raten
  ist genau der Teil, der nicht funktioniert hat. Es bleibt nur für die Fälle, in denen es nichts
  zu raten gibt.
- **Altes System ganz entfernen.** Abgelehnt: Ein exaktes Optionswort ist kostenlos und ohne
  Modell zu erkennen; es dafür durch einen LLM-Aufruf zu schicken wäre langsamer und unsicherer.
- **Klammerform entscheiden lassen** (z. B. „mit Schrägstrich = Auswahl, ohne = Angabe“).
  Abgelehnt: Genau diese Ähnlichkeit hat den Prompt gezwungen zu raten.

## Konsequenzen

- Der Prompt `prompts/templates/optional-annotations.ts` Regel (c) ist zu lockern: Auswahlklammern
  mit Einschub daneben dürfen aufgelöst werden.
- Ein stehengebliebener Einschub ist ein sichtbarer, reparierbarer Zustand — Vertrauen in den Text
  kommt vor Form.
