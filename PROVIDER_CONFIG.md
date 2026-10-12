# Transkriptions-Provider Konfiguration

Diese App unterstützt flexible Transkriptions-Provider: **WhisperX** (lokal/remote), **Mistral Cloud** (voxtral-mini-latest) und **Voxtral Lokal** (vLLM, HTTP-Chunk).

## Repositories für lokale Provider

- **WhisperX (HTTP/HTML API):** https://github.com/andreasknopke/WhisperX

Empfehlung: erst WhisperX stabil in Betrieb nehmen. Für die Double-Precision-Diktate kann zusätzlich Voxtral Lokal (vLLM) als zweiter Durchlauf betrieben werden.

## Konfigurations-Optionen

### ✅ Option 1: WhisperX lokal (Empfohlen)

**Vorteile:**
- 100% lokal, keine Cloud
- Keine API-Kosten
- Beste Qualität mit large-v2
- DSGVO-konform

**Setup:**
```bash
# In .env.local
TRANSCRIPTION_PROVIDER=whisperx
WHISPER_SERVICE_URL=http://localhost:5000
```

```bash
# WhisperX starten
docker-compose up -d whisper

# Oder ohne Docker:
cd whisper-service
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python app.py
```

**Repository-Hinweis:**
Wenn du den Service nicht aus diesem Repo-Ordner `whisper-service/` betreiben willst, nutze das dedizierte Repo:

```bash
cd /workspaces
git clone https://github.com/andreasknopke/WhisperX.git
cd WhisperX
# Start gemäß README (Docker empfohlen)
```

---

### 🌐 Option 2: WhisperX remote

**Vorteile:**
- Zentraler WhisperX-Server für mehrere Clients
- Leichtgewichtiges Frontend
- Gleiche Qualität wie lokal

**Setup:**
```bash
# In .env.local
TRANSCRIPTION_PROVIDER=whisperx
WHISPER_SERVICE_URL=https://your-whisper-server.com
```

**Server-Setup:**
```bash
# Auf deinem Server (z.B. Hetzner)
git clone <repo>
cd whisper-service
docker build -t whisperx .
docker run -d -p 5000:5000 --gpus all whisperx

# Oder mit docker-compose (siehe docker-compose.yml)
```

**Sicherheit für Remote-Setup:**
- Nutze HTTPS mit Reverse Proxy (nginx/Caddy)
- Aktiviere Basic Auth oder API-Keys
- Firewall: Nur bekannte IPs erlauben

Beispiel nginx Config:
```nginx
server {
    listen 443 ssl;
    server_name whisper.your-domain.com;
    
    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;
    
    location / {
        auth_basic "WhisperX";
        auth_basic_user_file /etc/nginx/.htpasswd;
        proxy_pass http://localhost:5000;
    }
}
```

---

### ☁️ Option 3: Mistral Cloud (voxtral-mini-latest)

**Vorteile:**
- Keine eigene Infrastruktur nötig
- Sofort einsatzbereit
- Keine Hardware-Anforderungen

**Nachteile:**
- Kosten: ~$0.02 pro Minute
- Daten gehen an Drittanbieter
- Internet-Verbindung erforderlich

**Setup:**
```bash
# In .env.local
TRANSCRIPTION_PROVIDER=mistral
MISTRAL_API_KEY=your_mistral_api_key
```

API-Key erhalten: https://console.mistral.ai/

---

### 🖥️ Option 4: Voxtral Lokal (vLLM, HTTP-Chunk)

**Vorteile:**
- 100% lokal, keine Cloud
- Keine API-Kosten
- Gute deutsche Qualität (Voxtral Mini 3B)

**Voraussetzung:** NVIDIA-GPU mit mindestens 6–8 GB VRAM.

**Setup:**
```bash
# In .env.local
TRANSCRIPTION_PROVIDER=voxtral_local
VOXTRAL_LOCAL_URL=http://localhost:8000
```

**Installation:** siehe [SETUP_VOXTRAL_LOKAL.md](SETUP_VOXTRAL_LOKAL.md).

**Wichtig:**
- Schreibdienst spricht Voxtral Lokal über HTTP (`POST /v1/audio/transcriptions`) an.
- Bei Double-Precision-Diktaten ist Voxtral Lokal standardmäßig der zweite Durchlauf.

---

**Hinweis:** Ein automatischer Provider-Wechsel bei Provider-Fehlern existiert nicht.
Schlägt der gewählte Provider fehl, schlägt der Durchlauf fehl und die Fehlermeldung
im UI sichtbar.

---

## Provider-Wechsel

Einfach `.env.local` ändern und Next.js neu starten:

```bash
# .env.local bearbeiten
nano .env.local

# Next.js neu starten
npm run dev
```

Keine Code-Änderungen nötig!

---

## Kosten-Vergleich

### 100 Stunden Transkription pro Monat

| Provider | Setup-Kosten | Laufende Kosten | Gesamt |
|----------|--------------|-----------------|---------|
| WhisperX lokal | €0 (oder Hardware) | ~€10 Strom | **€10/Monat** |
| WhisperX remote | €18.50 (Hetzner CPX31) | €0 | **€18.50/Monat** |
| Mistral Cloud | €0 | ~$120 (100h × ~$0.02/min) | **~€110/Monat** |
| Voxtral Lokal | €0 (oder Hardware) | ~€10 Strom | **€10/Monat** |

---

## Performance-Vergleich

| Provider | Modell | Geschwindigkeit | Qualität | Offline? |
|----------|--------|----------------|----------|----------|
| WhisperX lokal (GPU) | large-v2 | 2-4x Echtzeit | ⭐⭐⭐⭐⭐ | ✅ |
| WhisperX lokal (CPU) | medium | 10-20x Echtzeit | ⭐⭐⭐⭐ | ✅ |
| WhisperX remote | large-v2 | 2-4x Echtzeit | ⭐⭐⭐⭐⭐ | ❌ |
| Mistral Cloud | voxtral-mini-latest | ~1x Echtzeit | ⭐⭐⭐⭐⭐ | ❌ |
| Voxtral Lokal | Voxtral Mini 3B | GPU-abhängig | ⭐⭐⭐⭐⭐ | ✅ |

---

## Empfehlungen

### Für Entwicklung/Testing:
```bash
TRANSCRIPTION_PROVIDER=whisperx
WHISPER_SERVICE_URL=http://localhost:5000
WHISPER_MODEL=base  # Schnell zum Testen
```

### Für Produktion (kleine Praxis):
```bash
TRANSCRIPTION_PROVIDER=whisperx
WHISPER_SERVICE_URL=http://localhost:5000
WHISPER_MODEL=large-v2  # Beste Qualität
```

### Für Produktion (mehrere Standorte):
```bash
TRANSCRIPTION_PROVIDER=whisperx
WHISPER_SERVICE_URL=https://central-whisper-server.com
WHISPER_MODEL=large-v2
```

### Für Evaluierung/PoC:
```bash
TRANSCRIPTION_PROVIDER=mistral
MISTRAL_API_KEY=your_key
# Schnell loslegen ohne eigene GPU, später zu WhisperX oder Voxtral Lokal wechseln
```

---

## Troubleshooting

### WhisperX nicht erreichbar

**Problem:** `Error: WhisperX API error (connection refused)`

**Lösung:**
```bash
# WhisperX Service-Status prüfen
curl http://localhost:5000/health

# Logs checken
docker-compose logs whisper

# Neu starten
docker-compose restart whisper
```

### Mistral API-Fehler

**Problem:** `Error: MISTRAL_API_KEY not configured`

**Lösung:**
```bash
# API-Key in .env.local setzen
echo "MISTRAL_API_KEY=..." >> .env.local

# Next.js neu starten
npm run dev
```

### Langsame Transkription

**WhisperX:**
- GPU verwenden (siehe [SETUP_LOCAL_GPU.md](SETUP_LOCAL_GPU.md))
- Kleineres Modell: `WHISPER_MODEL=medium`
- Batch-Size erhöhen

**Mistral Cloud:**
- Bereits optimiert, ~1x Echtzeit

**Voxtral Lokal:**
- Kleinere Batch-Längen verwenden
- GPU mit mehr VRAM einsetzen

---

## Provider-Status anzeigen

Die API gibt den verwendeten Provider zurück:

```json
{
  "text": "Transkribierter Text...",
  "segments": [...],
  "language": "de",
  "provider": "whisperx"  // oder "mistral", "voxtral_local"
}
```

Im Browser-Console sieht man:
```
Transcription successful with whisperx
```

---

## Migrations-Guide

### Von einem Cloud-Provider zu WhisperX wechseln

1. **WhisperX installieren:**
   ```bash
   docker-compose up -d whisper
   ```

2. **.env.local anpassen:**
   ```bash
   TRANSCRIPTION_PROVIDER=whisperx
   WHISPER_SERVICE_URL=http://localhost:5000
   ```

3. **Testen:**
   ```bash
   curl -X POST http://localhost:3000/api/transcribe \
     -F "file=@test-audio.webm"
   ```

4. **Produktiv schalten:**
   - Monitoring aktivieren
   - Backup-Strategie für WhisperX-Service

### Von WhisperX zu Remote wechseln

1. **Remote Server aufsetzen:**
   ```bash
   # Auf Server
   git clone <repo>
   cd whisper-service
   docker-compose up -d
   ```

2. **Lokal nur URL ändern:**
   ```bash
   TRANSCRIPTION_PROVIDER=whisperx
   WHISPER_SERVICE_URL=https://your-server.com
   ```

Fertig! Keine Code-Änderungen nötig.

---

## Weitere Infos

- WhisperX Setup: [SETUP_LOCAL_GPU.md](SETUP_LOCAL_GPU.md)
- Docker Setup: [README.md](README.md#setup)
- Railway Cloud: [RAILWAY.md](RAILWAY.md)
