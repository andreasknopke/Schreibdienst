# Voxtral Lokal – Mistral STT auf eigener GPU

Mistral's Voxtral ist ein Open-Weight Speech-to-Text-Modell, das lokal auf NVIDIA GPUs läuft.  
Es wird über **vLLM** als OpenAI-kompatibler Server bereitgestellt.

**Links:**
- Modell: https://huggingface.co/mistralai/Voxtral-Mini-3B-2507
- Realtime-Modell: https://huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602
- Docs: https://docs.mistral.ai/capabilities/audio_transcription/
- Blog: https://mistral.ai/news/voxtral-transcribe-2

---

## Verfügbare Modelle

| Modell | Parameter | VRAM (fp16) | Geschwindigkeit | Sprachen |
|--------|-----------|-------------|-----------------|----------|
| `mistralai/Voxtral-Mini-3B-2507` | 3B | ~6-8 GB | Schnell | 9 (inkl. DE) |
| `mistralai/Voxtral-Mini-4B-Realtime-2602` | 4B | ~8-10 GB | Echtzeit-Streaming | 9 (inkl. DE) |
| `mistralai/Voxtral-Small-24B-2507` | 24B | ~48 GB | Langsamer, höchste Qualität | 9 (inkl. DE) |

**Empfehlung:** `Voxtral-Mini-3B-2507` für die Transkription in Schreibdienst. Schreibdienst spricht Voxtral Lokal ausschließlich über HTTP (`POST /v1/audio/transcriptions`) an — auch für Live-Diktate (Chunk-Modus). Der WebSocket-Realtime-Endpoint (`/v1/realtime`) wird von Schreibdienst nicht mehr verwendet.

### GPU-Anforderungen

| GPU | VRAM | Mini 3B | Mini 4B Realtime | Small 24B |
|-----|------|---------|------------------|-----------|
| RTX 3060 | 12 GB | ✅ | ✅ | ❌ |
| RTX 3090 / 4090 | 24 GB | ✅ | ✅ | ❌ |
| V100 | 32 GB | ✅ | ✅ | ❌ |
| A100 | 40/80 GB | ✅ | ✅ | ✅ (40GB) |

---

## Installation

### Voraussetzungen

- **NVIDIA GPU** mit mindestens 12 GB VRAM
- **NVIDIA Treiber** ≥ 525 (für CUDA 12.x)
- **Python** ≥ 3.10
- **HuggingFace Account** (Modelle erfordern Lizenzzustimmung auf HuggingFace)

### Schritt 1: NVIDIA Treiber prüfen

```bash
nvidia-smi
# Sollte GPU-Name und Treiber-Version zeigen
```

### Schritt 2: Python-Umgebung erstellen

```bash
python3 -m venv ~/voxtral-env
source ~/voxtral-env/bin/activate
```

### Schritt 3: vLLM und Mistral-Audio installieren

```bash
pip install vllm "mistral-common[audio]"
```

> **Hinweis:** Die Installation dauert einige Minuten und lädt PyTorch, CUDA-Binaries etc.

### Schritt 4: HuggingFace Login

Die Voxtral-Modelle erfordern eine Lizenzzustimmung auf HuggingFace:

1. Öffne https://huggingface.co/mistralai/Voxtral-Mini-3B-2507
2. Klicke auf "Agree and access repository"
3. Erstelle ein Token unter https://huggingface.co/settings/tokens

```bash
pip install huggingface_hub
huggingface-cli login
# Token eingeben
```

### Schritt 5: vLLM Server starten

```bash
vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 \
  --port 8000 \
  --tokenizer-mode mistral \
  --config-format mistral \
  --load-format mistral \
  --max-model-len 8192 \
  --enforce-eager \
  --dtype half \
  --gpu-memory-utilization 0.9
```

Der erste Start dauert **5-15 Minuten** (Modell-Download ~6 GB).

### Schritt 6: Testen

```bash
# Health-Check
curl http://localhost:8000/health

# Transkription testen
curl http://localhost:8000/v1/audio/transcriptions \
  -F file=@test-audio.wav \
  -F model=mistralai/Voxtral-Mini-3B-2507 \
  -F language=de \
  -F response_format=verbose_json
```

Erwartete Antwort:
```json
{
  "text": "Der transkribierte Text...",
  "segments": [
    {"text": "Der transkribierte", "start": 0.0, "end": 1.5},
    {"text": "Text...", "start": 1.5, "end": 2.8}
  ],
  "language": "de"
}
```

---

## In Schreibdienst einbinden

### .env.local konfigurieren

```bash
# Voxtral Lokal Server
VOXTRAL_LOCAL_URL=http://localhost:8000

# Optional: anderes Modell (wenn nicht Voxtral-Mini-3B-2507)
# VOXTRAL_LOCAL_MODEL=mistralai/Voxtral-Mini-4B-Realtime-2602

# Optional: zweiter Voxtral-Endpoint (z. B. zweite GPU/Instanz)
# VOXTRAL_LOCAL_URL2=http://localhost:8001
```

### Zweiter Endpoint pro Nutzer (VOXTRAL_LOCAL_URL2)

Im Benutzer-Modul kann root einzelnen Nutzern den zweiten Endpoint zuweisen
(Checkbox „Zweiten Voxtral-Endpoint verwenden“). Für diese Nutzer gilt:

- Transkription läuft über `VOXTRAL_LOCAL_URL2` (Fallback auf
  `VOXTRAL_LOCAL_URL`, wenn die Variable nicht gesetzt ist).
- Das Auto-Chunking nutzt eine Pause von 1500 ms statt der Standard-1200 ms.
  Kürzere Werte (z. B. 250 ms) schnitten bereits bei kleinem Zögern ab, die
  Engine hängte an jeden Chunk einen Satzpunkt – das Ergebnis war mit Punkten
  durchsetzt. 1,5 s schneiden nur noch an echten Sprechpausen.
- Der Satzpunkt, den die Engine an das Ende jedes Chunks setzt, wird entfernt
  (sonst stünde nach jedem Chunk ein Punkt mitten im Satz). Frage- und
  Ausrufezeichen, Abkürzungen (`z.B.`, `Dr.`) sowie explizit diktiertes
  „Punkt“/„Satzende“ bleiben erhalten. Schreibt die Engine das gesprochene
  „Punkt“ als reines Satzzeichen (Chunk ohne Wörter), bleibt dieser Punkt
  ebenfalls stehen – ein zusätzlicher Satzzeichen-Chunk verdoppelt ihn aber
  nicht.
- Ausgeschriebene Zahlwörter werden in Ziffern umgewandelt („zweiundzwanzig
  Milligramm“ → „22 Milligramm“, „zwei Komma fünf“ → „2,5“). Die Umwandlung
  erfolgt vor der Wörterbuch-Korrektur in `lib/germanNumbers.ts`; Artikel
  („ein Mann“) und Wörter, die nur mit einer Zahl beginnen („Dreieck“,
  „einseitig“, „Zweimal“), bleiben unverändert. Fällt eine Dezimalzahl in zwei
  Chunks („achtzehn Komma“ + „fünf“), wird das Komma an **jeder** Textfuge ohne
  Leerzeichen zusammengezogen („18,5“) – im Diktattext, beim Anhängen von
  Bausteinen und beim Schreiben ins Eingabefeld (`isDecimalNumberJunction` /
  `joinAtDecimalJunction` in `lib/textInsertion.ts`). Auch die
  Satzzeichen-Normalisierung der Inline-Formatierung setzt nach einem
  Dezimalkomma kein Leerzeichen (`spaceAfterPunctuation` in
  `lib/textFormatting.ts`); ein Satzkomma vor einer Zahl („Tabletten, 2“)
  bleibt dagegen mit Leerzeichen stehen.

### Provider auswählen

In der Schreibdienst-UI unter **Einstellungen → Transkriptions-Provider**:
- Wähle **"Voxtral Lokal (vLLM/GPU)"**

Oder per API:
```bash
curl -X POST http://localhost:3000/api/config \
  -H "Content-Type: application/json" \
  -H "Authorization: Basic $(echo -n root:passwort | base64)" \
  -d '{"onlineService": "voxtral_local"}'
```

---

## Windows 11 mit WSL2

### 1. WSL2 einrichten

```powershell
# PowerShell als Administrator
wsl --install
# Neustart, dann Ubuntu starten
```

### 2. NVIDIA Treiber (Windows-seitig)

- Aktuellen Game-Ready oder Studio-Treiber installieren: https://www.nvidia.com/Download/index.aspx
- **Kein CUDA Toolkit in WSL2 nötig** — der Windows-Treiber stellt CUDA automatisch bereit

### 3. GPU in WSL2 prüfen

```bash
nvidia-smi
# Sollte deine GPU zeigen (z.B. "Tesla V100-PCIE-32GB")
```

### 4. Installation in WSL2

```bash
# Python venv
sudo apt update && sudo apt install python3-venv python3-pip -y
python3 -m venv ~/voxtral-env
source ~/voxtral-env/bin/activate

# vLLM installieren
pip install vllm "mistral-common[audio]"

# HuggingFace Login
pip install huggingface_hub
huggingface-cli login

# Server starten
vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9
```

Der Server ist dann von Windows unter `http://localhost:8000` erreichbar.

### 5. Realtime-Modell unter WSL2 (optional, von Schreibdienst nicht verwendet)

Schreibdienst benötigt das Realtime-Modell nicht — Live-Diktate laufen über das Batch-Modell (3B) im HTTP-Chunk-Modus. Die folgenden Schritte sind nur relevant, wenn der WebSocket-Endpoint `ws://localhost:8000/v1/realtime` anderweitig genutzt werden soll.

```bash
source ~/voxtral-env/bin/activate

vllm serve mistralai/Voxtral-Mini-4B-Realtime-2602 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9
```

WebSocket ist dann unter `ws://localhost:8000/v1/realtime` erreichbar (WSL2 leitet Ports automatisch weiter).

---

## GPU-spezifische Flags

| GPU-Generation | `--dtype` | `--enforce-eager` | Anmerkung |
|---------------|-----------|-------------------|-----------|
| Pascal (GTX 1080, V100) | `half` | Ja | Kein Flash Attention 2 |
| Ampere (RTX 3090, A100) | `auto` | Optional | Flash Attention 2 verfügbar |
| Ada (RTX 4090) | `auto` | Nein | Beste Performance |

### V100-Optimierung

```bash
vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 \
  --enforce-eager \
  --dtype half \
  --gpu-memory-utilization 0.9 \
  --max-num-seqs 4
```

### RTX 4090 Optimierung

```bash
vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 \
  --dtype auto \
  --gpu-memory-utilization 0.9 \
  --max-num-seqs 8
```

---

## Als Systemdienst (Linux)

Damit der vLLM-Server beim Systemstart automatisch läuft.

### Batch-Modell (3B) als Dienst

```bash
sudo tee /etc/systemd/system/voxtral.service << 'EOF'
[Unit]
Description=Voxtral vLLM Transcription Server (Batch)
After=network.target

[Service]
Type=simple
User=$USER
WorkingDirectory=/home/$USER
Environment="PATH=/home/$USER/voxtral-env/bin:/usr/local/bin:/usr/bin"
ExecStart=/home/$USER/voxtral-env/bin/vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
```

### Realtime-Modell (4B) als Dienst

```bash
sudo tee /etc/systemd/system/voxtral-realtime.service << 'EOF'
[Unit]
Description=Voxtral vLLM Realtime Transcription Server (WebSocket)
After=network.target
Conflicts=voxtral.service

[Service]
Type=simple
User=$USER
WorkingDirectory=/home/$USER
Environment="PATH=/home/$USER/voxtral-env/bin:/usr/local/bin:/usr/bin"
ExecStart=/home/$USER/voxtral-env/bin/vllm serve mistralai/Voxtral-Mini-4B-Realtime-2602 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF
```

> **Hinweis:** `Conflicts=voxtral.service` stellt sicher, dass nicht beide gleichzeitig laufen (gleicher Port, gleiche GPU).

### Dienst aktivieren

```bash
# $USER durch tatsächlichen Benutzernamen ersetzen, dann:
sudo systemctl daemon-reload

# Für Schreibdienst immer das Batch-Modell (3B) verwenden:
sudo systemctl enable voxtral
sudo systemctl start voxtral

# (Nur falls der WebSocket-Realtime-Endpoint anderweitig gebraucht wird:)
sudo systemctl enable voxtral-realtime
sudo systemctl start voxtral-realtime

# Zwischen Modi wechseln:
sudo systemctl stop voxtral-realtime && sudo systemctl start voxtral
sudo systemctl stop voxtral && sudo systemctl start voxtral-realtime

# Logs anschauen
journalctl -u voxtral-realtime -f
```

---

## Docker-Alternative

### Batch-Modell (3B)

```bash
docker run --gpus all -p 8000:8000 \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -e HUGGING_FACE_HUB_TOKEN=hf_xxx \
  vllm/vllm-openai:latest \
  --model mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9
```

### Realtime-Modell (4B) — für Live-Diktat

```bash
docker run --gpus all -p 8000:8000 \
  -v ~/.cache/huggingface:/root/.cache/huggingface \
  -e HUGGING_FACE_HUB_TOKEN=hf_xxx \
  vllm/vllm-openai:latest \
  --model mistralai/Voxtral-Mini-4B-Realtime-2602 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9
```

> Der WebSocket-Endpoint ist automatisch unter `ws://localhost:8000/v1/realtime` erreichbar.

---

## Chunk-Modus (Live-Diktat und Offline-Diktat)

Schreibdienst transkribiert auch Live-Diktate im **Chunk-Modus**: Nach jeder Sprachpause wird ein Audio-Schnipsel per HTTP an `POST /v1/audio/transcriptions` gesendet. Text erscheint daher mit kurzer Verzögerung während des Sprechens.

### Batch vs. Realtime — wann welches Modell?

| | Batch (3B) | Realtime (4B) |
|---|---|---|
| **Modell** | `Voxtral-Mini-3B-2507` | `Voxtral-Mini-4B-Realtime-2602` |
| **API** | HTTP `POST /v1/audio/transcriptions` | WebSocket `ws://…/v1/realtime` |
| **Nutzung in Schreibdienst** | ✅ Live- und Offline-Diktat | ❌ nicht mehr unterstützt |
| **VRAM** | ~6-8 GB | ~8-10 GB |

> **Wichtig:** Beide Modelle können **nicht gleichzeitig** auf einer GPU laufen (gleicher Port). Für Schreibdienst genügt das Batch-Modell (3B) — es bedient sowohl Live-Diktate (Chunk für Chunk) als auch nachträgliche Transkriptionen.

### Schritt 1: Batch-Modell starten (für Schreibdienst erforderlich)

```bash
source ~/voxtral-env/bin/activate

vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 \
  --port 8000 \
  --tokenizer-mode mistral \
  --config-format mistral \
  --load-format mistral \
  --max-model-len 8192 \
  --enforce-eager \
  --dtype half \
  --gpu-memory-utilization 0.9
```

Erster Start dauert **5-10 Minuten** (Download ~8 GB).

### Schritt 2: HTTP-Endpoint testen

```bash
# Health-Check (HTTP)
curl http://localhost:8000/health

# Transkription testen
curl -s http://localhost:8000/v1/audio/transcriptions \
  -F file=@test.wav -F model=mistralai/Voxtral-Mini-3B-2507
```

### Schritt 3: In Schreibdienst nutzen

In der UI den Provider **"Voxtral Lokal (vLLM/GPU)"** wählen. Schreibdienst sendet die Audio-Chunks im Chunk-Modus per HTTP an `POST /v1/audio/transcriptions` mit `response_format=verbose_json` und `timestamp_granularities[]=segment|word`, damit die Zeitstempel für das Mitlesen ankommen. Lehnt der Server `verbose_json` ab (HTTP 400/422), wird automatisch einmal mit `response_format=json` wiederholt – dann gibt es Text, aber kein Mitlesen.

### Zeitstempel-Formate der Lane

Der Adapter akzeptiert beide vLLM-Varianten und normalisiert sie auf `Segment[]`:

```json
// Variante A: segments[] (Whisper/Voxtral) – words[] optional
{"text":"…","segments":[{"start":0,"end":2.5,"text":"…","words":[{"word":"Das","start":0,"end":0.3}]}]}

// Variante B: nur words[] auf oberster Ebene (z. B. Cohere Transcribe) – segments[] ist leer
{"text":"…","segments":[],"words":[{"word":"Das","start":0,"end":0.3}]}
```

Bei Variante B werden die Wörter serverseitig zu Segmenten gruppiert (Satzende, Pause ≥ 1 s oder 30 s Segmentlänge). Fehlen Zeitstempel komplett, bleibt `segments` leer und das Frontend meldet „Mitlesen nicht verfügbar (keine Wort-Zeitstempel)“.

### Funktionsweise (Chunk-Modus)

Nach jeder Sprachpause schneidet die Browser-Erkennung (VAD) ein Audio-Schnipsel ab und schickt es als WAV an `POST /api/transcribe`. Die Server-Route leitet es an `POST /v1/audio/transcriptions` des vLLM-Servers weiter.

**Audio-Format:** WAV (PCM16, 16 kHz, Mono)  
**Wörterbuch:** Fachwörter aus dem Schreibdienst-Wörterbuch werden bei Voxtral bewusst **nicht** als Prompt gesendet — beim Voxtral Mini 3B verursacht das prompt-Feld Halluzinationen und Kommentare.  
**Diktat-Logik:** Sprachbefehle wie "Punkt" werden client-seitig erkannt und in Satzzeichen umgewandelt

### V100-Optimierung

```bash
vllm serve mistralai/Voxtral-Mini-3B-2507 \
  --host 0.0.0.0 --port 8000 \
  --tokenizer-mode mistral --config-format mistral --load-format mistral \
  --max-model-len 8192 --enforce-eager --dtype half \
  --gpu-memory-utilization 0.9 --max-num-seqs 4
```

---

## Troubleshooting

### "CUDA out of memory"

```bash
# Kleinere max-model-len verwenden
--max-model-len 4096

# Oder weniger parallele Anfragen
--max-num-seqs 1
```

### "Model not found" / 403

- HuggingFace Login prüfen: `huggingface-cli whoami`
- Lizenz auf der Modell-Seite akzeptiert?
- Token hat Read-Berechtigung?

### Server startet, aber GPU wird nicht genutzt

```bash
# CUDA verfügbar?
python3 -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

### Langsame Transkription

- `nvidia-smi` prüfen: GPU-Auslastung sollte bei >80% liegen
- `--max-num-seqs` erhöhen für mehr Parallelität
- Bei V100: `--enforce-eager` ist Pflicht (kein Flash Attention)

### vLLM startet nicht unter WSL2

```bash
# Prüfe ob NVIDIA Container runtime verfügbar ist
docker run --rm --gpus all nvidia/cuda:12.0.0-base-ubuntu22.04 nvidia-smi

# Falls nicht: Docker Desktop Settings prüfen
# ✅ "Use the WSL 2 based engine"
# ✅ Resources → WSL Integration → Ubuntu aktivieren
```

### HTTP-Endpoint erreichbar? (Chunk-Modus)

- **Falscher Pfad?** Schreibdienst sendet an `POST /v1/audio/transcriptions` (HTTP), nicht an `/v1/realtime`.
- **Port blockiert?** `lsof -i :8000` prüfen
- **Firewall?** WSL2 leitet Ports normalerweise automatisch weiter. Falls nicht: `netsh interface portproxy add v4tov4 listenport=8000 listenaddress=0.0.0.0 connectport=8000 connectaddress=$(wsl hostname -I | awk '{print $1}')` in PowerShell
- **Browser-Konsole prüfen:** `F12` → Console → nach `[Voxtral]` Meldungen suchen

### Kein Text beim Live-Diktat

- **Mikrofon-Berechtigung?** Browser muss Mikrofon-Zugriff erlauben (HTTPS oder localhost)
- **vLLM Logs prüfen:** `journalctl -u voxtral -f` — kommen HTTP-Anfragen an `/v1/audio/transcriptions` an?
- **Audio-Format:** Schreibdienst normalisiert bei Bedarf auf WAV (PCM16, 16 kHz, Mono)

---

## Vergleich: Voxtral Lokal vs. Cloud

| | Voxtral Lokal (vLLM) | Mistral Cloud API | WhisperX Lokal |
|---|---|---|---|
| **Kosten** | Nur Strom (~€10/Monat) | ~$0.02/min | Nur Strom |
| **Datenschutz** | ✅ 100% lokal | ❌ Cloud | ✅ 100% lokal |
| **Qualität (DE)** | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ |
| **Geschwindigkeit** | GPU-abhängig | Schnell | GPU-abhängig |
| **Timestamps** | ✅ Segmente | ✅ Segmente | ✅ Wort-Level |
| **context_bias** | ❌ (verursacht Halluzinationen, bewusst nicht gesendet) | ❌ | ❌ (initial_prompt) |
| **Live-Diktat** | ✅ (HTTP-Chunk-Modus) | ✅ (HTTP-Chunk-Modus) | ✅ (HTTP-Chunk-Modus) |
| **Min. GPU** | 12 GB VRAM | Keine | 6 GB VRAM |
| **Setup** | Mittel | Einfach (API Key) | Einfach (Docker) |

---

## Env-Variablen Übersicht

| Variable | Default | Beschreibung |
|----------|---------|-------------|
| `VOXTRAL_LOCAL_URL` | `http://localhost:8000` | URL des vLLM-Servers (HTTP + WS) |
| `VOXTRAL_LOCAL_MODEL` | `mistralai/Voxtral-Mini-3B-2507` | HuggingFace Modell-ID (Batch) |
| `PHONEM_SIDECAR_URL` | *(leer)* | Optionaler Phonem-Sidecar (CTC), z. B. `http://192.168.188.185:8002`. Leer = Phone-Kanal aus (Pipeline wie bisher). |
| `PHONEM_MODE` | `full` | `off` \| `detect` (nur markieren, Trockenlauf) \| `full` (Phonem gewinnt, ersetzt) |
| `PHONEM_SIDECAR_TIMEOUT_MS` | `2000` | Timeout des Sidecar-Aufrufs (best-effort) |
| `PHONEM_LOG_PHONES` | *(leer)* | `1`/`true`/`on` = Diagnose: Sidecar bei jedem Chunk fragen und die vollständige Phone-Kette im Server-Log ausgeben (auch ohne Schlüsselwort aus dem Verwechslungswörterbuch). Läuft parallel zur Transkription, daher ohne spürbare Extrazeit. |

> **Phone-Kanal (optional):** Läuft der Sidecar (siehe
> `tickets/phonem-sidecar/`) parallel zu Voxtral, liefert er die akustischen
> Phone. Diese werden über die **Kölner Phonetik** in denselben Zifferncode
> umgerechnet wie die Wörterbuchwörter und im vorhandenen Wörterbuch-Index
> nachgeschlagen – so fällt z. B. „Gonarthrose" (Voxtral) gegen das akustisch
> korrekte „Gonalgie" auf. Ohne `PHONEM_SIDECAR_URL` verhält sich alles exakt
> wie zuvor. Details: `docs/PHONEM_SIDECAR.md`.


> **WebSocket-URL:** Wird automatisch aus `VOXTRAL_LOCAL_URL` abgeleitet:  
> `http://localhost:8000` → `ws://localhost:8000/v1/realtime`  
> `https://voxtral.example.com` → `wss://voxtral.example.com/v1/realtime`
