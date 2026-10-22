Status: ready-for-agent

# 07: Klammerfassung — Besitz der Klammern

**What to build:** Jede Klammer hat einen Besitzer. Eine **Auswahlklammer** wird beim Erkennen nur
noch dann gefüllt, wenn der Arzt das Optionswort **wörtlich** sagt („links" → `[links/rechts]`) —
da wird nichts geraten. Alles andere geht als **Klammerfassung** an die Einarbeitung, und die darf
eine Auswahlklammer auflösen, wenn der Einschub direkt daneben steht.

Damit wird der Fall aus der Praxis möglich: Vorlage „Memory test = [positiv/negativ]", Ansage
„Patient fiel durch" → Klammerfassung → Einarbeitung → „Memory test = negativ". Heute ist der Prompt
ausdrücklich **verboten**, eine Auswahlklammer anzufassen, deshalb bleibt sie für immer stehen.

Zusätzlich festgehalten: Die **Herkunft** entscheidet über runde Klammern, nicht die Form — in der
Vorlage sind sie **Eingabefelder**, im eingesetzten Text hinter einem Satz sind sie
**Klammerfassungen**.

**Blocked by:** 02

- [ ] Die deterministische Auflösung greift nur noch bei wörtlich genannten Optionswörtern; jeder
      andere Fall bleibt unaufgelöst stehen und geht in die Einarbeitung.
- [ ] Die Einarbeitung darf eine Auswahlklammer auflösen, wenn der Einschub direkt daneben steht.
- [ ] `[[a/b]]`-Mehrfachauswahl und Beschriftungen in Klammern (`DAS 28(CRP)`) bleiben unangetastet.
- [ ] Eine runde Klammer in der Vorlage wird weiterhin als **Eingabefeld** behandelt
      (`Schober: (Schober)`), eine runde Klammer im eingesetzten Text als **Klammerfassung**.
- [ ] Die Sicherung lehnt weiterhin jedes Ergebnis ab, das Inhalt verliert; eine Ablehnung landet im
      Protokoll (Ticket 05).
- [ ] Tests: wörtliches Optionswort löst auf; „Patient fiel durch" bleibt zunächst als Klammerfassung
      stehen und wird nach der Einarbeitung zu „negativ"; eine misslungene Einarbeitung lässt die
      Klammer stehen.
