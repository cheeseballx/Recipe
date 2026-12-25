# Recipe – Rezepte-API

REST-API für Rezepte mit Texten und Bildern.
**Node.js + Express + SQLite** – keine externe Datenbank nötig, die Daten liegen in einer Datei.

## Starten

Voraussetzung: Node.js ≥ 22.13 (nutzt das eingebaute `node:sqlite`).

```bash
cd server
npm install
npm start        # oder: npm run dev (Neustart bei Codeänderungen)
npm test         # API-Tests
```

Die API läuft dann auf `http://localhost:3002/api`.
Datenbank und Bilder landen in `server/data/` (`recipes.db`, `uploads/`).

| Umgebungsvariable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `3002` | Port |
| `DB_FILE` | `server/data/recipes.db` | SQLite-Datei |
| `UPLOAD_DIR` | `server/data/uploads` | Ordner für Bilder |
| `MAX_IMAGE_MB` | `10` | Max. Größe pro Bild |
| `CORS_ORIGINS` | `http://localhost:3000,http://localhost:5173` | Erlaubte Frontend-Origins (`*` = alle) |

## Mit Docker starten (Server)

Voraussetzung: Docker mit Compose-Plugin (`docker compose version`).

```bash
git clone -b node-express-api https://github.com/cheeseballx/Recipe.git
cd Recipe
docker compose up -d --build
```

Die API läuft dann auf Port `3002`: `http://<server>:3002/api/health`.
Datenbank und Bilder liegen im Docker-Volume `recipe_recipe-data` und bleiben bei Neustarts und Updates erhalten.

| Aufgabe | Befehl |
|---|---|
| Status / Healthcheck | `docker compose ps` |
| Logs ansehen | `docker compose logs -f` |
| Stoppen | `docker compose down` |
| Update einspielen | `git pull && docker compose up -d --build` (vorher Backup, siehe unten) |
| Backup nach `./backup/` | `docker compose cp recipe-api:/app/data ./backup` |
| Alles inkl. Daten löschen | `docker compose down -v` ⚠️ |

Einstellungen über eine `.env`-Datei neben `docker-compose.yml` (oder Umgebungsvariablen):

```env
PORT=8080
CORS_ORIGINS=https://rezepte.example.org
MAX_IMAGE_MB=20
```

## API-Beschreibung (OpenAPI 3.1)

Die vollständige Beschreibung aller Endpunkte, Felder und Fehler steht in
[`server/openapi.yaml`](server/openapi.yaml). Der laufende Server liefert sie aus unter:

- `http://localhost:3002/api/openapi.yaml`
- `http://localhost:3002/api/openapi.json`

Die Datei lässt sich z. B. in Postman, Insomnia oder https://editor.swagger.io importieren
oder zum Generieren eines Clients verwenden. Die Tests (`test/openapi.test.js`) prüfen jede
Antwort der API gegen die Schemas in der YAML. Wenn sich die API ändert, muss die YAML
mitgeändert werden, sonst schlagen die Tests fehl.

## Endpunkte

| Methode | Pfad | Beschreibung |
|---|---|---|
| `GET` | `/api/recipes` | Liste. Query: `q` (Suche), `tag`, `sort` (`newest`, `oldest`, `updated`, `title`), `limit`, `offset` |
| `POST` | `/api/recipes` | Rezept anlegen |
| `GET` | `/api/recipes/:id` | Rezept mit Zutaten, Schritten, Bildern |
| `PUT` | `/api/recipes/:id` | Komplett ersetzen (fehlende Felder werden geleert) |
| `PATCH` | `/api/recipes/:id` | Nur übergebene Felder ändern |
| `DELETE` | `/api/recipes/:id` | Rezept löschen – nur wenn nichts mehr daran hängt (sonst `409`) |
| `GET` | `/api/recipes/:id/images` | Bilder eines Rezepts |
| `POST` | `/api/recipes/:id/images` | Bild(er) hochladen (multipart, Feld `image`, optional `caption`) |
| `GET` | `/api/recipes/:id/images/:imageId` | Bild-Metadaten |
| `PATCH` | `/api/recipes/:id/images/:imageId` | `caption` / `position` (Reihenfolge) ändern |
| `DELETE` | `/api/recipes/:id/images/:imageId` | Bild löschen – nicht, solange es Titelbild ist (sonst `409`) |
| `GET` | `/uploads/:datei` | Die eigentliche Bilddatei (= `url` eines Bildes) |
| `GET` | `/api/tags` | Alle Tags mit Anzahl |
| `GET` | `/api/openapi.yaml` | OpenAPI-3.1-Beschreibung als YAML |
| `GET` | `/api/openapi.json` | Dieselbe Beschreibung als JSON |

### Rezept-Objekt

```json
{
  "title": "Pfannkuchen",
  "subtitle": "Wie bei Oma",
  "description": "Dünn und goldbraun.",
  "servings": 2,
  "prepMinutes": 5,
  "workingMinutes": 15,
  "waitMinutes": 10,
  "tags": ["Frühstück", "Süß"],
  "ingredients": [
    { "name": "Mehl", "amount": 200, "unit": "g" },
    { "name": "Milch", "amount": 300, "unit": "ml", "note": "zimmerwarm" },
    "Prise Salz"
  ],
  "steps": [
    { "title": "Teig", "text": "Alles glatt verrühren und 10 Minuten quellen lassen." },
    "In der Pfanne von beiden Seiten ausbacken."
  ],
  "coverImageId": null
}
```

- Nur `title` ist Pflicht. Zutaten und Schritte dürfen als einfacher Text angegeben werden.
- `tags`, `ingredients` und `steps` werden bei `PUT`/`PATCH` immer als ganze Liste ersetzt.
- Antworten enthalten zusätzlich `id`, `totalMinutes`, `images`, `coverImage`, `createdAt`, `updatedAt`.
- `coverImage` ist das Bild aus `coverImageId` oder sonst das erste Bild.
- Zeiten in Minuten: `prepMinutes` = Vorbereitung, `workingMinutes` = eigentliche Arbeitszeit,
  `waitMinutes` = Warte-, Ruhe- oder Backzeit. `totalMinutes` ist die Summe.

### Löschen

Es wird **nichts automatisch mitgelöscht**. Ein Rezept lässt sich erst löschen, wenn keine
Zutaten, Schritte, Tags und Bilder mehr daran hängen. Sonst antwortet die API mit `409` und
nennt in `details`, was noch da ist:

```bash
curl -X PATCH localhost:3002/api/recipes/1 -H 'content-type: application/json' \
  -d '{"ingredients":[],"steps":[],"tags":[],"coverImageId":null}'
curl -X DELETE localhost:3002/api/recipes/1/images/2     # jedes Bild einzeln
curl -X DELETE localhost:3002/api/recipes/1              # jetzt 204
```

Ein Bild, das als Titelbild gesetzt ist, lässt sich ebenfalls erst löschen, wenn `coverImageId`
geändert oder auf `null` gesetzt wurde. Die Datenbank erzwingt diese Regeln selbst
(Fremdschlüssel mit `ON DELETE RESTRICT`), nicht nur die API.

### Datenbank-Updates

Das Schema hat eine Versionsnummer (`PRAGMA user_version`, aktuell 2). Beim Start bringt die API
eine ältere Datenbank automatisch auf den neuen Stand. Von Version 1 auf 2 wandert dabei das alte
`prepMinutes` (war als Arbeitszeit gedacht) nach `workingMinutes`. Vor einem Update ein Backup
machen: `docker compose cp recipe-api:/app/data ./backup`.

### Beispiele

```bash
# Anlegen
curl -X POST localhost:3002/api/recipes -H 'content-type: application/json' \
  -d '{"title":"Pfannkuchen","ingredients":["200 g Mehl"],"steps":["Verrühren","Ausbacken"]}'

# Bilder hochladen (auch mehrere auf einmal)
curl -F image=@foto1.jpg -F image=@foto2.jpg -F caption="Fertig" localhost:3002/api/recipes/1/images

# Titelbild setzen
curl -X PATCH localhost:3002/api/recipes/1 -H 'content-type: application/json' -d '{"coverImageId":2}'

# Bild an erste Stelle schieben
curl -X PATCH localhost:3002/api/recipes/1/images/2 -H 'content-type: application/json' -d '{"position":1}'

# Suchen
curl 'localhost:3002/api/recipes?q=mehl&tag=frühstück'
```

### Fehler

Alle Fehler haben dieselbe Form und passende Statuscodes (400, 404, 409, 413, 415, 500):

```json
{ "error": { "code": "validation_error", "message": "Ungültige Eingabe",
             "details": [{ "field": "title", "message": "ist ein Pflichtfeld" }] } }
```

Bilder werden anhand ihres Inhalts geprüft (JPEG, PNG, WebP, GIF, AVIF) – der vom Client
gesendete Dateityp wird nicht geglaubt. Dateien bekommen zufällige Namen.

## Aufbau

```
docker-compose.yml  Start mit Docker
server/
  Dockerfile
  src/
    index.js        Start (Port, DB öffnen)
    app.js          Express-App, CORS, Fehlerbehandlung
    config.js       Umgebungsvariablen
    db.js           SQLite-Schema und Migrationen
    repository.js   Datenzugriff (Rezepte, Zutaten, Schritte, Tags, Bilder)
    validation.js   Eingabeprüfung
    images.js       Speichern/Prüfen der Bilddateien
    openapi.js      Lädt openapi.yaml
    routes/         recipes.js, images.js
  test/
    api.test.js       Verhalten der API
    openapi.test.js   API-Antworten gegen openapi.yaml prüfen
    db.test.js        Regeln der Datenbank und Migration v1 → v2
  openapi.yaml      API-Beschreibung (OpenAPI 3.1)
```
