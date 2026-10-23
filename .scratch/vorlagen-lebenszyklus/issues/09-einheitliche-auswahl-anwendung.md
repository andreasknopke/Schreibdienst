Status: ready-for-agent

# 09: Einheitliche Anwendung der Auswahl

**What to build:** Ob eine Zusatzangabe eine vorhandene Zeile **ersetzt** oder nur **angehängt** wird,
darf nicht davon abhängen, ob der Arzt geklickt oder gesprochen hat. Der Grund für den Unterschied ist
technisch: Im Sprach-Pfad ist der Text bereits an die Ziel-App gesendet und dort nicht mehr
korrigierbar. Diese Einschränkung wird zu einer Eigenschaft des Entscheidungszustands, und alle Pfade
verhalten sich danach gleich.

Für den Arzt heißt das: Eine Mischung aus Klicken und Sprechen im selben Baustein führt zum selben
Ergebnis wie zwei getrennte Sitzungen.

**Blocked by:** 02

- [ ] Der Entscheidungszustand trägt die Information, ob nur angehängt werden darf (Transport-Grenze).
- [ ] Alle Pfade wenden eine Auswahl nach derselben Regel an; kein Pfad ersetzt, wenn nur Anhängen
      erlaubt ist, und keiner hängt an, wenn Ersetzen erlaubt ist.
- [ ] Eine Mischung aus Klick und Sprache liefert dasselbe Ergebnis wie zwei getrennte Sitzungen —
      ein Test stellt beide Wege gegenüber.
- [ ] Das Entfernen einer abgewählten Zeile ist im Nur-Anhängen-Pfad weiterhin **nicht** möglich und
      wird auch nicht versucht.
- [ ] Ein Test hält die Transport-Grenze fest, damit sie nicht versehentlich aufgehoben wird.
