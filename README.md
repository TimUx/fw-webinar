# Webinar Platform - Self-Hosted E-Learning System

Eine vollständig selbst gehostete, automatisierte Webinar- und E-Learning-Plattform mit Präsentationen, automatischer Sprachausgabe und Quiz-System.

## Features

✨ **Vollständig selbst gehostet** - Keine externen Abhängigkeiten  
🐳 **Docker-basiert** - Einfache Bereitstellung mit Docker Compose  
🔒 **Sicher** - JWT-Authentifizierung, bcrypt-Passwort-Hashing, Rate Limiting  
📊 **Admin-Panel** - Vollständige Verwaltung von Webinaren, PPTX/PDF, Quiz und Ergebnissen  
🎯 **Quiz-System** - Multiple-Choice-Tests mit automatischer Bewertung  
📧 **E-Mail-Benachrichtigungen** - Automatischer Versand von Ergebnissen  
🗣️ **Sprachausgabe** - Hochwertige Text-to-Speech mit Piper TTS (Deutsche Thorsten Stimme)  
🎨 **Modernes Design** - Basierend auf fw-fragenkatalog Design  
📱 **Responsive** - Funktioniert auf Desktop, Tablet und Mobile  
🌐 **Deutsch** - Vollständig auf Deutsch lokalisiert  
📄 **PDF & PPTX Support** - Import von PDF- und PowerPoint-Präsentationen mit zwei Modi:
  - Inhalts-Modus: Text und Bilder getrennt extrahieren
  - Screenshot-Modus: Folien als Ganzes als Bild darstellen

## Dokumentation

- **[README.md](README.md)** - Diese Datei: Übersicht, Architektur und Quickstart
- **[ADMINISTRATOR_GUIDE.md](ADMINISTRATOR_GUIDE.md)** - Installation, Konfiguration, Fehlerbehebung und Admin-Panel-Bedienung
- **[USER_GUIDE.md](USER_GUIDE.md)** - Verwendung im Frontend und TipTap-Editor  

## Architektur

### Tech Stack

- **Backend**: Node.js mit Express
- **Frontend**: HTML, CSS, JavaScript (Vanilla)
- **Präsentation**: Reveal.js
- **WYSIWYG Editor**: TipTap (ProseMirror-based)
- **Text-to-Speech**: Piper TTS (Python Flask Service mit deutscher Thorsten Stimme)
- **Authentifizierung**: JWT + bcrypt
- **E-Mail**: Nodemailer (SMTP)
- **PPTX/PDF-Konvertierung**: LibreOffice + poppler-utils (für Screenshot-Modus)
- **Speicher**: Dateibasiert (JSON)
- **Container**: Docker & Docker Compose

### Container-Architektur

Die Plattform besteht aus zwei Hauptcontainern:

1. **backend**: Node.js-Anwendung (Express)
   - Haupt-Webserver
   - API-Endpunkte
   - Authentifizierung
   - Datei-Verwaltung
   - PPTX/PDF-Konvertierung mit LibreOffice

2. **tts**: Python-basierter Piper TTS Service
   - Sprachsynthese
   - Audio-Caching
   - REST-API

Der TTS-Service läuft unabhängig und wird vom Backend über interne REST-APIs angesprochen.

### Sprachausgabe mit Piper TTS

Die Webinar-Plattform verwendet **Piper TTS** für hochwertige, natürlich klingende deutsche Sprachausgabe.

**Funktionen:**
- Hochwertige deutsche Stimme (Thorsten-Modell)
- Konsistente Qualität in allen Browsern
- Audio-Caching für optimale Performance
- Ton wird beim Speichern vorab in hoher Qualität erzeugt
- Selbst gehostet und datenschutzfreundlich

**Technische Details:**
- TTS-Engine: Piper TTS mit Thorsten-Modell
- Service: Python Flask-Anwendung in separatem Container
- Caching: MD5-basiertes Caching
- API: REST-API für einfache Integration

### Dokumentenkonvertierung mit LibreOffice

Die Plattform verwendet **LibreOffice** für PPTX-Konvertierung im Screenshot-Modus.

**Funktionen:**
- Zuverlässiges PPTX-Rendering mit LibreOffice Impress
- Konvertierung über PDF als Zwischenformat
- Hochqualitative Bildausgabe (200 DPI, FullHD-optimiert)
- Präzise Layout-Beibehaltung
- Selbst gehostet und datenschutzfreundlich

**Technische Details:**
- Engine: LibreOffice Impress (headless)
- Workflow: PPTX → PDF (LibreOffice) → PNG (pdftoppm)
- Tools: soffice + pdftoppm (poppler-utils)

## Schnellstart

### Voraussetzungen

- Docker & Docker Compose installiert
- Mindestens 1.5GB RAM (1GB für Backend/LibreOffice/TTS, 512MB für System)
- Port 3000 verfügbar (oder anderer Port nach Wahl)

### Installation

1. **Repository klonen**
```bash
git clone https://github.com/TimUx/fw-webminar.git
cd fw-webminar
```

2. **Umgebungsvariablen konfigurieren**
```bash
cp .env.example .env
# .env bearbeiten und JWT_SECRET ändern (ohne eigenen Wert startet das Backend nicht)
```

3. **Starten**
```bash
docker-compose up -d
```

4. **Zugriff**
- Webinar-Frontend: http://localhost:3000
- Admin-Panel: http://localhost:3000/admin/

**Erstes Login:**
- Benutzername: `admin`
- Passwort: Beliebiges Passwort (wird beim ersten Login gesetzt)

**Hinweis**: Für Produktionsumgebungen siehe [ADMINISTRATOR_GUIDE.md](ADMINISTRATOR_GUIDE.md) für Reverse Proxy Konfiguration und erweiterte Einstellungen.

### Häufige Probleme

**PPTX-Import funktioniert nicht:**

Wenn Sie beim Import von PPTX-Dateien im Screenshot-Modus Fehler erhalten:

1. **Verwenden Sie den Screenshot-Modus**: Beim Hochladen einer PPTX-Datei wählen Sie "Screenshot-Modus" für die beste Darstellung.

2. **LibreOffice Fehler**: Falls LibreOffice nicht verfügbar ist, stellen Sie sicher, dass der Container korrekt gebaut wurde:
   ```bash
   docker-compose down
   docker-compose build --no-cache backend
   docker-compose up -d
   ```

3. **Konvertierungs-Timeout**: Bei sehr großen PPTX-Dateien kann die Konvertierung länger dauern. Das System wartet bis zu 120 Sekunden.

4. **Weitere Details**: Siehe [ADMINISTRATOR_GUIDE.md - Fehlerbehebung](ADMINISTRATOR_GUIDE.md#fehlerbehebung)



## Dateistruktur

```
fw-webminar/
├── backend/              # Node.js Backend
│   ├── routes/          # API-Routen
│   ├── services/        # Business-Logik
│   ├── middleware/      # Express-Middleware
│   ├── utils/           # Hilfsfunktionen
│   └── server.js        # Haupt-Server
├── public/              # Frontend
│   ├── admin/           # Admin-Panel
│   ├── webinar/         # Öffentliche Webinar-Seite
│   └── assets/          # CSS, JS, Bilder
├── tts-service/         # Piper TTS Service (Python)
├── data/                # JSON-Dateispeicher
├── uploads/             # Hochgeladene PPTX/PDF und Bilder
├── slides/              # Generierte Präsentationen (HTML)
├── assets/              # Logos, Theme-Bilder
├── docker-compose.yml   # Docker-Konfiguration
└── README.md
```

## Entwicklung

### Lokale Entwicklung ohne Docker

1. Dependencies installieren:
```bash
npm install
```

2. Umgebungsvariablen setzen:
```bash
cp .env.example .env
```

3. Development-Server starten:
```bash
npm run dev
```

4. Zugriff auf http://localhost:3000

### Tests und TipTap-Build

```bash
npm test
npm run build:tiptap
```

### Logs anzeigen
```bash
docker-compose logs -f backend
docker-compose logs -f tts
```

## Lizenz

MIT License

## Support

Bei Fragen oder Problemen:
- GitHub Issues: https://github.com/TimUx/fw-webminar/issues
- [ADMINISTRATOR_GUIDE.md](ADMINISTRATOR_GUIDE.md) - Detaillierte Installations- und Konfigurationsanleitung
- [USER_GUIDE.md](USER_GUIDE.md) - Benutzerhandbuch

## Mitwirken

Pull Requests sind willkommen!

## Credits

Design basiert auf: https://github.com/TimUx/fw-fragenkatalog

## Changelog

### Unveröffentlicht
- **Sicherheit:** Einrichtung und Anmeldung im Admin-Bereich abgesichert. Öffentlich abrufbar ist nur noch, was Teilnehmer brauchen. Das Backend startet nicht ohne eigenes `JWT_SECRET`.
- Gleichzeitige Quiz-Einsendungen gehen nicht mehr verloren
- Eigene Anfragelimits für Anmeldung, Sprachausgabe und übrige API
- PPTX-Import übernimmt Reihenfolge, Titel und Notizen und lässt ausgeblendete Folien aus, PDF-Text wird seitenweise zugeordnet
- Sprachausgabe in hoher Qualität vorab erzeugt, mit Abkürzungen und Aussprache-Wörterbuch, Stimmen im Image enthalten

### Version 1.7.4 (2026)
- TipTap-Pakete auf 3.35.2 aktualisiert, Browser-Bundle neu gebaut
- axios 1.22.0, piper-tts 1.9.1 im TTS-Service

### Version 1.7.3 (2026)
- express 5.3.0, express-rate-limit 8.7.4, dotenv 18.0.10 (Major-Update), jszip 3.10.2
- piper-tts 1.9.0 im TTS-Service

### Version 1.7.2 (2026)
- Sicherheitslücken in Abhängigkeiten behoben (u. a. proxy-addr, body-parser, follow-redirects, multer), nodemailer 10.5.0
- TipTap-Pakete auf 3.34.0 und esbuild auf 0.28.2 aktualisiert, Browser-Bundle neu gebaut
- axios 1.21.0

### Version 1.7.1 (2026)
- Aktualisierte Sicherheits- und Rate-Limit-Abhängigkeiten
- TipTap-Pakete auf eine kompatible Version ausgerichtet
- Automatisierte Backend-Smoke- und TipTap-Build-Prüfungen

### Version 1.7.0 (2026)
- Migration von Playwright zurück zu LibreOffice
- Zuverlässigere PPTX-Konvertierung mit LibreOffice Impress
- FullHD-optimierte Screenshot-Auflösung (ca. 1920px Breite)
- Kleinerer Container (keine Chromium-Browser-Abhängigkeiten)
- Verbesserte Formatierungstreue bei PPTX-Konvertierung

### Version 1.6.1 (2026)
- Migration von LibreOffice zu Playwright + JSZip
- Browser-basiertes PPTX-Rendering (keine externe Software)
- Vereinfachte Abhängigkeiten
- Schnellere Container-Builds ohne LibreOffice

### Version 1.6.0 (2026)
- Entfernung von OnlyOffice DocumentServer
- Migration zu LibreOffice für Screenshot-Rendering
- Vereinfachte Architektur mit nur 2 Containern
- Reduzierte RAM-Anforderungen (von 3GB auf 1.5GB)
- LibreOffice direkt im Backend-Container integriert

### Version 1.5.0 (2026)
- Migration von LibreOffice zu OnlyOffice DocumentServer
- Verbesserte Darstellung von PPTX-Folien
- OnlyOffice läuft als separater Container-Service
- Bessere Handhabung von komplexen Folien-Layouts

### Version 1.4.1 (2026)
- LibreOffice direkt im Backend-Container integriert
- Screenshot-Modus funktioniert out-of-the-box ohne separate Container
- Vereinfachte Architektur und Deployment

### Version 1.4.0 (2026)
- Neuer Screenshot-Import-Modus für Präsentationen
- Wählbarer Import-Modus: Inhalts-Modus (Standard) oder Screenshot-Modus
- Screenshot-Modus: Folien werden als Ganzes als Bild dargestellt
- Extrahierter Text nur für TTS, behält exaktes Layout bei

### Version 1.3.0 (2026)
- Migration zu TipTap WYSIWYG Editor
- Moderner, erweiterbarer Editor basierend auf ProseMirror
- 85% Reduzierung der Code-Komplexität
- JSON-basierte Speicherstruktur

### Version 1.2.0 (2026)
- Intelligente Filterung von wiederkehrenden Inhalten in PPTX/PDF
- Automatische Erkennung von Kopf-/Fußzeilen, Logos, Seitenzahlen

### Version 1.1.0 (2026)
- Verbesserte Sprachausgabe mit Piper TTS
- Geschwindigkeitsregelung und natürlichere Sprachausgabe

### Version 1.0.0 (2024)
- Initiales Release
