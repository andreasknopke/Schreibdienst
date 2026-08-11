# Schreibdienst

Medizinische Diktate als Web-App: Audio (Mikrofon oder Datei) → Transkription via **KI-Systemen, die auf dem lokalen Krankenhaus-Server laufen** → Korrektur & Formatierung als Arztbrief/Befundbericht.

## Projektbeschreibung

**Schreibdienst** ist eine webbasierte Anwendung zur automatisierten Transkription, Korrektur und Formatierung medizinischer Diktate. Ärzte nehmen Befundberichte und Arztbriefe per Spracheingabe auf; das System transkribiert die Aufnahme serverseitig, wendet medizinische Wörterbücher und Korrekturregeln an und liefert einen strukturierten, fertig formatierten Text.

Die Anwendung ist für Praxen, Kliniken und radiologische Einrichtungen konzipiert und unterstützt zwei Arbeitsweisen:

- **Online-Diktat (Echtzeit):** Live-Transkription während des Sprechens mit sofortiger Korrektur – ideal am Arbeitsplatz.
- **Offline-Diktat (Warteschlange):** Aufnahme ohne Netzverbindung (z. B. auf Visite), Verarbeitung nach Wiederherstellung der Verbindung, anschließende Qualitätskontrolle durch das Sekretariat.

## Hauptfeatures

- **Sprachaufnahme im Browser** (MediaRecorder) oder **Datei-Upload** (MP3, WAV u. a.)
- **Direkt-Diktat:** Live-Übertragung des transkribierten Textes in beliebige Ziel-Anwendungen über den **Schreibdienst-Injektor** (Windows)
- **Serverseitige Transkription** durch KI-Systeme auf dem lokalen Server
- **Live-Mitlesen:** Transkription erscheint bereits während des Sprechens
- **KI-gestützte Korrektur** mit Änderungs-Ampel (grün/gelb/rot) und Diff-Highlighting
- **Medizinische Wörterbücher** – persönlich, gruppen- oder standardübergreifend
- **Textbausteine & Templates** für wiederkehrende Formulierungen
- **Custom Actions:** eigene KI-Prompts als direkt anwählbare Buttons
- **Zwei Dokumentmodi:** Befundbericht (Radiologie) und Arztbrief (Klinik)
- **Sprachsteuerung** (z. B. „Methodik Doppelpunkt“, „Neuer Absatz“, „Punkt“/„Komma“)
- **Offline-Modus (PWA)** mit Diktat-Warteschlange
- **Sekretariats-Workflow:** Review, Korrekturlesen und Freigabe
- **Export** als .docx oder in die Zwischenablage
- **Mehrbenutzerfähig** mit Rollen, persönlichen Einstellungen und eigenen Wörterbüchern
- **Mandantenfähig (Multi-Tenant)** über ein DB-Token-System

## Architekturüberblick

Das System besteht aus zwei Services:

| Service | Aufgabe |
|---------|---------|
| **Next.js App** | Frontend, API-Routen, Authentifizierung, Konfiguration |
| **Transkriptions-Service** | KI-basierte Speech-to-Text-Transkription |

```mermaid
flowchart LR
    UI[Browser / PWA] -->|Audio| API[Next.js App]
    API -->|Transkription| WX[Transkriptions-Service]
    WX -->|Rohtext| API
    API -->|korrigierter & formatierter Text| UI
```

**Typischer Verarbeitungsweg:**

1. **Aufnahme:** Audio wird im Browser aufgenommen oder als Datei hochgeladen.
2. **Transkription:** Der Transkriptions-Service wandelt das Audio in Rohtext um.
3. **Wörterbuch:** Benutzer-, Gruppen- und Standard-Wörterbücher korrigieren Fachbegriffe automatisch.
4. **KI-Korrektur:** Grammatik, Zahlen und Sprachsteuerung werden verarbeitet; ein Änderungs-Score zeigt den Umfang der Änderungen.
5. **Ausgabe:** Der fertige Text steht zur Freigabe bereit – im Editor, als .docx-Export oder in der Zwischenablage.

Optional lassen sich weitere Dienste anbinden: lokale KI-Systeme für die Korrektur oder alternative Transkriptions-Dienste.

### Produktions-Setup (Beispiel)

```
Internet → Reverse Proxy → Next.js App
                        → Transkriptions-Service
                        → MySQL Datenbank
```

## Technische Komponenten

| Bereich | Technologie |
|---------|-------------|
| Frontend | Next.js 14, React 18, TypeScript, Tailwind CSS |
| Backend | Next.js API-Routen, Node.js |
| Speech-to-Text | KI-Transkriptionssysteme (HTTP oder WebSocket) |
| KI-Korrektur | Lokale oder cloudbasierte KI-Systeme |
| Datenbank | MySQL (mandantenfähig) |
| Offline-Speicher | Browser (IndexedDB, PWA / Service Worker) |
| Bereitstellung | Docker, Docker Compose; optional NVIDIA CUDA (GPU) |

### Projekt-Struktur

```
/workspaces/Schreibdienst/
├── app/                    # Next.js App Router
│   ├── api/                # API-Routen
│   └── page.tsx            # Frontend
├── components/             # React-Komponenten
├── lib/                    # Helper-Funktionen
├── whisper-service/        # KI-Transkriptions-Service
│   ├── app.py              # Flask API
│   ├── requirements.txt
│   └── Dockerfile
├── cache/                  # Lokale Datenspeicherung
└── docker-compose.yml      # Multi-Service Setup
```

## Installation (Benutzer)

Für Ärzt:innen und Sekretariat – Schreibdienst nutzen, ohne eigene Server betreiben zu müssen.

### 1. Website aufrufen

Schreibdienst im Browser öffnen, z. B.:

```
https://schreibdienst.coolify.kliniksued-rostock.de/
```

Anschließend mit dem persönlichen Benutzernamen und Passwort anmelden (Zugangsdaten werden vom Administrator vergeben).

### 2. PWA auf dem Desktop installieren

Schreibdienst ist eine Progressive Web App (PWA) und lässt sich wie eine normale Desktop-Anwendung installieren:

1. Die Website in **Chrome** oder **Edge** öffnen.
2. In der Adressleiste auf das **Installations-Symbol** klicken (oder im Menü *„Schreibdienst installieren“* wählen).
3. Die App erscheint als eigenes Fenster mit **Desktop-Verknüpfung** und lässt sich direkt vom Desktop starten.

### 3. Injector in den Autostart legen

Der **Schreibdienst-Injektor** ermöglicht das Direkt-Diktat (Live-Übertragung des Textes in andere Anwendungen) und läuft unsichtbar im Hintergrund. Damit er nach jedem Windows-Login sofort verfügbar ist:

- **Empfohlen:** Den Injector-Installer (`schreibdienst-injector-setup-{version}.exe`) ausführen und im Assistenten die Option **„Automatisch starten beim Windows-Anmelden“** wählen.
- **Manuell:** `Win+R` → `shell:startup` öffnen und eine Verknüpfung auf `schreibdienst-injector.exe` in den Ordner legen.

Ausführliche Anleitung: [Deployment: Injector Kunde](docs/DEPLOY_INJECTOR_KUNDE.md)

## Datenspeicherung

### Live-Diktat

Beim Live-Diktat (Direkt-Diktat oder Online-Diktat im Editor) wird der Text **nicht automatisch gespeichert**. Der fertige Text liegt nur im Browser vor und muss aktiv gesichert werden:

- **Kopieren** (Strg+C) und in die Ziel-Anwendung (z. B. das Kliniksystem) einfügen, oder
- als **Word-Dokument (.docx)** exportieren bzw. in die Zwischenablage übernehmen.

### Offline-Diktat (Warteschlange)

Diktate, die über die **Offline-Warteschlange** (PWA) aufgenommen werden, werden nach der Verarbeitung **serverseitig in der Datenbank gespeichert** – inklusive Metadaten, Transkription und Korrekturprotokoll. Abgeschlossene Diktate können archiviert werden und bleiben danach durchsuchbar und wiederherstellbar (siehe [ARCHIVE_SYSTEM.md](ARCHIVE_SYSTEM.md)).

### Wo liegen die Server?

Sowohl der **Datenserver** (MySQL-Datenbank) als auch der **KI-Server** (Transkription/Korrektur) können **im Krankenhaus** betrieben werden. Die Audio- und Textdaten verlassen dann die Einrichtung nicht – eine Weitergabe an externe Dienste erfolgt nur, wenn dies in der Konfiguration ausdrücklich vorgesehen ist (z. B. optionaler Cloud-Fallback).

### Einstellungen

Die Datenbank-Verbindung und zugehörige Einstellungen werden im **Admin-Bereich** verwaltet:

- **Datenbank-Verbindung / DB-Token:** Verbindung zu einer bestimmten Datenbank herstellen (mandantenfähig, AES-verschlüsseltes Token)
- **Datenbank-Migrationen:** Schema auf den aktuellen Stand bringen
- **Datenbank-Export:** gesamte Datenbank als SQL-Datei herunterladen

## Installation (Betreiber)

Für Administrator:innen, die Schreibdienst selbst bereitstellen und betreiben.

### Voraussetzungen

**Lokale Entwicklung**
- Node.js ≥ 18
- Python 3.10+
- FFmpeg (für Audio-Verarbeitung)
- Optional: NVIDIA GPU mit CUDA für schnellere Transkription

**Docker (empfohlen)**
- Docker & Docker Compose
- Optional: NVIDIA Container Toolkit für GPU-Support

### Variante 1: Docker Compose (empfohlen)

```bash
# Services starten
docker-compose up -d

# Logs anschauen
docker-compose logs -f

# Services stoppen
docker-compose down
```

> **Hinweis:** Beim ersten Start lädt der Transkriptions-Service das KI-Sprachmodell herunter (ca. 3 GB); das kann einige Minuten dauern.

### Variante 2: Lokale Entwicklung

**Transkriptions-Service starten**

```bash
cd whisper-service

# Virtual Environment erstellen
python3 -m venv venv
source venv/bin/activate

# Dependencies installieren
pip install -r requirements.txt

# Service starten
python app.py
```

**Next.js App starten**

```bash
cd /workspaces/Schreibdienst

# Dependencies installieren
npm install

# Umgebungsvariablen konfigurieren
cp .env.example .env.local
# .env.local bearbeiten, z. B.:
# WHISPER_SERVICE_URL=http://localhost:5000

# Dev-Server starten
npm run dev
```

### Externe Transkriptions-Dienste (optional)

Optional können weitere Transkriptions-Dienste angebunden werden. Informationen zu unterstützten Systemen und deren Einrichtung finden sich in der [Entwicklerdokumentation](docs/ENTWICKLERDOKU.md).

### Installation verifizieren

```bash
# Transkriptions-Service (HTTP API)
curl http://localhost:5000/health

# Schreibdienst Health Check
curl http://localhost:3000/api/health
```

## Konfigurationshinweise

### Umgebungsvariablen (Next.js App, `.env.local`)

| Variable | Beschreibung |
|----------|--------------|
| `TRANSCRIPTION_PROVIDER` | Auswahl des Transkriptions-Anbieters (lokal oder Cloud) |
| `WHISPER_SERVICE_URL` | URL des lokalen Transkriptions-Service |
| `FAST_WHISPER_WS_URL` | WebSocket-URL für Echtzeit-Transkription (optional) |
| `ELEVENLABS_API_KEY` | API-Key für optionale Cloud-Dienste (optional) |
| `NEXT_PUBLIC_ENABLE_AGENT` | Aktiviert den optionalen Sprach-Agenten (`1`) |
| `NEXT_PUBLIC_ELEVENLABS_AGENT_ID` | Agent-ID des Sprach-Agenten |

### Transkriptions-Service (`.env`)

| Variable | Beschreibung |
|----------|--------------|
| `PORT` | Service-Port (Standard: 5000) |

### Anbieter-Konfiguration

Die Auswahl des Transkriptions- und Korrektur-Anbieters erfolgt über die Umgebungsvariablen der App. Empfohlene Einstellungen für den Produktionsbetrieb und Details zu unterstützten Anbietern finden sich in der [Entwicklerdokumentation](docs/ENTWICKLERDOKU.md).

### GPU-Support (optional)

In `docker-compose.yml` den GPU-Block auskommentieren:

```yaml
deploy:
  resources:
    reservations:
      devices:
        - driver: nvidia
          count: 1
          capabilities: [gpu]
```

Dazu das NVIDIA Container Toolkit installieren:

```bash
distribution=$(. /etc/os-release;echo $ID$VERSION_ID)
curl -s -L https://nvidia.github.io/nvidia-docker/gpgkey | sudo apt-key add -
curl -s -L https://nvidia.github.io/nvidia-docker/$distribution/nvidia-docker.list | sudo tee /etc/apt/sources.list.d/nvidia-docker.list

sudo apt-get update && sudo apt-get install -y nvidia-container-toolkit
sudo systemctl restart docker
```

## Rollen & Berechtigungen

| Rolle | Berechtigungen |
|-------|----------------|
| **Administrator** | Benutzerverwaltung, Systemkonfiguration, eigene Diktate/Wörterbücher/Textbausteine, alle Diktate einsehen und bearbeiten |
| **Arzt** | Eigene Diktate erstellen, eigenes Wörterbuch und eigene Textbausteine verwalten |
| **Sekretariat** | Alle Diktate einsehen und bearbeiten, eigene Textbausteine, Warteschlangen-Review, optional Verwaltung anderer Benutzerwörterbücher |

Grundprinzip: Standardnutzer sehen nur ihre eigenen Diktate und Daten; Sekretariat und Administratoren haben erweiterten Zugriff auf die globale Warteschlange und alle Diktate.

## API-Endpunkte

| Bereich | Endpunkt | Beschreibung |
|---------|----------|--------------|
| Auth | `POST /api/auth` | Login |
| Benutzer | `GET / POST / PATCH / DELETE /api/users` | Benutzerverwaltung (Admin) |
| Benutzer | `GET / PATCH /api/users/settings` | Eigene Einstellungen |
| Transkription | `POST /api/transcribe` | Audio-Transkription (`multipart/form-data`) |
| Korrektur | `POST /api/correct` | KI-Korrekturpipeline (Grammatik, Zahlen, Steuerbefehle) |
| Korrektur | `POST /api/quick-correct` | Schnelle Fachwort-Korrektur |
| Formatierung | `POST /api/format` | Formatierung als Befund oder Arztbrief |
| Wörterbuch | `GET / POST / PATCH / DELETE /api/dictionary` | Wörterbuch verwalten |
| Textbausteine | `GET / POST / PUT / DELETE /api/templates` | Templates verwalten |
| Textbausteine | `POST /api/templates/adapt` | Template per LLM anpassen |
| Custom Actions | `GET / POST / PUT / DELETE /api/custom-actions` | Eigene KI-Aktionen verwalten |
| Custom Actions | `POST /api/custom-actions/execute` | Aktion auf Text ausführen |
| Offline-Diktate | `GET / POST / PATCH / DELETE /api/offline-dictations` | Warteschlange verwalten |
| Offline-Diktate | `POST / GET /api/offline-dictations/worker` | Batch-Verarbeitung & Worker-Status |
| Offline-Diktate | `POST /api/offline-dictations/recorrect` | Abgeschlossenes Diktat neu korrigieren |
| Import | `POST /api/import-dictation` | SpeaKING-Import (XML + Audio) |
| Archiv | `GET / POST / DELETE /api/archive` | Diktate archivieren / entarchivieren |
| Logging | `GET /api/correction-log` | Korrektur-Log eines Diktats |
| Monitoring | `GET /api/stats` | System-, Job- und DB-Statistiken |
| Monitoring | `GET /api/health` | Health- und Diagnosedaten |
| Konfiguration | `GET / POST /api/config` | Runtime-Konfiguration (Änderungen nur root) |
| Konfiguration | `POST /api/config/migrate` | Datenbank-Migrationen (nur root) |
| Modell | `GET / POST /api/warmup` | Warmup und Service-Zustand |
| System | `GET / POST /api/whisperx-system` | Service-Health und Systemaktionen |
| System | `GET / DELETE /api/whisperx-recovery-logs` | Recovery-Logs & Statistiken |
| Mandant | `GET / POST /api/db-token` | DB-Token für Multi-Tenant (Erzeugung nur root) |

**Transkriptions-Service**

| Endpunkt | Beschreibung |
|----------|--------------|
| `GET /health` | Service-Status |
| `POST /transcribe` | Audio-Transkription |

**Authentifizierung:** Basic Auth per Header `Authorization: Basic <base64(Benutzer:Passwort)>`; bei mandantenfähigen Installationen zusätzlich Header `X-DB-Token`. Ausführliche Beispiele finden sich in der [API-Referenz](docs/API_REFERENZ.md) sowie in den Postman-/Insomnia-Collections.

## Beispiel-Workflows

### Online-Diktat (Echtzeit)

1. Der Arzt startet die Aufnahme im Browser.
2. Alle ca. 2 Sekunden werden Audio-Abschnitte transkribiert; der Text erscheint live („Mitlesen“).
3. Wörterbuch-Ersetzungen werden automatisch angewendet.
4. Nach dem Stoppen folgt optional die KI-Korrektur mit Diff-Highlighting und Änderungs-Score.
5. Der Arzt prüft den Text, ergänzt Textbausteine oder Custom Actions und exportiert als .docx oder in die Zwischenablage.

### Offline-Diktat (Warteschlange)

1. Der Arzt nimmt das Diktat ohne Netzverbindung auf (PWA) und erfasst Metadaten (Auftragsnummer, Patient, Priorität).
2. Das Diktat wird in der lokalen Warteschlange gespeichert.
3. Sobald wieder eine Verbindung besteht, verarbeitet ein Worker das Diktat (Transkription durch den lokalen Transkriptions-Service).
4. Das Sekretariat öffnet das transkribierte Diktat, korrigiert und gibt es frei.
5. Das Diktat wird abgeschlossen und archiviert.

### Direkt-Diktat (Schreibdienst-Injektor)

1. Der **Schreibdienst-Injektor** ist installiert und läuft unsichtbar im Hintergrund (Windows, optional mit Autostart).
2. Der Arzt startet das Direkt-Diktat in der Schreibdienst-Oberfläche (Live-Übertragung).
3. Der transkribierte Text wird **direkt in die aktuell geöffnete Ziel-Anwendung** (z. B. das Kliniksystem) eingefügt – ohne manuelles Kopieren & Einfügen.
4. Während der Aufnahme zeigt der Injector eine sichtbare „REC – AUFNAHME AKTIV“-Anzeige, sobald die Schreibdienst-Oberfläche nicht im Vordergrund ist.
5. Die Korrektur & Formatierung erfolgt wie gewohnt in Schreibdienst.

Details zur Installation: [Deployment: Injector Kunde](docs/DEPLOY_INJECTOR_KUNDE.md) und [Deployment: Injector Admin](docs/DEPLOY_INJECTOR_ADMIN.md).

### Sprachsteuerung (Beispiele)

| Sprachbefehl | Ergebnis |
|--------------|----------|
| „Methodik Doppelpunkt“ | Wechsel in das Feld „Methodik“ |
| „Neuer Absatz“ | Leerzeile einfügen |
| „Punkt“ / „Komma“ | Satzzeichen setzen |

## Weitere Dokumentation

- [Architektur & Funktionalitäten](ARCHITECTURE.md)
- [Entwicklerdokumentation](docs/ENTWICKLERDOKU.md)
- [API-Referenz](docs/API_REFERENZ.md)
- [Deployment: Injector Admin](docs/DEPLOY_INJECTOR_ADMIN.md)
- [Deployment: Injector Kunde](docs/DEPLOY_INJECTOR_KUNDE.md)
- [Postman-Collection](docs/Schreibdienst.postman_collection.json)
- [Insomnia-Collection](docs/Schreibdienst.insomnia.json)

## Kontakt

**Klinikum Südstadt Rostock**
- Südring 81, 18059 Rostock
- Tel.: +49 (0)381 4401 -0

**Ansprechpartner Technik**
- Christian Knopke, christian.knopke@opnwork.de
- OWC Open Work Consulting GmbH, Göthestraße 28, 18209 Bad Doberan

Für Fragen zur Implementierung, Anpassung oder Integration kann der Entwickler kontaktiert werden.

Repository: https://github.com/andreasknopke/CuraFlow
