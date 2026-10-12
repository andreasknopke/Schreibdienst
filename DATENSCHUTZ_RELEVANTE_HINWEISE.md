# Datenschutz-relevante Hinweise

> **Zweck:** Diese Liste bündelt alle Passagen zum Thema Datenschutz, DSGVO, Compliance, Sicherheit und rechtliche Hinweise, die aus der öffentlichen README entfernt wurden. Sie dient als Vorlage für die Übernahme in die Datei `checkliste_ist_dokumentation`. Die Passagen sind **vollständig und unverändert** übernommen (Stand: August 2026).

---

## 1. Abschnitt „Datenschutz“ (entfernt aus README.md)

## Datenschutz

⚠️ **Wichtig**: Bei lokaler Konfiguration (WhisperX oder Voxtral Lokal) erfolgt die Audio-Verarbeitung **vollständig lokal** auf deinem Server. Es werden keine Daten an Drittanbieter gesendet. Nur mit der optionalen Mistral Cloud (TRANSCRIPTION_PROVIDER=mistral) werden Audiodaten an einen Drittanbieter übertragen.

- WhisperX läuft komplett lokal
- Transkriptionen verlassen nicht deinen Server
- Benutzerdaten und Wörterbücher werden lokal gespeichert

---

## 2. Abschnitt „Sicherheit“ (entfernt aus README.md, Abschnitt Produktions-Deployment)

### Sicherheit

1. **HTTPS verwenden**: Reverse Proxy mit nginx/Caddy
2. **Authentifizierung**: Basic Auth oder OAuth vor den Services
3. **Firewall**: Nur Port 443 nach außen öffnen
4. **Updates**: Regelmäßig Docker Images aktualisieren

---

## 3. Rechtlicher Hinweis zu optionalen Abhängigkeiten (entfernt aus README.md, Abschnitt Lizenz)

Hinweis zu optionalen Abhängigkeiten/Integrationen: Dieses Repository kann mit externen (lokalen oder Cloud-)Services wie WhisperX, vLLM (Voxtral Lokal) oder der Mistral Cloud zusammenarbeiten. Diese Komponenten sind **optional** und werden getrennt installiert/betrieben; ihre jeweiligen Lizenzen gelten unabhängig von der MIT-Lizenz dieses Projekts.
