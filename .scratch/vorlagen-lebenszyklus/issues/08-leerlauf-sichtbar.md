Status: ready-for-agent

# 08: Leerlauf sichtbar

**What to build:** Läuft die Leerlaufzeit ab, sieht der Arzt das. Heute bleibt die Karte unverändert
„aktiv" aussehend, obwohl der Modus beim nächsten Wort endet — kommt der Arzt nach einer Minute
zurück, wirkt alles wie vorher.

Die Prüfung bleibt faul: kein Zeitgeber schreibt Text und keiner verändert Zustand von selbst. Nur
die Anzeige sagt, was gilt.

**Blocked by:** 02

- [ ] Nach Ablauf der Leerlaufzeit zeigt die Baustein-Karte „abgelaufen — nächste Äußerung setzt ein".
- [ ] Die Anzeige ändert sich beim Ablauf, ohne dass eine weitere Äußerung nötig ist.
- [ ] Kein Zeitgeber schreibt Text ins Feld und keiner beendet den Füll-Modus von selbst; der
      Zustandswechsel passiert weiterhin erst bei der nächsten Äußerung.
- [ ] Die nächste Äußerung setzt den Baustein ein und wird normal weiterverarbeitet, wie bisher.
- [ ] Ein Test prüft, dass der Zustandswechsel erst bei der Äußerung passiert, und die Anzeige
      unabhängig davon korrekt ist.

## Umsetzung (22.10.2026)

Ein **Anzeige**-Zeitgeber in der Seitenkomponente setzt `fillIdleExpired`; er schreibt keinen Text
und beendet nichts. Die Restzeit-Rechnung steht in `lib/fillIdleDisplay.ts` und ist gegen `isFillIdle`
geprüft — Anzeige und Verhalten können nicht auseinanderlaufen.

Der Zeitgeber hängt an `lastValueAt`, also an der letzten **wertenden** Äußerung: „ähm“ hält den
Modus offen, verschiebt die Frist aber nicht, genau wie `isFillIdle`.

Die Anzeige leitet sich aus dem Zeitgeber-Kennzeichen ab, **nicht** aus `Date.now()` beim Rendern.
Sonst hinge sie an einem Zustand, der nichts bewirkt, und wäre nur zufällig richtig — die Prüfung
hat genau diesen Fehler in der ersten Fassung gefunden.

**Nicht hier:** Der Zustand trägt weiterhin ein eigenes `idleExpired`, das nur `decide` setzt und
das niemand liest. Es wurde nicht angefasst, weil es zum Entscheidungszustand gehört (Ticket 02);
sichtbar wird der Leerlauf über den Anzeige-Zeitgeber.

