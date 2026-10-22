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

## Umsetzung (22.10.2026)

**Der deterministische Pfad brauchte keine Änderung.** `stripOptionPrefix` vergleicht schon exakte
Optionswörter, `[[a/b]]` und `(CRP)` werden davon nicht berührt. Kriterien 1, 3 und 4 waren im
Erkennungspfad bereits erfüllt; die Arbeit lag in Prompt und Sicherung.

**Prompt:** Eine Auswahlklammer darf aufgelöst werden, wenn der Einschub direkt daneben steht und
eindeutig zu genau einer Option gehört. Beschriftung bleibt, `[[a/b]]` bleibt tabu. Damit gibt es
vier Klammerarten statt drei (`docs/FORMATIERUNGSREGELN.md` nachgezogen).

**Sicherung:** Ein fehlender Angabentext wird nur entschuldigt, wenn eine **Einfachauswahl**
unmittelbar davor aufgelöst wurde (kein Satzende, keine weitere Klammer dazwischen) und genau eine
ihrer Optionen im Ergebnis steht. Die Längenquote wird gegen den Text gemessen, den es nach der
Auflösung geben **soll**.

**Zwei Fehler der ersten Fassung** (von der Prüfung gefunden, beide behoben):

1. **Global statt pro Angabe.** Eine aufgelöste Klammer schaltete die Prüfung für *alle* Angaben ab —
   in `„Memory test: [positiv/negativ] (Patient fiel durch) VAS (7/10)"` verschwand `7/10` unbemerkt.
2. **Mehrfachauswahl wurde aufgelöst.** `[[morgens/abends/nachts]]` ist keine Entscheidung, die eine
   Angabe treffen kann; sie wird jetzt weder im Prompt noch in der Sicherung angefasst.

**Nicht prüfbar, bewusst:** Ob die Zuordnung „eindeutig" war, kann die Sicherung nicht beurteilen —
das ist eine Aufgabe des Modells. Sie prüft stattdessen die Folgen: genau eine Option, direkt hinter
der Angabe, Beschriftung erhalten, kein anderer Inhaltsverlust.

