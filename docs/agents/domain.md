# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context repo:

```
/
├── AGENTS.md
├── GLOSSARY.md
├── docs/
│   ├── adr/
│   │   ├── 0002-briefvorlage-ist-ein-baustein.md
│   │   ├── 0003-klammerfassung-statt-klammer-aufloesung.md
│   │   └── 0004-ein-aktiver-baustein-ein-lebenszyklus.md
│   ├── FORMATIERUNGSREGELN.md
│   └── agents/            ← diese Dateien
└── lib/
```

Kein `GLOSSARY-MAP.md` → ein Kontext. `GLOSSARY.md` gilt für das ganze Repo.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

Besonders relevant für dieses Repo, weil die Begriffe leicht verwechselt werden:

- **Baustein** — nicht „Vorlage“ oder „Template“. **Briefvorlage** ist ein Baustein, kein eigener Objekttyp (ADR 0002).
- **Satz** — der wählbare Teil einer Vorlage; nicht „Optionssatz“.
- **Klammerfassung** — der sichtbare Zwischenstand; **Einarbeitung** ist der Modell-Schritt; **Eingabefeld** und **Auswahlklammer** sind Vorlagen-Elemente. Diese vier nicht gegeneinander austauschen.
- **Anker** — der Satz, auf den eine Äußerung ohne Schlagwort wirkt.
- **Nicht eingebaut** — das Sitzungsprotokoll, keine Warnung.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0004 (ein aktiver Baustein, ein Lebenszyklus), but worth reopening because…_
