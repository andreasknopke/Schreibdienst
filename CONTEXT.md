# CONTEXT

Kurzer Einstieg in die Fachbegriffe und die wichtigsten Nahtstellen dieses Projekts.
Das Projekt ist ein medizinischer Diktatschreibdienst (Deutsch): gesprochener Text
wird transkribiert, per LLM korrigiert und zu Arztbriefen/Befunden formatiert.

## Fachbegriffe

- **Diktat**: der diktierte Roh-Text (bzw. dessen Transkription), der korrigiert wird.
- **Transkription**: das Ergebnis der Spracherkennung (Whisper / Voxtral / Double Precision).
- **Double Precision**: zwei Transkriptionen werden verglichen; unresolved Unterschiede
  gehen zur Auflösung an ein LLM (Merge).
- **Korrektur (correct)**: LLM-gestützte Textkorrektur mit Wörterbuch-/Gruppen-Prompt-Inserts.
- **Befund / Beurteilung / Methodik**: die drei Felder eines Befundtexts; werden einzeln
  oder gemeinsam korrigiert.
- **Abkürzung**: medizinische Kurzform, die aufgelöst bzw. erhalten bleibt.
- **Widerspruchsprüfung (contradiction-check)**: prüft einen Dokumenttext auf innere
  Widersprüche (Bestandteile zerlegen, dann kategorienweise prüfen).
- **Wörterbuch / Dictionary**: Fachbegriff-Listen (Alltag/Medical, Gruppen-, Standard-),
  die als Prompt-Inserts in die Korrektur einfließen.
- **Provider**: der LLM-Anbieter — `openai`, `lmstudio` (lokal) oder `mistral`.

## LLM-Zugriff (Nahtstelle)

Der LLM-Call-Kern liegt zentral in [`lib/llmClient.ts`](lib/llmClient.ts):

- `resolveConfig(req)` — löst die LLM-Konfiguration aus Runtime-Config (DB) + env-Fallbacks auf.
- `chat(config, messages, opts, deps)` — führt den Chat-Completion-Call aus und versteckt
  die Provider-Eigenheiten:
  - `Authorization`-Header nur bei `openai`/`mistral`.
  - `max_tokens`: nur bei `lmstudio`, außer `opts.maxTokens` ist explizit gesetzt.
  - `response_format: json_object` nur bei `openai` + `opts.jsonMode`.
  - `opts.timeoutMs` → AbortController-Timeout.
  - `opts.transform` → Nachbearbeitung des Antwort-Texts (z. B. `trimHorizontalWhitespace`).
  - `opts.meta` → Prompt-Logging (Opt-in) über `lib/llmPromptLog.ts`.
  - `deps.fetch` → fetch-Injektion für Tests.

Alle vier ehemaligen Duplikate (correct, dictationProcessor, contradiction-check,
Double-Precision-Merge) rufen jetzt `chat`/`resolveConfig` auf. Tests:
[`__tests__/llmClient.test.ts`](__tests__/llmClient.test.ts) (`npm test`, Jest via `next/jest`).

## Hinweise

- API-Keys kommen ausschließlich aus Umgebungsvariablen (`OPENAI_API_KEY`,
  `MISTRAL_API_KEY`); `lmstudio` braucht keinen echten Key.
- `useApiMode` (in `LLMConfig`) steuert nur das Chunking in `correct`/`dictationProcessor`
  und wird von `chat` ignoriert.
