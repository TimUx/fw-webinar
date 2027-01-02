# FW-Webinar

Selbst gehostete Plattform für Webinare und Unterweisungen: PowerPoint hochladen, Folien werden vorgelesen, am Ende steht eine Lernkontrolle mit Bescheinigung.

## Was die Plattform kann

- **Präsentation hineinziehen:** PPTX oder PDF. Jede Folie erscheint genau wie im Original, aus den Notizen wird der Sprechtext.
- **Neue Fassung einspielen:** Bearbeitete Texte, Aufnahmen, Fragen und eigene Folien bleiben erhalten.
- **Vorlesen lassen:** deutsche Stimme auf dem eigenen Server, mit Untertiteln und eigenem Aussprache-Wörterbuch. Eigene Aufnahmen sind auch möglich.
- **Für Teilnehmer einfach:** Direktlink, Pause, Geschwindigkeit, Fortsetzen, Tastatur und Wischen, auch am Handy und im dunklen Modus.
- **Lernkontrolle:** Bestehensgrenze je Webinar, Bescheinigung als PDF, Versand per E-Mail.
- **Persönliche Einladungen:** Übersicht, wer schon bestanden hat.
- **Entwurf und Veröffentlichung:** Änderungen werden automatisch gespeichert und erst nach „Veröffentlichen“ sichtbar.
- **Datenschutz:** keine externen Dienste, keine Schriften oder Skripte von fremden Servern, einstellbare Löschfrist.

## Schnellstart

Nötig sind Docker mit Docker Compose und etwa 2 GB RAM.

```bash
git clone https://github.com/TimUx/fw-webinar.git
cd fw-webinar
cp .env.example .env
# In .env einen eigenen Wert für JWT_SECRET setzen, z. B. aus: openssl rand -hex 32
docker compose up -d --build
```

- Teilnehmer: http://localhost:3000
- Verwaltung: http://localhost:3000/admin – beim ersten Aufruf wird das Passwort festgelegt

**Umstieg von 1.x:** siehe [Administrator-Handbuch](ADMINISTRATOR_GUIDE.md#umstieg-von-1x-auf-20).

## Dokumentation

- [ADMINISTRATOR_GUIDE.md](ADMINISTRATOR_GUIDE.md): Installation, Umstieg, Sicherung, Fehlerbehebung
- [USER_GUIDE.md](USER_GUIDE.md): Webinare erstellen und ansehen
- [tts-service/README.md](tts-service/README.md): Sprachdienst

## Aufbau

| Teil | Technik |
| --- | --- |
| `backend/` | Node.js mit Express und TypeScript, ohne Build direkt ausgeführt |
| `frontend/` | React mit Vite, Seiten für Teilnehmer (`index.html`) und Verwaltung (`admin.html`) |
| `shared/` | Typen und Editor-Bausteine, die beide Seiten nutzen |
| `tts-service/` | Python-Dienst mit Piper TTS (Stimme „Thorsten“) |
| `data/` | SQLite-Datenbank `webinar.db` und `audit.log` |
| `uploads/`, `assets/` | Folienbilder und Aufnahmen, Logos |

PowerPoint-Dateien wandelt LibreOffice in PDF um, `pdftoppm` macht daraus die Folienbilder.

## Entwicklung

Nötig sind Node.js ab Version 24 und für den Import LibreOffice und poppler-utils.

```bash
npm install
cp .env.example .env       # DATA_DIR, UPLOADS_DIR und ASSETS_DIR darin löschen
npm run dev                # Backend auf Port 3000
npm run dev:frontend       # Oberfläche auf Port 5173 (Verwaltung: /admin.html)
```

```bash
npm run typecheck
npm test
npm run build
```

## Lizenz

MIT

## Changelog

### Version 2.0.1 (2027)
- TTS-Service läuft auf Python 3.14 statt 3.10

### Version 2.0.0 (2027)
- Neue Teilnehmeransicht mit Direktlinks, Pause, Untertiteln, Geschwindigkeit und Fortsetzen
- Neue Verwaltung: Hineinziehen, automatisches Speichern, Entwurf und Veröffentlichung, echte Vorschau
- Import in einem Schritt, neue Fassungen behalten eigene Texte
- Eigene Aufnahmen und Aussprache-Wörterbuch in der Oberfläche
- Persönliche Einladungen, PDF-Bescheinigung, Bestehensgrenze je Webinar, Löschfrist
- TypeScript, React und SQLite, Daten aus 1.x werden automatisch übernommen
- Gleichzeitige Quiz-Einsendungen gehen nicht mehr verloren
- **Sicherheit:** Einrichtung und Anmeldung im Admin-Bereich abgesichert. Öffentlich abrufbar ist nur noch, was Teilnehmer brauchen. Das Backend startet nicht ohne eigenes `JWT_SECRET`.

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
