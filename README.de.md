# Sessions-Plugin

_Technischer Name: `dsh-session-manager` — Client- und Host-Teil eines Harness-Plugins._

_[English](README.md) · **Deutsch**_

Sitzungsverwaltung für DeepSeek Harness. Ein Icon in der Seitenleiste öffnet ein
eigenes Panel: alle Sessions durchsuchen, filtern, taggen, umbenennen, pinnen,
archivieren, lesen, exportieren. Zusätzlich liegt eine **Sitzungssuche** als Tab
in der rechten Seitenleiste des Chatfensters.

Die Oberfläche gibt es auf **Deutsch und Englisch**: Beim ersten Start entscheidet
die Sprache des Browsers, umschalten lässt sie sich über `DE · EN` in der
Werkzeugleiste. Die Wahl wird im Browser gespeichert.

## Screenshots

**Übersicht** — Sessionliste mit Filtern, Marken (PIN, OFFEN, KOMPR) und Papierkorb:

![Übersicht des Sessions-Managers](docs/screenshots/overview.png)

**Detailansicht** — Metadaten, Kontextlast, Verdichtung, Rundenverzeichnis und Suche im Verlauf:

![Detailansicht](docs/screenshots/drawer.png)

**Suche in der rechten Seitenleiste** — diese Session oder alle, mit Lesefenster:

![Such-Tab](docs/screenshots/search.png)


## Voraussetzungen

- **DeepSeek Harness** (dsh) mit Profil `desktop`; das Plugin besteht aus Host-
  und Client-Teil und wird über `package.json` → `dsh.bundle.patch` eingebunden.
- **Node.js ≥ 20** (nur für die Tests nötig).
- **`zstd`** (Kommandozeile) für die lokale Volltextsuche. Fehlt es, sucht das
  Plugin über den App-Dienst `sessionQuery` — langsamer, aber funktionsfähig.
- Linux; die Pfade folgen `$DSH_HOME` (Standard: `~/.dsh`).

## Installation

```bash
git clone https://github.com/ChartaTheory/dsh-session-manager.git \
  ~/.dsh/plugins/dsh-session-manager
```

Danach das Plugin im Profil eintragen (Beispiel `~/.dsh/profiles/desktop/cordis.patch.yml`):

```yaml
- insert:
    - id: session-manager
      name: dsh-session-manager
```

Anschließend Harness neu starten. Der Client-Teil lädt beim Öffnen des Panels
automatisch nach; Änderungen an `lib/index.js` oder `lib/sessions.js` brauchen
einen Neustart.

## Tests

```bash
node test/smoke.mjs && node test/client-smoke.mjs \
  && node test/apply-smoke.mjs && node test/delete-smoke.mjs
```

Alle Tests bauen ihre Fixtures selbst in einem Temp-Verzeichnis und brauchen
**keine** echten Sessions. `delete-smoke.mjs` löscht ausschließlich dort.

## Funktionen

### Liste

- **Liste** aller Sessions mit Titel, Projekt, letzter Aktivität, Tokens und Runden.
- **Suche** über Titel, Tags, Notizen und Projekt – sofort beim Tippen.
- **Volltextsuche** im Inhalt der Sessions (opt-in) mit Trefferzahl pro Session
  und Sortierung nach Treffern. **Lokal gelesen**: `lib/log-source.js` entpackt
  das Log per `zstd -dc` und hält es im Speicher (Cache über mtime und Größe),
  gesucht wird dann in Node. Kein Umweg über die App, kein Validieren des ganzen
  Verlaufs pro Anfrage. Gemessen: 560 ms kalt für eine 11-MB-Session, danach 0 ms;
  eine Suche braucht 20–50 ms. Fehlt `zstd` oder die Datei, fällt die Suche auf
  `sessionQuery.filterEvents` zurück.
- **Warmlauf**: 4 s nach dem Start liest der Host im Hintergrund die 40 zuletzt
  benutzten Sessions ein (120 ms Pause dazwischen, Obergrenze 200 MB Klartext;
  gemessen 109 MB für 40 Sessions, ~1,9 s Rechenzeit). Damit ist die erste Suche
  über „alle Sessions" sofort schnell. Abschaltbar mit
  `DSH_SESSION_MANAGER_WARMUP=0`; Fortschritt als `warmup: start/fertig` im Probelog.
- **Filter** nach Status (aktiv, gepinnt, archiviert, offen, mit Ziel, mit Tag),
  Zeitraum, Projekt und Tag.
- **KOMPR-Marke** an Sessions, deren Kontext schon verdichtet wurde; der Tooltip
  nennt Runde, Zahl der ersetzten Runden und Größe der Zusammenfassung.
- **Tags und Notizen** pro Session, frei vergebbar, inklusive Mehrfachbearbeitung.
- **Pinnen / Archivieren** über die offizielle Workspace-Registry.
- **Umbenennen** über den Titel-Dienst (live) bzw. ein Schreib-Handle (kalt).

### Detailansicht (Drawer)

Der Drawer fährt von rechts herein, wenn eine Zeile angeklickt wird. Seine Breite
lässt sich am **linken Rand ziehen** (360 px bis 92 % der Fensterbreite) und wird
in `localStorage` gemerkt. Beim automatischen Refresh (60 s) wird der Drawer neu
aufgebaut; die **Scrollposition bleibt** dabei erhalten — außer die Session wechselt.
Dasselbe gilt für die Trefferliste der Volltextsuche: Sie wird beim Weiterschalten
neu gebaut, behält aber ihre Position und holt die aktive Zeile ins Bild.

- **Metadaten**: Projekt, Pfad, ID, Zeiten, Runden/Schritte, Tokens, Loggröße,
  Modell, Preset, Zustand.
- **Kontext**: belegte Token gegen das Kontextfenster, in Prozent. Quelle sind
  `contextPressure` und `contextBreakdown` der Projektion.
- **Verdichtung**: Turn des letzten Schnitts, Zahl der dadurch ersetzten Runden,
  Größe der Zusammenfassung; im Tooltip der Anfang der Zusammenfassung.
- **Rundenverzeichnis**: Liste aller Runden mit Filterfeld. Treffer werden gelb
  markiert – im Prompt, in der Rundennummer, oder als zweite Zeile
  „↳ Antwort: …", wenn das Wort nur in der Antwort steckt. Ein Klick springt zur
  Runde; liegt sie außerhalb des geladenen Verlaufs, wird das Fenster über
  `/around` nachgeladen und eingerahmt über dem Verlauf angezeigt.
- **Im Verlauf suchen**: Volltextsuche über *alle* Nachrichten der Session —
  eigene Fragen, Antworten und Werkzeugausgaben. Trefferliste mit Runde, Herkunft
  und Ausschnitt um die Fundstelle; „‹ vorheriger / nächster ›" blättert durch,
  ein Klick lädt das Fenster über `/around` und markiert das Suchwort.
- **Verlauf seitenweise mit einem Klick**: Der Drawer lädt 240 Nachrichten und
  bietet „Restliche N Nachrichten laden (240 von 4123)" am Kopf. Ein Klick holt
  den gesamten Rest — intern in Seiten zu 1000, gesammelt und erst am Ende
  gerendert, damit nur ein Neuaufbau stattfindet. Die Seiten
  kommen aus `GET /transcript` und werden aus dem lokalen Log gebaut; ein Sprung
  über das Rundenverzeichnis oder die Volltextsuche lädt die passende Seite nach,
  statt „außerhalb des geladenen Verlaufs" zu melden.
- **Verlauf als Chronik**, bei mehr als 240 Nachrichten mit Hinweis
  „Hier stehen nur die letzten 240 Nachrichten. Für den vollen Verlauf bitte
  exportieren" — die Exporte enthalten alles: Zeitstempel in einer schmalen Spalte links (heute nur
  Uhrzeit, sonst Tag und Uhrzeit), Inhalt rechts, Trennlinien statt Karten. Nur
  die Beschriftung der Nutzerbeiträge ist blau — der farbige Randbalken entfällt.
  Nachgeladene Fundstellen (`/around`) behalten ihre Kartenform.
- **Verlauf**: reine Werkzeug-Runden werden zu **einer Zeile gebündelt**
  („6 Werkzeugaufrufe · bash, read") statt einer Karte pro Aufruf — sechs Karten
  mit „(keine Textausgabe)" waren der häufigste Grund für den unruhigen Eindruck.
- **Umschalter „Nur Unterhaltung"**: blendet Systemkontext,
  Skill-Katalog, Arbeitsanweisungen und Werkzeugausgaben aus, sodass nur deine
  Anfragen und die Antworten bleiben; werkzeug-only-Runden entfallen dabei ganz. Die Wahl wird in `localStorage` gemerkt und
  gilt auch für die HTML-Lesefassung (`/read?clean=1`) und den
  Markdown-Export (`/export?format=md&clean=1`).
- **Treffer im Inhalt**, **Tags**, **Notiz**.
- **Öffnen**: übernimmt die Session ins Hauptfenster (`postMessage` → Client ruft
  `uiWorkspace.openSession`). Springt ans Ende der Session – die öffentliche API
  kennt keinen Positionsparameter.
- **Export ohne Ballast**: Nachrichten ohne Text und die Stichliste der
  Werkzeuge entfallen — im gefilterten Export zusätzlich alle Werkzeugausgaben.
  Werkzeug-Runden erscheinen nicht mehr als „(keine Textausgabe)".
- **Export**: Markdown, JSONL und **HTML-Lesefassung für den Browser**
  (`/read`). Die Lesefassung umgeht die abgefangene Browser-Suche des
  Dokument-Viewers: Datei herunterladen, im Browser öffnen, dort `Strg+F`.
- **Briefing** (`/briefing`): Rohmaterial für eine neue Unterhaltung als
  Markdown-Download. Inhalt: Session, Zeitraum, Rundenzahl, Verdichtungen, eine
  **Umfangsangabe** („Runden 468–507 von 507"), eine Stichwortliste der **früheren
  Runden (jede zehnte)** und die letzten 40 Anfragen mit Rundennummer
  **und je einer gekürzten Antwortzeile**
  (ohne sie musste das Modell Entscheidungen aus Dateien rekonstruieren), offene
  ToDos aus der Projektion, **alle aktiven Erinnerungen** aus
  `storages/schedule.json` samt Geltungsbereich („diese Session", „andere
  Session …", „global") und die **zehn häufigsten in Werkzeugaufrufen erwähnten
  Pfade** (als Heuristik gekennzeichnet). Gekürzte Texte tragen `[gekürzt]`,
  damit sie nicht als abgebrochene Runde missverstanden werden. Dazu ein **Auftrag an das Modell** (worum ging es zuletzt,
  welche Entscheidungen, was ist offen — mit der Anweisung nachzufragen, wo das
  Material nicht reicht). Der ToDo-Abschnitt behauptet bewusst keine
  Vollständigkeit: „in der Projektion keine offenen ToDos" heißt nicht „keine".
  Der Auftrag enthält zusätzlich den Hinweis, dass Statusangaben aus Projektionen
  veraltet sein können und gegengeprüft werden müssen.
  Bewusst Rohmaterial:
  Die Verdichtung zu Prosa macht das Modell in der neuen Session. Der Dateiname
  enthält den Session-Titel und das Datum (`briefing — <Titel> — <JJJJ-MM-TT>.md`),
  damit sich mehrere Briefings unterscheiden lassen.

### Sitzungssuche in der rechten Seitenleiste

Ein Tab-Typ `session-manager-search`, erreichbar über die **Guide-Karte
„Sitzungssuche"**, wenn die rechte Leiste leer ist.

- Umschalter **„diese Session" / „alle Sessions"**; Standard ist die aktuelle.
- Treffer mit Session-Titel, Sequenz und Ausschnitt **um die Fundstelle**, das
  Suchwort farblich hervorgehoben.
- Ganze-Wort-Treffer stehen vor Teiltreffern; identische Ausschnitte werden
  zusammengefasst.
- **„Session öffnen"** im Lesefenster wechselt ins Hauptfenster. Der Aufruf muss
  um einen Tick verzögert laufen (`setTimeout(…, 0)`): aus dem Klick-Handler der
  Session-Ansicht heraus läuft `uiWorkspace.openSession()` fehlerfrei durch, hat
  aber keine Wirkung. Aus dem Panel heraus wirkt er auch ohne Verzögerung.
- **„Nur Unterhaltung"** blendet Werkzeugausgaben und injizierte Blöcke aus —
  in der Trefferliste und im Lesefenster. Dieselbe Einstellung wie im
  Sessions-Panel (gemeinsamer `localStorage`-Schlüssel).
- Klick auf einen Treffer öffnet ein **Lesefenster**: 40 Nachrichten davor und
  danach, Fundstelle hervorgehoben, Suchwort markiert. Mit „‹ zurück" und „vor ›"
  blättert man je 40 Nachrichten weiter durch den Verlauf — ohne die Session zu
  verlassen. „Session öffnen" wechselt ins Hauptfenster.
- Suchzustand überlebt das Neuaufhängen der Leiste (Sessionwechsel, Tab-Dispatch).

## Herkunft der Beiträge

`user/message`-Events tragen ein `source`-Feld. Nur `kind: "user"` ist eine echte
Eingabe; `runtime-context`, `time-context`, `skill-catalog`, `agent-instructions`,
`model-selection`, `compact-checkpoint`, `schedule`, `tool-jobs` und
`user-approval` sind **injizierte Blöcke** bzw. Ereignisse des Harness. Sie werden
im Verlauf als „Systemkontext", „Zeitkontext", „Skill-Katalog",
„Arbeitsanweisungen", „Modellwechsel", „Verdichtung", „Erinnerung",
„Hintergrundjobs" und „Freigabe" beschriftet und gelten **nicht** als Nutzeranfragen — weder im Rundenverzeichnis
noch im Briefing. Unbekannte Herkünfte werden mit ihrem Rohwert angezeigt, nicht
als „Nutzer". Vorher erschienen sie als „Nutzer", was
Anfragen erfand, die niemand gestellt hat.

## Wo die Daten herkommen

| Quelle | Verwendung |
|---|---|
| `$DSH_HOME/sessions/**` (direkt) | Volltextsuche über `lib/log-source.js`, entpackt per `zstd -dc` |
| `ctx.sessionQuery` | Session-Liste, Event-Logs, Rückfall für die Volltextsuche |
| `$DSH_HOME/storages/session_projcache` | Titel, Tokens, Zähler, Ziele, `contextPressure`, `contextBreakdown`, `turnOutline` |
| `$DSH_HOME/sessions/**` | Dateigröße, Änderungszeit, mtime-Schlüssel für Zwischenspeicher |
| `ctx.workspaceRegistry` | Projekte, Pin- und Archivstatus |
| `$DSH_HOME/storages/session-manager.json` | eigene Tags und Notizen (Sidecar) |

Der Projektions-Cache enthält auch **fremde Einträge** (z. B. `pr-…` vom
Paper-Reader). Die sind keine Sessions, haben kein Log und lassen sich nicht
löschen — sie werden weder gelistet noch angenommen; ein Löschversuch auf eine
solche Kennung meldet das jetzt ausdrücklich, statt still zu verschwinden.

Der Sidecar ist die einzige eigene Datei. Er wird atomar geschrieben
(Temporärdatei + `rename`) und enthält ausschließlich Tags und Notizen.

Zwei Zwischenspeicher im Prozess, beide über die mtime des Session-Logs entwertet:

- **Verdichtungs-Scan** (`/compactions`) – welche Sessions wurden verdichtet.
- **Rundenverzeichnis** (`/turns`) – aus dem echten Log gebaut, nicht aus den
  50/120-Zeichen-Ausschnitten der Projektion. Das ist nötig, weil `turnOutline`
  nur Mini-Vorschauen speichert und ein Filter darauf praktisch nichts findet.

## Routen

Alles unter `/api/session-manager`:

| Route | Zweck |
|---|---|
| `GET /app` | die Oberfläche (HTML/JS/CSS) |
| `GET /i18n.js` | Übersetzungsmodul des Panels (ES-Modul) |
| `GET /i18n.json` | dieselbe Tabelle als JSON, für den Such-Tab |
| `GET /state` | Sessions, Projekte, Tags |
| `GET /session?id=…` | verdichteter Verlauf (letzte 240 Nachrichten) |
| `GET /transcript?id=…[&limit=240][&before=seq][&around=seq][&span=60]` | Verlauf seitenweise oder als Fenster um eine Stelle |
| `GET /turns?id=…` | Rundenverzeichnis aus dem Log, mit mtime-Cache |
| `GET /find?id=…&q=…` | Volltextsuche über alle Events, bis 200 Treffer |
| `GET /briefing?id=…` | Briefing-Rohmaterial als Markdown-Download |
| `GET /around?id=…&seq=…` | sechs Nachrichten um eine Fundstelle, auch außerhalb der letzten 240 |
| `GET /compactions` | Verdichtungs-Marken für die Liste |
| `GET /read?id=…[&download=1][&clean=1]` | HTML-Lesefassung; `clean=1` = nur Unterhaltung |
| `GET /export?id=…&format=md\|jsonl[&clean=1]` | Download; `clean=1` = nur Unterhaltung (nur Markdown) |
| `POST /probe` | Diagnosezeilen nach `$DSH_HOME/session-manager-probe.log` |
| `POST /rename`, `/pin`, `/archive`, `/tags`, `/tags/bulk`, `/note`, `/search` | Aktionen |

Nur gleich-originige Aufrufe werden beantwortet (Origin-/`Sec-Fetch-Site`-Prüfung);
der Server lauscht ohnehin nur auf Loopback.

**Wichtig für Browser-Zugriffe:** Der Harness-Web-Server verlangt ein
adressgebundenes Cookie. Ein externer Browser bekommt es nicht und erhält `401`.
Deshalb liefert `/read` die Lesefassung als **Download** aus, die dann über
`file://` geöffnet wird.

## Client-Teil: vier Cordis-Regeln

Der Client-Teil ist eine Browser-Erweiterung und läuft im Harness-Fenster. Vier
Dinge haben dort Zeit gekostet und gelten für jedes Client-Plugin:

1. **Kein Eigenschaftszugriff auf nicht deklarierte Dienste.** `ctx.sidebarRightTabs`
   wirft `cannot get property "…" without inject` und kippt damit den Web-Boot —
   das ganze Programm startet nicht mehr. Optionale Dienste immer über
   `ctx.get('…')` lesen, späte Dienste über `ctx.inject(['…'], (child) => …)`
   abwarten.
2. **Ein Tab-Typ braucht einen Einstieg.** `sidebarRightTabs.register({ id, kind,
   priority, title })` registriert den Typ, aber ohne `guide: [{ id, order, title,
   description }]` erscheint er nirgends in der Oberfläche.
3. **`window.prompt`, `confirm` und `alert` gibt es in Electron nicht.** Der
   Aufruf liefert still `null` — ein Knopf wirkt „tot", ohne Fehlermeldung.
   Das Panel nutzt deshalb ein eigenes Modal (`askText`, `openConfirm`).
4. **Fehler dürfen den Start nicht kippen.** Jeder Schritt in `apply()` sitzt in
   eigenem `try/catch` und schreibt Fehler nach `/probe`. Ein defektes
   Client-Plugin soll seinen Tab verlieren, nicht das Programm.

Der Tab-Body wird unter `sidebar.right.pane.tab` mit `key = Tab-ID` registriert,
die Guide-Karte unter `sidebar.right.tab.guide.entry` mit demselben Schlüssel.

## Was das Plugin schreibt – und was nicht

- **Schreibt** Tags/Notizen (Sidecar), Pin-/Archivstatus (Registry) und beim
  Umbenennen genau ein `session/title`-Event über das Persistenz-Handle.
  Zusätzlich Diagnosezeilen in `$DSH_HOME/session-manager-probe.log`.
- **Löscht** nichts endgültig, solange du es nicht bestätigst: Eine Session
  wandert samt Projektions-Cache nach `$DSH_HOME/session-trash/` und lässt sich
  von dort zurückholen. Hält Harness die Session noch im Speicher, wird sie auf
  Rückfrage vorher geschlossen (`sessions.drop`). Eine offene Runde blockiert
  bewusst nicht mehr: Nach einem Abbruch bleibt `openTurnStartSeq` in der
  Projektion oft stehen, ohne dass noch etwas läuft — der Zustand wird vor dem
  Schließen ins Probelog geschrieben. „Endgültig" löscht den Papierkorb-Eintrag — und damit
  die darin liegenden Dateien. „Vernichten" löscht sofort am Ort, ohne Umweg,
  und prüft anschließend, dass der Pfad wirklich verschwunden ist.
- **Schreibt nicht** in `.zstd`-Logs herum und fasst keine fremden Dateien an.
- Umbenennen einer **offenen** Session läuft über `ctx.sessionTitle`; eine
  **geschlossene** Session wird kurz exklusiv geöffnet (`open(id, 'write')`),
  das Event angehängt, geflusht und wieder geschlossen. Ist die Session gerade
  von einer anderen Instanz belegt, meldet die Oberfläche das statt zu warten.

## Änderungen einspielen

Das Plugin liegt unter `~/.dsh/plugins/dsh-session-manager` und ist im Profil
`desktop` eingetragen (`dependencies` + `dsh.profile.bundles`), mit einem
Symlink in `~/.dsh/profiles/desktop/node_modules`.

Nach Änderungen: Client-Teile (`lib/app/*`, `lib/client.js`) laden beim nächsten
Öffnen des Panels neu; **Host-Änderungen** (`lib/index.js`, `lib/sessions.js`)
brauchen einen Neustart von Harness. Ein `404` im Panel heißt fast immer: Host
läuft noch mit altem Stand.

```bash
cp -a <quelle> ~/.dsh/plugins/dsh-session-manager
```

## Grenzen

- **Kein Sprung an eine Position im Hauptfenster (Chat).** `uiWorkspace.openSession(id)`
  kennt nur die Session; die Mechanik existiert intern (`loadThrough(seq)`), ist
  aber nicht nach außen gereicht. Gesprungen wird deshalb in der eigenen
  Oberfläche: im Sessions-Manager (Rundenverzeichnis, Suche) und im Lesefenster
  der rechten Leiste. Ein Upstream-Wunsch wäre `openSession(id, { seq })`.
- **Aus dem Klick-Handler der Session-Ansicht** wirkt `openSession()` nur mit
  einem Tick Verzögerung (`setTimeout(…, 0)`); aus dem Panel wirkt es direkt.
- **Rundenfilter sieht 400 Zeichen** pro Prompt/Antwort. Steckt ein Wort tiefer,
  findet es die Volltextsuche (voller Event-Text).
- **Volltextsuche im Verlauf (Panel)** liefert höchstens 200 Treffer und liest
  dafür das ganze Log — bei sehr großen Sessions dauert der erste Aufruf einen
  Moment, danach liegt es im Cache.
- **Suche in der Leiste** prüft bis zu 60 Sessions, höchstens **200 Treffer pro
  Session und 1000 insgesamt**. Mehrwortige Suchen verlangen, dass die Wörter
  direkt hintereinander stehen.
- **Während eine Session läuft**, erscheinen neue Nachrichten im geladenen
  Verlauf erst beim erneuten Öffnen oder nach dem Nachladen einer Seite.
- Die Lese-Begrenzung des äußeren Jails (`dsh-jail.sh`) ist Sache des Starters,
  nicht dieses Plugins.

## Bekannte Stolperfalle: Cookie-Jar des Desktops

Der Desktop-Client setzt pro Start eine adressgebundene `dsh-auth-*`-Cookie
(Host + Port). Jeder Neustart auf einem neuen Port legt eine weitere an; nach
vielen Starts scheitert der Welcome-Handshake mit
`Web authentication failed` und der Start bricht ab.

Bereinigen (Harness muss beendet sein):

```bash
# 1. Erst sichern — Chromium darf dabei nicht laufen.
cp -a "$HOME/.config/@deepseek-ai/dsh-desktop/Cookies" \
      "$HOME/.config/@deepseek-ai/dsh-desktop/Cookies.bak-$(date +%Y%m%d-%H%M%S)"

# 2. Nur die veralteten adressgebundenen Cookies des Desktops entfernen.
sqlite3 "$HOME/.config/@deepseek-ai/dsh-desktop/Cookies" \
  "DELETE FROM cookies WHERE host_key='127.0.0.1' AND name LIKE 'dsh-auth-%'; VACUUM;"
```

Das ist Umgebungspflege, nicht Teil des Plugins; ein Aufräumskript wird nicht
mitgeliefert. `sqlite3` muss installiert sein.

## Prüfen

```bash
node test/smoke.mjs         # Host-Handler gegen echten Projektions-Cache
node test/client-smoke.mjs  # Client-Bundle ohne Browser: Slots, Tab-Typ, Listener
node test/apply-smoke.mjs   # Route wird registriert
node test/delete-smoke.mjs  # Löschen auf einer Kopie im Temp-Home
```

Die Tests fahren gegen echte Session-Artefakte, aber mit gefälschten
Schreibdiensten; geschrieben wird nur in ein Temp-Verzeichnis.
