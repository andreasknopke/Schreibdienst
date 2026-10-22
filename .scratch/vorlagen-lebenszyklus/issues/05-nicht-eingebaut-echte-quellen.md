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
