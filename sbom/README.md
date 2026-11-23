# Schreibdienst SBOM (CycloneDX)

Maschinenlesbare Software-Stückliste (Software Bill of Materials) für den
Schreibdienst. Die Dateien werden aus den Lockfiles, den Python-Requirements und
dem gebauten Laufzeit-Image erzeugt.

## Dateien

| Datei | Umfang | Komponenten |
| --- | --- | --- |
| [`schreibdienst-app.cdx.json`](./schreibdienst-app.cdx.json) | `package-lock.json` der Next.js-App (inkl. devDependencies) | 787 |
| [`schreibdienst-whisper.cdx.json`](./schreibdienst-whisper.cdx.json) | `whisper-service/requirements.txt`, transitiv aufgelöst für Python 3.10/Linux | 126 |
| [`schreibdienst-container.cdx.json`](./schreibdienst-container.cdx.json) | Laufzeit-Image aus dem Root-`Dockerfile`: 154 Alpine-Pakete, 320 npm-Pakete, 651 Datei-Einträge | 1128 |
| [`schreibdienst-platform.cdx.json`](./schreibdienst-platform.cdx.json) | Externe Plattform- und Deployment-Komponenten (manuell gepflegt) | 16 |

Die Zählung entspricht den CycloneDX-Component-Einträgen von cdxgen. Container-
Scans enthalten zusätzlich Datei- und Quellpaket-Einträge, daher ist die Zahl
höher als die Summe der installierten Pakete.

Die npm-SBOM enthält devDependencies, weil sie aus dem Lockfile aufgelöst wird.
Das Container-SBOM bildet dagegen nur das Produktionsartefakt ab (Next.js
Standalone-Ausgabe, 320 npm-Pakete).

## Drittanbieter-Software im Überblick

### App (npm, direkt)

`next`, `react`, `react-dom`, `@lexical/react`, `lexical`, `@ricky0123/vad-web`,
`mysql2`, `docx`, `mammoth`, `pdf-parse`, `jspdf`, `fast-xml-parser`, `diff`,
`num-words-de`, `clsx`.

Dev-Tooling: TypeScript, ESLint (`eslint-config-next`), Jest mit jsdom,
Tailwind CSS, PostCSS/Autoprefixer.

### WhisperX-Service (Python, direkt)

`flask`, `flask-cors`, `whisperx`, `torch`, `torchaudio`. Die transitive
Auflösung umfasst 126 Pakete, darunter die NVIDIA-CUDA-Wheels von `torch` und
`pyannote`-Pakete über `whisperx`.

Der Railway-Build (`whisper-service/Dockerfile.railway`) installiert
`torch==2.1.0+cpu`; dort sind die proprietären NVIDIA-CUDA-Wheels nicht
enthalten. Das Python-SBOM dokumentiert die GPU-Variante aus
`requirements.txt`.

### Laufzeit-Image

Alpine Linux 3.23.4, Node.js 20.20.2, npm 10.8.2 und FFmpeg 8.0.1. Alle
weiteren Alpine-Pakete sind im Container-SBOM enthalten.

### Windows-Injector

`native-host/` wird aus C++17 gebaut und linkt ausschließlich gegen
Windows-Systembibliotheken (`user32`, `ws2_32`, `shell32`). Es gibt keine
Drittanbieter-Bibliotheken im Injector.

### Training (nicht Teil der Produktion)

`training/dgx/start_training.sh` baut ein separates Trainings-Image auf Basis
von `nvcr.io/nvidia/vllm:26.03-py3` und installiert `transformers`, `torch`,
`accelerate`, `peft`, `datasets`, `tensorboard`, `soundfile`, `librosa`, `trl`
und `jiwer` ohne feste Versionen. Die Versionen entstehen erst beim Image-Build
und sind daher nicht im Produktions-SBOM enthalten.

## Abhängigkeits-Hygiene

Folgende direkte Abhängigkeiten wurden entfernt, weil sie nirgends in `app/`,
`components/`, `lib/`, `scripts/`, `worker/`, `__tests__/` oder den
Konfigurationsdateien importiert bzw. verwendet wurden:

| Paket | Grund |
| --- | --- |
| `@lexical/plain-text` | kein Import; bleibt transitiv über `@lexical/react` |
| `@lexical/rich-text` | kein Import; bleibt transitiv über `@lexical/react` |
| `@lexical/selection` | kein Import; bleibt transitiv über `@lexical/react` |
| `@lexical/utils` | kein Import; bleibt transitiv über `@lexical/react` |
| `@types/diff` | `diff@8` liefert eigene TypeScript-Typen |
| `zod` | kein Import |
| `prettier` (dev) | keine Konfiguration und kein Skript verwendet Prettier |

Die vier Lexical-Pakete sind weiterhin im Lockfile, aber nur noch als
transitive Abhängigkeiten von `@lexical/react`. Dadurch bleibt das
Versionsgleichgewicht innerhalb der Lexical-Familie erhalten.

## Lizenz-Prüfhinweise

Diese Einträge sollten bei einer Beschaffung im Krankenhausumfeld geprüft
werden:

| Komponente | Lizenz | Hinweis |
| --- | --- | --- |
| `ffmpeg` (Alpine-Paket) | GPL-2.0-or-later AND LGPL-2.1-or-later | FFmpeg wird im Laufzeit-Image mitinstalliert. Das Alpine-Paket ist ein GPL-Build; bei Weitergabe des Images entstehen GPL-Pflichten. |
| `nvidia-*-cu12` (12 Pakete) | NVIDIA Proprietary | Proprietäre CUDA-Runtime in der GPU-Variante von `torch`. Nicht im Railway-CPU-Image. |
| `certifi` | MPL-2.0 | Dateibasiertes Copyleft, transitive über Requests/aiohttp. |
| `tqdm` | MPL-2.0 AND MIT | MPL-Anteil beachten. |
| `pyannote-core`, `pyannote-database`, `pyannote-metrics`, `pyannote-pipeline` | keine Lizenzmetadaten | Lizenz manuell beim Upstream prüfen. |
| `axe-core` | MPL-2.0 | Nur devDependency über `eslint-config-next`. |
| `caniuse-lite` | CC-BY-4.0 | Attributionshinweis für die Datensammlung erforderlich. |
| `dompurify` | MPL-2.0 OR Apache-2.0 | Apache-2.0-Option wählen. |
| `jszip` | MIT OR GPL-3.0-or-later | MIT-Option wählen. |
| `busboy`, `streamsearch`, `seq-queue` | keine Lizenzmetadaten | Transitive npm-Pakete; Upstream-Lizenz prüfen. |

Zusätzlicher Hinweis: `whisperx==3.1.1` ist auf PyPI als *yanked* markiert
(„unofficial release by third party“). Vor einem Produktions-Update sollte auf
eine gepflegte WhisperX-Version gewechselt werden.

Alle übrigen npm-Pakete stehen überwiegend unter MIT, ISC, BSD oder
Apache-2.0. Die Python-Pakete verteilen sich auf MIT, Apache-2.0, BSD,
PSF-2.0 und die oben genannten Sonderfälle.

## Regenerieren

Voraussetzungen: Node.js 22+, npm 10, Docker (für das Image-SBOM), `uv`
(für die transitive Python-Auflösung) und Netzwerkzugriff auf npm/PyPI.
Generator: `@cyclonedx/cdxgen@12.9.3`, CycloneDX-Spezifikation 1.6.

```bash
npm run sbom          # App, WhisperX und Container (Plattform bleibt manuell)
npm run sbom:app      # package-lock.json
npm run sbom:whisper  # requirements.txt, transitiv aufgelöst
npm run sbom:image    # baut schreibdienst:sbom und scannt das Image
```

`sbom:app` und `sbom:whisper` arbeiten in einem temporären Verzeichnis
([`scripts/sbom-npm.sh`](../scripts/sbom-npm.sh),
[`scripts/sbom-python.sh`](../scripts/sbom-python.sh)). Dadurch taucht
beispielsweise `.next/standalone/package.json` nicht im App-SBOM auf und die
Whisper-Pakete bleiben aus dem npm-Scope heraus.

`schreibdienst-platform.cdx.json` wird manuell gepflegt, weil diese
Komponenten nicht im Repository versioniert sind (MySQL, Reverse Proxy,
Coolify, Docker, Railway, Trainings-Stack).

## Wartungshinweise

- Bei jeder Änderung von `package.json`, `package-lock.json` oder
  `whisper-service/requirements.txt` die SBOMs neu erzeugen und zusammen mit
  dem Lockfile committen.
- Das Container-SBOM dokumentiert das Root-`Dockerfile`. `Dockerfile.coolify`
  erzeugt eine äquivalente Laufzeit; bei Abweichungen separat scannen.
- Für ein Railway-Whisper-Image mit `torch==2.1.0+cpu` die Python-SBOM mit den
  Railway-Constraints neu erzeugen, damit die NVIDIA-Pakete nicht enthalten
  sind.
- Die Lizenzhinweise prüfen, wenn `ffmpeg`, `torch`, `whisperx`, `docx`,
  `jspdf` oder `eslint-config-next` aktualisiert werden.
