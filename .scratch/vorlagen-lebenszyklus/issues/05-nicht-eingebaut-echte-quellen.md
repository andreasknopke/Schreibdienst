Status: ready-for-agent

# 05: Nicht eingebaut — echte Quellen

**What to build:** Das Protokoll **Nicht eingebaut** berichtet nur noch, was wirklich nicht
untergebracht wurde. Heute meldet es Werte, die an das Modell gegangen sind und dort erfolgreich
eingearbeitet wurden — also ständig falschen Alarm — und verschweigt gleichzeitig den interessanten
Fall: eine **abgelehnte Einarbeitung**.

**Blocked by:** 02

- [ ] Deterministische Reste erscheinen im Protokoll **nur**, wenn keine Einarbeitung lief. Werte,
      die an das Modell gingen, zählen nicht als „nicht eingebaut", auch wenn sie nicht wörtlich im
      Text stehen.
- [ ] Eine abgelehnte Einarbeitung erscheint mit **Grund** (z. B. „Inhalt wäre verloren"). Bisher
      blieb sie nirgends sichtbar.
- [ ] Das Protokoll lebt im Entscheidungszustand, nicht in einem eigenen React-Zustand neben ihm.
- [ ] Jede Zeile nennt den Baustein, zu dem sie gehört, damit ein gewachsener Eintrag als Verlauf
      lesbar bleibt.
- [ ] Einträge werden **nie** durch Öffnen, Einsetzen oder Schließen eines Bausteins entfernt.
- [ ] Ein Test prüft beide Quellen und den Fall „Modell hat eingearbeitet" (kein Eintrag).

## Umsetzung (22.10.2026)

`log` lebt im Entscheidungszustand, `appendLog` ist rein. `decide` faltet die Reste eines
Einsetzens direkt in den Zustand — **kein** eigener Wirkungsfall, sonst stünde derselbe Eintrag
zweimal (die Prüfung hat genau das gefunden).

Die Anzeige ist eine **Sicht**: `syncBausteinMirrors` ist der einzige Schreiber, die ✕-Knöpfe rufen
`clearLifecycleLog`. Vorher schrieben vier Stellen unabhängig, und ✕ leerte nur den Text — der
Eintrag kam beim nächsten Abgleich zurück.

Quellen des Protokolls:

1. **Deterministische Reste** aus `decide` (nur wenn `needsIntegration` falsch ist).
2. **Abgelehnte Einarbeitung** mit Grund (`flushAnnotationIntegration`).
3. **Übersprungene Einarbeitung** (Baustein-Pfad aktiv) mit Grund.
4. **Netzfehler** bei der Einarbeitung.
5. Der **Knopf-Pfad** des Füll-Modus, der nicht durch `decide` läuft.

**Bewusst nicht hier:** Die Anzeige ist weiterhin an drei Stellen gerendert und an den
Befund-Modus gebunden. Das ist Ticket 06.

