# Spec: Robustes IPA-Phonem-Matching für Voxtral-Wortänderungen

## Problem

Die akustische Gegenprüfung (`lib/phonemeCologne.ts` + `lib/confusableDictionary.ts`)
erkennt subtile Wortverwechslungen nicht. Beispiel: „Arteria" wird als „Atria"
transkribiert und die Akustik bestätigt fälschlich „Atria".

Ursachen:

1. IPA → Kölner Phonetik ist verlustreich: vokalisiertes `/r/` (`ɐ`) wird als Vokal
   (`0`) gemappt und alle nicht-initialen Vokale werden gestrichen. `Arteria`
   (`a ɐ t eː ʁ i a`) und `Atria` (`a t ʁ i a`) ergeben denselben Code `027`.
2. Kölner Code wird nur exakt nachgeschlagen — kein Ähnlichkeits-Score, kein
   Margin-Vergleich zwischen geschriebenem Wort und Alternative.
3. Sliding-Window ohne Kontextverankerung: kurze Codes kollidieren im ganzen Satz.
4. `PHONEM_MODE=detect` wird in `/api/transcribe` ignoriert (immer stille Ersetzung).

## Lösung

Rein TypeScript im Repo; die Sidecar-API (`POST /v1/phonemize` → `phones`, `frames`)
bleibt unverändert.

Drei neue tiefe Module:

- `lib/germanG2p.ts` — deterministisches deutsches/medizinisches Regel-G2P mit
  Aussprachevarianten (u. a. Koda-`/r/` als `ʁ` **und** `ɐ`, Diphthong-Splits,
  medizinische Endungen `-ia`, `-algie`, `-ose`, `Ch-`, `V-`, `C-`).
- `lib/ipaAlignment.ts` — artikulatorische IPA-Merkmale und gewichtete Distanz
  (Substitution/Indel), satzverankertes Alignment `alignTranscriptToPhones()` und
  lokales Kandidaten-Scoring `scoreCandidatesInRegion()`.
- `lib/phonemeMatcher.ts` — abgestufte Entscheidungs-Engine:
  - Stufe A (Verwechslungs-Wörterbuch): `cost(geschrieben)` vs. `cost(Alternative)`
    im lokalisierten Phone-Fenster → `replace` (hoher Margin) / `suggest`
    (`[A/B]`, mittlerer Margin) / `keep`.
  - Stufe B (generelle Abweichung, opt-in `PHONEM_GENERAL_CHECK=1`): nur bei
    stabilen Nachbarankern, nur Klammer-Vorschläge, nie stille Ersetzung.

Ziel: `Arteria`/`Atria` in beide Richtungen korrekt unterscheiden, keine neuen
False Positives, keine Zusatzlatenz im Stop-Pfad (Parallel-Prefetch).
