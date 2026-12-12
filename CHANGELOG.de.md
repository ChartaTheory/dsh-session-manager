# Änderungen

_[English](CHANGELOG.md) · **Deutsch**_

## 0.3.0 — 2026-12-12

### Sprache
- Oberfläche auf **Deutsch und Englisch**: `DE · EN` in der Werkzeugleiste,
  Vorgabe aus der Browsersprache, Wahl unter `dsh.sessionManager.lang` gespeichert.
- Über 250 Texte übersetzt, einschließlich Platzhaltern sowie Datums- und
  Zahlenformat (`Intl` folgt der gewählten Sprache).
- Panel und Such-Tab teilen sich die Sprache. Der Tab holt die Tabelle über
  `GET /i18n.json` und zeichnet bei einem Sprachwechsel neu.
- Statische Texte aus `index.html` laufen über `data-i18n`-Merkmale und werden
  beim Umschalten erneut gesetzt.
- Der Rauchtest prüft, dass jeder benutzte Schlüssel existiert und die
  Platzhalter in beiden Sprachen gleich heißen.


## 0.2.0 — 2026-12-12

### Suche
- Volltextsuche liest die Session-Logs **lokal** (`zstd -dc` + JSON-Parse) statt über
  den App-Dienst: 15–250 ms statt Sekunden, kein Validieren des ganzen Verlaufs.
- Warmlauf: 4 s nach dem Start werden die 40 zuletzt benutzten Sessions in den
  Speicher gelesen (abschaltbar mit `DSH_SESSION_MANAGER_WARMUP=0`).
- Treffer je Session von 8 auf 200, gesamt auf 1000 erhöht.
- Anzeige der Quelle je Suche: „von Platte", „aus dem Cache", „über die App".

### Verlauf
- Verlauf seitenweise mit **einem Klick** vollständig ladbar (`GET /transcript`).
- Sprung an jede Stelle der Session, auch weit außerhalb der geladenen Seiten.
- Chronik-Darstellung: Zeitstempel in fester Spalte links, Trennlinien statt Karten.
- „Nur Unterhaltung" auch im Such-Tab, mit dem Panel geteilt.
- Scrollposition bleibt beim 60-Sekunden-Refresh erhalten.

### Lesefenster (rechte Seitenleiste)
- Treffer öffnet 40 Nachrichten davor und danach, Suchwort markiert.
- „‹ zurück" / „vor ›" blättert je 40 Nachrichten durch den Verlauf.
- „Session öffnen" wechselt ins Hauptfenster (Aufruf um einen Tick verzögert,
  sonst verschluckt die App ihn im Klick-Handler der Session-Ansicht).

### Export
- Exporte enthalten die **vollen** Texte (vorher 4000/3000/600 Zeichen gekürzt).
- Gefilterter Export ohne leere Assistenten-Blöcke und ohne Werkzeug-Stichlisten.

### Behoben
- Fehlalarm „Container #turn-list fehlt" bei Sessions ohne Runden.
- Leere Verläufe werden protokolliert (`session-leer`).

## 0.1.0
Erste Fassung: Liste, Filter, Tags, Pinnen, Archivieren, Umbenennen, Löschen,
Kontextlast, Verdichtungsmarke, Briefing.
