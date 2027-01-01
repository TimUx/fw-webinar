# Administrator-Handbuch

Für alle, die die Plattform installieren und betreiben. Wie Webinare entstehen, steht im [Benutzerhandbuch](USER_GUIDE.md).

- [Installation](#installation)
- [Umstieg von 1.x auf 2.0](#umstieg-von-1x-auf-20)
- [Einstellungen](#einstellungen)
- [Updates](#updates)
- [Datensicherung](#datensicherung)
- [Fehlerbehebung](#fehlerbehebung)
- [Sicherheit und Datenschutz](#sicherheit-und-datenschutz)

## Installation

```bash
git clone https://github.com/TimUx/fw-webinar.git
cd fw-webinar
cp .env.example .env
mkdir -p data uploads assets
docker compose up -d --build
```

Vor dem ersten Start in `.env` eintragen:

| Variable | Bedeutung |
| --- | --- |
| `JWT_SECRET` | **Pflicht.** Eigener zufälliger Wert, z. B. aus `openssl rand -hex 32`. Ohne ihn startet das Backend nicht. |
| `PUBLIC_URL` | Öffentliche Adresse wie `https://webinar.example.org`, für Links in E-Mails. Ohne Angabe zählt die Adresse, unter der die Verwaltung geöffnet ist. |
| `PUID`, `PGID` | Benutzer und Gruppe, denen `data`, `uploads` und `assets` gehören (Standard 1000) |

Danach sofort `/admin` öffnen und das Passwort für den Benutzer `admin` festlegen. Das geht ohne Anmeldung nur ein einziges Mal.

### Reverse Proxy

Für den Betrieb im Internet gehört ein Reverse Proxy mit HTTPS davor (Caddy, Traefik, Nginx). Zu beachten:

- Die Header `X-Forwarded-For` und `X-Forwarded-Proto` müssen gesetzt sein. Die App rechnet mit genau **einem** Proxy.
- Uploads bis 200 MB erlauben, bei Nginx mit `client_max_body_size 200m`.
- Aufnahmen mit dem Mikrofon funktionieren im Browser nur über HTTPS.

## Umstieg von 1.x auf 2.0

Beim ersten Start übernimmt Version 2.0 alle Webinare, Ergebnisse, Einstellungen und das Passwort aus den JSON-Dateien in `data/`. Die Dateien werden nur gelesen und bleiben liegen.

1. **Sichern:** `data`, `uploads` und `assets` kopieren.
2. **Aktualisieren:** Backend und Sprachdienst zusammen, beide Versionen gehören zueinander.
3. **Log prüfen:** Dort steht „Daten aus Version 1.x übernommen: … Webinare, … Ergebnisse“.
4. **Passwort ändern** unter „Einstellungen“.
5. **Webinare durchsehen:** Passt ein Text nicht zur Folie, die Präsentation über „Neue Fassung“ noch einmal importieren.

Was sich ändert:

- Alte Links wie `/webinar/?id=…` führen weiter zum richtigen Webinar.
- Das Verzeichnis `slides` und die Variable `SLIDES_DIR` werden nicht mehr gebraucht.
- Zum Bestehen sind wie bisher 70 % nötig, das ist jetzt je Webinar einstellbar.
- Der Ton wird nach dem Start neu erzeugt. Der Sprachdienst ist so lange ausgelastet.

**Zurück zu 1.x:** Image `sha-e6febf7` für Backend und Sprachdienst verwenden. Es arbeitet mit den alten JSON-Dateien weiter. Was in 2.0 dazugekommen ist, fehlt dort. Startet man danach wieder 2.0, gilt der Stand der Datenbank. Soll erneut übernommen werden, vorher `data/webinar.db*` löschen.

## Einstellungen

Alles Folgende steht in der Verwaltung unter „Einstellungen“:

- **Erscheinungsbild:** Name und Logo. Auf der Bescheinigung erscheinen nur PNG und JPG.
- **Aussprache:** Wörter, die die Stimme falsch liest. „Anhören“ zeigt sofort das Ergebnis.
- **E-Mail-Versand:** SMTP-Server. Port 587 nutzt STARTTLS, Port 465 TLS von Anfang an. Gmail braucht ein App-Passwort. Fehlgeschlagene E-Mails werden bis zu viermal versucht.
- **Löschfrist:** Löscht alte Ergebnisse täglich und endgültig. Standardmäßig ausgeschaltet.
- **Passwort:** Eine Änderung beendet alle anderen Anmeldungen.

### Sprachdienst

`TTS_QUALITY` in der `docker-compose.yml` legt die Qualität fest: `high` (Standard) oder `medium`. Der Ton entsteht beim Speichern im Hintergrund. Ist er beim Abspielen noch nicht fertig, kommt zuerst die schnellere mittlere Qualität. Die Stimmen sind im Image enthalten, der Dienst braucht kein Internet.

## Updates

```bash
git pull
docker compose up -d --build
```

Fertige Images liegen unter `ghcr.io/timux/fw-webinar-backend` und `ghcr.io/timux/fw-webinar-tts`, jeweils mit den Tags `latest` und der Versionsnummer.

## Datensicherung

Zu sichern sind `data`, `uploads` und `assets`. Die Datenbank darf während der Kopie nicht beschrieben werden, deshalb das Backend kurz anhalten:

```bash
docker compose stop backend
tar -czf backup-$(date +%Y%m%d).tar.gz data uploads assets
docker compose start backend
```

Wiederherstellen: Backend anhalten, `data`, `uploads` und `assets` durch den Inhalt der Sicherung ersetzen, Backend starten. Die Dateien `webinar.db-wal` und `webinar.db-shm` gehören zur Datenbank und dürfen nicht von einem anderen Stand übrig bleiben.

## Fehlerbehebung

Die Ursache steht fast immer im Log:

```bash
docker compose logs --tail 50 backend tts
```

| Problem | Lösung |
| --- | --- |
| Backend startet nicht, Meldung zu `JWT_SECRET` | Eigenen Wert in `.env` setzen |
| Backend startet nicht, Meldung zu Dateirechten | `sudo chown -R 1000:1000 data uploads assets` (Werte von `PUID` und `PGID`) |
| Passwort vergessen | `docker compose exec backend node backend/reset-password.ts` |
| Import schlägt fehl | Die Meldung im Editor lesen. Datei in PowerPoint öffnen und neu als .pptx speichern oder als PDF exportieren. |
| Schrift sieht anders aus als in PowerPoint | Die Schrift fehlt auf dem Server. Präsentation als PDF exportieren und dieses importieren, Notizen gehen dabei verloren. |
| Kein Ton | Zustand des Dienstes im Log von `tts` prüfen. Untertitel und Text funktionieren auch ohne Ton. |
| Keine E-Mails | „Test-E-Mail“ in den Einstellungen zeigt die Meldung des Mailservers |
| „Zu viele Anfragen“ | 15 Minuten warten. Sperrt es alle gleichzeitig aus, leitet der Proxy die Adressen der Besucher nicht weiter. |

## Sicherheit und Datenschutz

- Passwörter werden mit bcrypt gespeichert. Nach 10 Fehlversuchen ist 15 Minuten Pause.
- Quizlösungen, hochgeladene Präsentationen, Aufnahmen und Entwürfe sind nicht öffentlich. Folienbilder sind für alle abrufbar, die ihre zufällige Adresse kennen.
- „Nur mit persönlicher Einladung“ beschränkt den Zugang. Ohne diese Option kann jeder mit dem Link teilnehmen und beliebige Namen eintragen.
- Gespeichert werden Name, E-Mail-Adresse, Antworten und Zeitpunkt. Eine Löschfrist ist einstellbar.
- Anmeldungen und Änderungen stehen in `data/audit.log`, dort auch E-Mail-Adressen von Teilnehmern.
- Der Sprachdienst hat keine Anmeldung und darf nicht aus dem Internet erreichbar sein.
