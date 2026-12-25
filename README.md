# Recipe – Rezepte-App

Rezepte mit Texten und Bildern: REST-API und Web-Oberfläche.

- **API:** Node.js + Express + SQLite – keine externe Datenbank nötig, die Daten liegen in einer Datei.
- **Frontend:** React ohne Build-Schritt und ohne npm-Abhängigkeiten (`frontend/`).

## ⚠️ Daten nur über die API ändern

**In der Datenbank (`recipes.db`) und im Bilder-Ordner (`uploads/`) wird nie direkt etwas
geändert** – kein `sqlite3`, kein DB-Browser, kein Skript, das selbst SQL schreibt, kein
Kopieren oder Löschen von Bilddateien von Hand. Alle Änderungen laufen über die API
(bzw. das Frontend, das die API benutzt).

Warum:

- **Änderungslog:** Die API schreibt jeden erfolgreichen ändernden Aufruf (`POST`, `PATCH`,
  `DELETE`) in die Tabelle `changes`: `id`, `time` (UTC), `apicall` (z. B. `PATCH /api/recipes/3`)
  `who` (aus dem Header `X-User`, sonst leer) und `ref_recipe` (an welchem Rezept gearbeitet
  wurde, leer z. B. bei Waren; ohne Fremdschlüssel, damit der Eintrag ein gelöschtes Rezept
  überdauert). Zeilen darin lassen sich nicht ändern oder
  löschen. Lesen: `GET /api/changes` (neueste zuerst, Filter `?who=Claude`, `?recipe=3`, `limit`, `offset`; mit aktuellem Rezept-Titel)
  oder im Frontend unter „Log“. Das Log kann nur festhalten, was über die API passiert. Eine direkte Änderung in der Datenbank fehlt im Log – die Historie
  wäre dann unvollständig und nicht mehr verlässlich.

  ```bash
  curl -X PATCH localhost:3002/api/recipes/3 -H 'content-type: application/json' \
    -H 'X-User: Andy' -d '{"status":"Oft gekocht"}'
  ```
- **Regeln:** Manche Regeln setzt nur die API durch, z. B. lückenlose Positionen, keine
  doppelten Tags, `updatedAt` und das Aufräumen von Bilddateien. Die Datenbank prüft vieles
  selbst, aber nicht alles.

Erlaubt ist nur **Lesen** (z. B. zur Fehlersuche) und das **Sichern der ganzen Datei** als
Backup. Ein Backup wird auch nur als Ganzes zurückgespielt, bei gestopptem Server.
Fehlt etwas in der API, wird die API erweitert – nicht die Datenbank von Hand angepasst.
Schema-Änderungen macht nur der Code (Migrationen in `server/src/db.js`, siehe
[Datenbank-Updates](#datenbank-updates)).

## Starten

Voraussetzung: Node.js ≥ 22.13 (nutzt das eingebaute `node:sqlite`).

```bash
cd server
npm install
npm start        # oder: npm run dev (Neustart bei Codeänderungen)
npm test         # API-Tests
```

Die App läuft dann auf `http://localhost:3002`, die API unter `http://localhost:3002/api`.
Datenbank und Bilder landen in `server/data/` (`recipes.db`, `uploads/`) – nur über die API
ändern, siehe [oben](#️-daten-nur-über-die-api-ändern).

| Umgebungsvariable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `3002` | Port |
| `DB_FILE` | `server/data/recipes.db` | SQLite-Datei |
| `UPLOAD_DIR` | `server/data/uploads` | Ordner für Bilder |
| `MAX_IMAGE_MB` | `10` | Max. Größe pro Bild |
| `CORS_ORIGINS` | `http://localhost:3000,http://localhost:5173` | Erlaubte Frontend-Origins (`*` = alle) |
| `FRONTEND_DIR` | `frontend/` | Ordner mit dem Frontend, wird unter `/` ausgeliefert |

## Frontend

Liegt in `frontend/` und wird vom Server direkt mit ausgeliefert – kein Vite, kein Bundler,
kein `npm install`. Dateien ändern, Seite neu laden, fertig.

- `index.html` lädt React und ReactDOM 18.3.1 aus `frontend/vendor/` (unveränderte UMD-Dateien,
  siehe `vendor/README.md`) und dann `js/main.js` als ES-Modul.
- Statt JSX wird `h(...)` (= `React.createElement`) verwendet, z. B. `h('p', { className: 'x' }, 'Text')`.
- Seiten über den URL-Hash: `#/` Übersicht, `#/rezept/3` ansehen, `#/rezept/3/bearbeiten`,
  `#/neu`, `#/waren`, `#/log` Änderungslog.

| Datei | Inhalt |
|---|---|
| `js/main.js` | Router und Kopfzeile |
| `js/list.js` | Übersicht mit Suche, Tag-Filter, Sortierung |
| `js/view.js` | Rezept ansehen |
| `js/edit.js` | Rezept anlegen/bearbeiten: Grunddaten, Zutaten, Schritte, Bilder, Löschen |
| `js/goods.js` | Waren-Auswahl (Suche beim Tippen, neu anlegen) und Waren-Seite |
| `js/api.js` | Aufrufe der API |
| `js/ui.js` | Kleine Helfer und Bausteine |
| `styles.css` | Aussehen (hell/dunkel, Handy) |

## Mit Docker starten (Server)

Voraussetzung: Docker mit Compose-Plugin (`docker compose version`).

```bash
git clone -b node-express-api https://github.com/cheeseballx/Recipe.git
cd Recipe
docker compose up -d --build
```

Die App läuft dann auf Port `3002`: `http://<server>:3002` (API: `http://<server>:3002/api/health`).
Datenbank und Bilder liegen im Docker-Volume `recipe_recipe-data` und bleiben bei Neustarts und Updates erhalten.
Auch hier gilt: im Volume nichts von Hand ändern, nur über die API.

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
| `PATCH` | `/api/recipes/:id` | Nur übergebene Felder ändern |
| `DELETE` | `/api/recipes/:id` | Rezept löschen – nur wenn nichts mehr daran hängt (sonst `409`) |
| `POST` | `/api/recipes/:id/ingredients` | Zutat hinzufügen (`goodId` Pflicht, optional `position`) |
| `PATCH` | `/api/recipes/:id/ingredients/:ingredientId` | Zutat ändern oder verschieben |
| `DELETE` | `/api/recipes/:id/ingredients/:ingredientId` | Zutat löschen |
| `POST` | `/api/recipes/:id/steps` | Schritt oder Vorbereitung hinzufügen (`text` Pflicht, optional `position`, `preparation`) |
| `PATCH` | `/api/recipes/:id/steps/:stepId` | Schritt ändern oder verschieben |
| `DELETE` | `/api/recipes/:id/steps/:stepId` | Schritt löschen |
| `GET` | `/api/goods` | Waren alphabetisch. Query: `q` (Teil des Namens), `limit`, `offset` |
| `POST` | `/api/goods` | Ware anlegen (`name` eindeutig, sonst `409`) |
| `PATCH` | `/api/goods/:goodId` | Ware ändern |
| `DELETE` | `/api/goods/:goodId` | Ware löschen – nur wenn keine Zutat sie nutzt (sonst `409`) |
| `GET` | `/api/recipes/:id/images` | Bilder eines Rezepts |
| `POST` | `/api/recipes/:id/images` | Bild(er) hochladen (multipart, Feld `image`, optional `caption`) |
| `PATCH` | `/api/recipes/:id/images/:imageId` | `caption` / `position` (Reihenfolge) ändern |
| `DELETE` | `/api/recipes/:id/images/:imageId` | Bild löschen – nicht, solange es Titelbild ist (sonst `409`) |
| `GET` | `/uploads/:datei` | Die eigentliche Bilddatei (= `url` eines Bildes) |
| `GET` | `/api/changes` | Änderungslog, neueste zuerst (`?who=`, `?recipe=`, `limit`, `offset`) |
| `GET` | `/api/tags` | Alle Tags mit Anzahl |
| `GET` | `/api/openapi.yaml` | OpenAPI-3.1-Beschreibung als YAML |
| `GET` | `/api/openapi.json` | Dieselbe Beschreibung als JSON |

### Rezept-Objekt

```json
{
  "title": "Pfannkuchen",
  "subtitle": "Wie bei Oma",
  "description": "Dünn und goldbraun.",
  "status": "Oft gekocht",
  "servings": 2,
  "prepMinutes": 5,
  "workingMinutes": 15,
  "waitMinutes": 10,
  "tags": ["Frühstück", "Süß"],
  "coverImageId": null
}
```

- Nur `title` ist Pflicht. `status` ist ein freier Text.
- `tags` wird bei `PATCH` immer als ganze Liste ersetzt.
- Antworten enthalten zusätzlich `id`, `ingredients`, `steps`, `images`, `totalMinutes`,
  `coverImage`, `createdAt`, `updatedAt`. Diese Felder dürfen mitgeschickt werden und werden
  ignoriert – ein gelesenes Rezept kann also direkt per `PATCH` zurückgeschickt werden.
- `coverImage` ist das Bild aus `coverImageId` oder sonst das erste Bild.
- Zeiten in Minuten:
  - `workingMinutes` = Arbeitszeit (aktiv kochen, schneiden …), inklusive Vorbereitung
  - `waitMinutes` = Warte-, Ruhe- oder Backzeit
  - `prepMinutes` = Vorbereitungszeit: der Teil der Arbeitszeit, der sich vorab erledigen lässt
  - `totalMinutes` = Gesamtzeit = Arbeitszeit + Wartezeit
  - Schnelle Zeit (nur im Frontend) = Gesamtzeit − Vorbereitungszeit, also wenn alles vorbereitet ist

### Waren, Zutaten und Schritte

Eine Zutat verweist auf eine **Ware** (`goods`) und auf bis zu vier Ersatz-Waren, die man eher
im Haus hat (die erste ist die beste Wahl). Zutaten und Schritte haben eigene Endpunkte:

```bash
# Ware suchen oder anlegen
curl 'localhost:3002/api/goods?q=sahne'
curl -X POST localhost:3002/api/goods -H 'content-type: application/json' -d '{"name":"Schmand"}'

# Zutat: 200 g Sahne, ersatzweise Schmand (id 5) oder Milch (id 3)
curl -X POST localhost:3002/api/recipes/1/ingredients -H 'content-type: application/json' \
  -d '{"goodId":4,"amount":200,"unit":"g","commonReplacementIds":[5,3]}'

# Schritt an Stelle 1 einfügen – die anderen rutschen nach hinten
curl -X POST localhost:3002/api/recipes/1/steps -H 'content-type: application/json' \
  -d '{"text":"Ofen auf 200 °C vorheizen.","position":1}'
```

Im Rezept kommen Zutaten so zurück:

```json
{ "id": 7, "position": 1, "good": { "id": 4, "name": "Sahne" }, "amount": 200, "unit": "g",
  "note": null, "commonReplacements": [{ "id": 5, "name": "Schmand" }, { "id": 3, "name": "Milch" }] }
```

Nach dem Löschen einer Zutat oder eines Schritts werden die übrigen lückenlos neu nummeriert.

**Optionale Vorbereitungen:** Schritte mit **negativer Position** (-1, -2, …) sind Vorbereitungen,
die man vorab erledigen kann (z. B. am Vortag). Positive Positionen (1, 2, …) sind die
Arbeitsschritte, 0 gibt es nicht. Beide Gruppen werden getrennt lückenlos nummeriert; im Rezept
kommen erst die Vorbereitungen, dann die Arbeitsschritte (jeweils mit `preparation: true/false`).

```bash
# Ans Ende der Vorbereitungen
curl -X POST localhost:3002/api/recipes/1/steps -H 'content-type: application/json' \
  -d '{"text":"Zwiebeln am Vortag würfeln.","preparation":true}'
# Schritt 7 zur ersten Vorbereitung machen
curl -X PATCH localhost:3002/api/recipes/1/steps/7 -H 'content-type: application/json' -d '{"position":-1}'
```

### Löschen

Es wird **nichts automatisch mitgelöscht**. Ein Rezept lässt sich erst löschen, wenn keine
Zutaten, Schritte, Tags und Bilder mehr daran hängen. Sonst antwortet die API mit `409` und
nennt in `details`, was noch da ist:

```bash
curl -X DELETE localhost:3002/api/recipes/1/ingredients/7   # jede Zutat einzeln
curl -X DELETE localhost:3002/api/recipes/1/steps/3         # jeden Schritt einzeln
curl -X PATCH localhost:3002/api/recipes/1 -H 'content-type: application/json' \
  -d '{"tags":[],"coverImageId":null}'
curl -X DELETE localhost:3002/api/recipes/1/images/2        # jedes Bild einzeln
curl -X DELETE localhost:3002/api/recipes/1                 # jetzt 204
```

Ein Bild, das als Titelbild gesetzt ist, lässt sich ebenfalls erst löschen, wenn `coverImageId`
geändert oder auf `null` gesetzt wurde. Eine Ware lässt sich nur löschen, wenn keine Zutat sie
als Ware oder als Ersatz nutzt. Die Datenbank erzwingt diese Regeln selbst
(Fremdschlüssel mit `ON DELETE RESTRICT`), nicht nur die API.

### Datenbank-Updates

Das Schema hat eine Versionsnummer (`PRAGMA user_version`, aktuell 7). Beim Start bringt die API
eine ältere Datenbank automatisch auf den neuen Stand:

- Aus Version 1 wandert das alte `prepMinutes` (war als Arbeitszeit gedacht) nach `workingMinutes`.
- Ab Version 4 wird jeder bisherige Zutaten-Name (und jeder Ersatz-Text) zu einer Ware;
  gleiche Namen werden zu einer Ware zusammengefasst.
- Ab Version 5 dürfen Schritte negative Positionen haben (optionale Vorbereitungen); bestehende
  Schritte bleiben unverändert.
- Ab Version 6 gibt es die Tabelle `changes` (Änderungslog), sie beginnt leer.
- Ab Version 7 hat `changes` die Spalte `ref_recipe`; bestehende Einträge werden aus dem Pfad
  befüllt (`POST /api/recipes`-Einträge von vorher bleiben leer).

Diese Migrationen sind die einzige Stelle, an der die Datenbank ohne API verändert wird.
Vor einem Update ein Backup machen: `docker compose cp recipe-api:/app/data ./backup`.

### Beispiele

```bash
# Anlegen
curl -X POST localhost:3002/api/recipes -H 'content-type: application/json' \
  -d '{"title":"Pfannkuchen","status":"Noch nicht gemacht","tags":["Frühstück"]}'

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
docker-compose.yml  Start mit Docker (Build-Kontext: Repo-Root, siehe .dockerignore)
frontend/           Web-Oberfläche (React ohne Build, siehe oben)
server/
  Dockerfile
  src/
    index.js        Start (Port, DB öffnen)
    app.js          Express-App, CORS, Fehlerbehandlung
    config.js       Umgebungsvariablen
    db.js           SQLite-Schema und Migrationen
    repository.js   Datenzugriff (Rezepte, Zutaten, Schritte, Waren, Tags, Bilder)
    validation.js   Eingabeprüfung
    images.js       Speichern/Prüfen der Bilddateien
    openapi.js      Lädt openapi.yaml
    routes/         recipes.js, ingredients.js, steps.js, goods.js, images.js
  test/
    api.test.js       Verhalten der API
    openapi.test.js   API-Antworten gegen openapi.yaml prüfen
    db.test.js        Regeln der Datenbank und Migrationen (v1, v3, v4, v6 → v7)
  openapi.yaml      API-Beschreibung (OpenAPI 3.1)
```
