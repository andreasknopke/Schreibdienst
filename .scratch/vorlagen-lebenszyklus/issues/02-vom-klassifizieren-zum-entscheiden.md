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
- [ ] Die Seitenkomponente führt die Wirkungen aus und trifft **keine** eigene Einordnung mehr; beide
      Eintrittspunkte laufen über die Entscheidung.
- [ ] Während des Füll-Modus ist derselbe Baustein aktiv wie der, der gefüllt wird — die grüne Box
      zeigt ihn (bisher zeigte sie nichts oder den vorigen).
- [ ] Eine Entscheidung ohne Wirkung ist nicht möglich; eine Äußerung kann nicht stillschweigend
      verschwinden. Ein Test prüft, dass jede Äußerung mindestens eine Wirkung erzeugt.
- [ ] Alle vorhandenen Tests laufen grün; die Anwendung verhält sich bis auf die Anzeige in der
      grünen Box sichtbar gleich.
