# Piper TTS Service

Erzeugt die deutsche Sprachausgabe (Stimme "Thorsten") für die Webinar-Plattform. Der Dienst ist nur intern für das Backend gedacht und hat keine eigene Anmeldung.

## API

| Endpunkt | Zweck |
| --- | --- |
| `POST /synthesize` | `{"text": "...", "quality": "high", "live": true}` liefert MP3. Mit `live` kommt sofort die mittlere Qualität, falls die gewünschte noch nicht vorbereitet ist. |
| `POST /pregenerate` | `{"texts": ["...", "..."]}` erzeugt Ton im Hintergrund |
| `POST /cues` | `{"text": "...", "audioId": "..."}` liefert die Untertitel zu einer Datei. `audioId` steht im Header `X-Audio-Id` von `/synthesize`. |
| `POST /status` | `{"texts": ["..."]}` liefert, wie viele Texte vorbereitet sind |
| `GET /dictionary` | Eingebautes Aussprache-Wörterbuch |
| `GET /health` | Zustand des Dienstes |
| `GET /cache/stats` | Anzahl und Größe der gespeicherten Dateien |
| `POST /cache/clear` | Gespeicherte Dateien löschen |

Alle `POST`-Anfragen mit Text nehmen zusätzlich `"dictionary": {"GW-L": "Gerätewagen Logistik"}` an. Das ergänzt das eingebaute Wörterbuch.

## Umgebungsvariablen

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `TTS_QUALITY` | `high` | Qualität der vorbereiteten Dateien: `high` oder `medium` |
| `TTS_CACHE_DIR` | `/app/cache` | Gespeicherte Audiodateien |
| `MODELS_DIR` | `/app/models` | Eigene Stimmmodelle, haben Vorrang vor den mitgelieferten |
| `PRONUNCIATION_FILE` | `aussprache.json` | Aussprache-Wörterbuch |
| `PORT` | `5000` | Port |

## Text und Aussprache

`speech_text.py` schreibt Abkürzungen aus, wendet `aussprache.json` an und teilt den Text in Sätze. Neue Begriffe einfach in `aussprache.json` ergänzen.

## Tests

```bash
pip install -r tts-service/requirements.txt
python -m unittest discover -s tts-service
```
