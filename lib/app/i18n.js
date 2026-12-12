/**
 * Sprachumschalter für Panel und Such-Tab.
 *
 * Schlüssel ist der deutsche Originaltext: Fehlt eine Übersetzung, bleibt der
 * deutsche Text stehen — die Oberfläche ist dann gemischt, aber nie kaputt.
 * Platzhalter stehen als `{name}` im Schlüssel und in der Übersetzung.
 */
const DE = {
  // Rahmen, Suche, Filter
  'Sitzungen': 'Sessions',
  'Titel, Tag, Notiz, Projekt …': 'Title, tag, note, project …',
  'Auch im Inhalt der Sessions suchen (dauert länger)': 'Also search session content (takes longer)',
  'Im Inhalt': 'In content',
  'Sortierung': 'Sort by',
  'Neueste Aktivität': 'Newest activity',
  'Älteste Aktivität': 'Oldest activity',
  'Neu angelegt': 'Newest created',
  'Zuerst angelegt': 'Oldest created',
  'Titel A–Z': 'Title A–Z',
  'Titel Z–A': 'Title Z–A',
  'Meiste Treffer': 'Most hits',
  'Meiste Tokens': 'Most tokens',
  'Größte Logs': 'Largest logs',
  'Treffer: meiste zuerst': 'Hits: most first',
  'Treffer: wenigste zuerst': 'Hits: fewest first',
  'Papierkorb': 'Trash',
  'Neu laden (F5)': 'Reload (F5)',
  'Filter': 'Filters',
  'Aufräumen': 'Clean up',
  'Kandidaten zum Aussortieren finden': 'Find candidates to clean up',
  'Anzeige reparieren': 'Repair display',
  'Verwaiste Anzeige-Einträge gelöschter Sessions entfernen':
    'Remove orphaned display entries of deleted sessions',
  'Sichtbare wählen': 'Select visible',
  'Auswahl aufheben': 'Clear selection',
  'Sprache umschalten': 'Switch language',

  // Status und Zeitraum
  'Alle': 'All',
  'Aktiv': 'Active',
  'Gepinnt': 'Pinned',
  'Archiviert': 'Archived',
  'Offen': 'Open',
  'Mit Ziel': 'With goal',
  'Mit Tag': 'With tag',
  'Mit Treffern': 'With hits',
  'Status': 'Status',
  'Zeitraum': 'Period',
  'Gesamt': 'All time',
  '7 Tage': '7 days',
  '30 Tage': '30 days',
  '90 Tage': '90 days',
  'Projekt': 'Project',
  'Alle Projekte': 'All projects',
  'Tags': 'Tags',
  'Alle Tags': 'All tags',
  'Titel': 'Title',
  'Aktivität': 'Activity',
  'Tokens': 'Tokens',
  'Runden': 'Turns',
  'Größe': 'Size',
  'Sessions: ': 'Sessions: ',
  'Tokens gesamt: ': 'Tokens total: ',
  'Gepinnt: ': 'Pinned: ',
  ' · Archiviert: ': ' · Archived: ',
  'Mit Tags: ': 'With tags: ',
  'lade …': 'loading …',
  'Fehler: ': 'Error: ',
  '{shown} von {total}': '{shown} of {total}',
  '{n} gewählt': '{n} selected',
  'suche im Inhalt …': 'searching content …',
  '{n} Treffer in {m} Sessions': '{n} hits in {m} sessions',
  'gerade eben': 'just now',
  'vor {n} Min': '{n} min ago',
  'vor {n} Std': '{n} h ago',
  'gestern': 'yesterday',
  'vor {n} Tagen': '{n} days ago',
  'ohne Projekt': 'no project',

  // Zeilen und Aktionen
  'Session ist geöffnet': 'Session is open',
  '{n} Treffer im Inhalt': '{n} hits in content',
  '{n} Treffer': '{n} hits',
  'Kontext wurde verdichtet': 'Context was compacted',
  'Kontext verdichtet bei Runde {turn} · Runden 1–{replaced} ersetzt · Zusammenfassung ≈ {tokens} Token':
    'Context compacted at turn {turn} · turns 1–{replaced} replaced · summary ≈ {tokens} tokens',
  '1 aktive Erinnerung': '1 active reminder',
  '{n} aktive Erinnerungen': '{n} active reminders',
  '{n} Tokens': '{n} tokens',
  '{n} Token': '{n} tokens',
  '{n} von {m}': '{n} of {m}',
  '{n} Sessions sind geladen': '{n} sessions are loaded',
  'Session-Liste unvollständig: ': 'Session list incomplete: ',
  'Keine Sessions gefunden.': 'No sessions found.',
  'Kein Treffer für diese Filter. Suche löschen oder Filter zurücksetzen.':
    'No match for these filters. Clear the search or reset the filters.',
  'Titel geändert.': 'Title changed.',
  'Gepinnt.': 'Pinned.',
  'Pin gelöst.': 'Unpinned.',
  'Archiviert.': 'Archived.',
  'Zurückgeholt.': 'Restored.',
  'Tags gespeichert.': 'Tags saved.',
  'Tags aktualisiert.': 'Tags updated.',
  'Keine Treffer im Inhalt.': 'No hits in the content.',
  '{n} Treffer in {m} Sessions.': '{n} hits in {m} sessions.',
  '{n} Session(s) übersprungen — zu groß oder nicht lesbar.':
    '{n} session(s) skipped — too large or unreadable.',
  '{n} verwaiste(r) Eintrag/Einträge entfernt. Fenster neu laden (Strg+R), damit die Seitenleiste nachzieht.':
    '{n} orphaned entr(y/ies) removed. Reload the window (Ctrl+R) so the sidebar catches up.',
  'Für die Volltextsuche mindestens zwei Zeichen eingeben.':
    'Enter at least two characters for full-text search.',
  'Diese Route kennt der laufende Harness noch nicht — bitte einmal neu starten.':
    'The running harness does not know this route yet — please restart once.',

  // Detail-Drawer
  'Öffnen ist nur in der Harness-Oberfläche möglich.':
    'Opening is only possible in the harness interface.',
  'Öffnen': 'Open',
  'Umbenennen': 'Rename',
  'Pinnen': 'Pin',
  'Pin lösen': 'Unpin',
  'Lösen': 'Unpin',
  'Archivieren': 'Archive',
  'HTML für Browser': 'HTML for browser',
  'Briefing': 'Briefing',
  'Markdown': 'Markdown',
  'JSONL': 'JSONL',
  'ID kopieren': 'Copy ID',
  'Löschen': 'Delete',
  'Vernichten': 'Destroy',
  'Endgültig': 'Permanently',
  'Endgültig löschen': 'Delete permanently',
  'Endgültig löschen?': 'Delete permanently?',
  'Zurückholen': 'Restore',
  'Schließen': 'Close',
  'Schließen (Esc)': 'Close (Esc)',
  'Schließen und löschen': 'Close and delete',
  'Nur Unterhaltung': 'Conversation only',
  'Nur deine Anfragen und die Antworten zeigen — ohne Systemkontext und Werkzeugausgaben':
    'Show only your requests and the answers — without system context and tool output',
  'Breite ziehen': 'Drag width',
  'Session umbenennen': 'Rename session',
  'Neuer Titel': 'New title',
  'Übernehmen': 'Apply',
  'Notiz': 'Note',
  'Notiz zu dieser Session …': 'Note for this session …',
  'Tag hinzufügen …': 'Add tag …',
  'Tag entfernen': 'Remove tag',
  'Runden filtern …': 'Filter turns …',
  'Im ganzen Verlauf suchen …': 'Search the whole transcript …',
  'Im Verlauf suchen': 'Search the transcript',
  'Im Verlauf · {n} Treffer': 'In the transcript · {n} hits',
  '‹ vorheriger': '‹ previous',
  'nächster ›': 'next ›',
  'Ältere Nachrichten laden': 'Load older messages',
  'lade den restlichen Verlauf …': 'loading the rest of the transcript …',
  'Restliche {n} Nachrichten laden ({shown} von {total})':
    'Load the remaining {n} messages ({shown} of {total})',
  'Hier stehen nur die letzten 240 Nachrichten. Für den vollen Verlauf bitte exportieren — „Markdown" oder „HTML für Browser" enthalten alles.':
    'Only the last 240 messages are shown here. To get the full transcript, export it — "Markdown" or "HTML for browser" contain everything.',
  'lade Verlauf …': 'loading transcript …',
  'Session-ID': 'Session ID',
  'Session-ID kopiert.': 'Session ID copied.',
  'Kopieren nicht möglich.': 'Copying not possible.',
  'Nichts zu reparieren — keine verwaisten Einträge gefunden.':
    'Nothing to repair — no orphaned entries found.',
  'LÖSCHEN': 'DELETE',
  'Runden / Schritte': 'Turns / steps',
  'Kontext': 'Context',
  'Verdichtung': 'Compaction',
  'Loggröße': 'Log size',
  'Modell': 'Model',
  'Preset': 'Preset',
  'Zustand': 'State',
  'Angelegt': 'Created',
  'Pfad': 'Path',
  'offen': 'open',
  'geschlossen': 'closed',
  'gepinnt': 'pinned',
  'archiviert': 'archived',
  ' gesamt · ': ' total · ',
  ' Eingabe · ': ' input · ',
  ' Cache · ': ' cache · ',
  ' Ausgabe': ' output',
  'keine — gesamter Verlauf im Kontext': 'none — full history in context',
  'letzter Schnitt bei Runde {n}': 'last cut at turn {n}',
  'Runden 1–{n} ersetzt': 'turns 1–{n} replaced',
  'Zeitpunkt unbekannt': 'time unknown',
  'Zusammenfassung ≈ {n} Token': 'summary ≈ {n} tokens',
  '{n} Schnitte insgesamt': '{n} cuts in total',
  'Fehler': 'Error',
  'ok': 'ok',
  'Nutzer': 'User',
  'Du': 'You',
  'Assistent': 'Assistant',
  'Werkzeug': 'Tool',
  '(kein Prompt)': '(no prompt)',
  '(kein Text)': '(no text)',
  '(keine Ausgabe)': '(no output)',
  '(keine Textausgabe)': '(no text output)',
  'Antwort: ': 'Answer: ',
  '↳ Antwort: ': '↳ Answer: ',
  'Runde {n}': 'Turn {n}',
  '{n} Werkzeugaufruf': '{n} tool call',
  '{n} Werkzeugaufrufe': '{n} tool calls',
  'Treffer im Inhalt ({n})': 'Hits in content ({n})',
  'Im Verlauf zeigen': 'Show in transcript',
  '… und {n} weitere Treffer': '… and {n} more hits',
  'Zu dieser Stelle gibt es keinen lesbaren Text.': 'There is no readable text at this spot.',
  'Fundstelle · seq {seq} (außerhalb der letzten 240 Nachrichten)':
    'Hit · seq {seq} (outside the last 240 messages)',
  'Geplante Erinnerungen': 'Scheduled reminders',
  'Keine aktiven Erinnerungen im Schedule-Store.': 'No active reminders in the schedule store.',
  'Verlauf': 'Transcript',
  'OFFEN': 'OPEN',
  'ARCHIV': 'ARCH',
  'KOMPR': 'COMP',
  ' (gekürzt)': ' (truncated)',
  ' · gefiltert': ' · filtered',
  'Runden ({n})': 'Turns ({n})',
  'Runden · {shown} von {total}': 'Turns · {shown} of {total}',
  'Restliche {n} Nachrichten laden': 'Load the remaining {n} messages',

  // Aufräumen
  'Leere Sessions': 'Empty sessions',
  'Sessions ohne eine einzige Runde.': 'Sessions without a single turn.',
  'Ohne Nutzer-Prompt': 'Without user prompt',
  'Sessions, in denen nie du geschrieben hast — auch automatische Läufe (Ziele, Zeitpläne).':
    'Sessions you never wrote in — including automatic runs (goals, schedules).',
  'Alt & ungetaggt': 'Old & untagged',
  'Älter als die gewählte Zahl Tage und ohne Tag.':
    'Older than the chosen days and without a tag.',
  'Große alte Logs': 'Large old logs',
  'Größer als die gewählte Zahl MB und älter als die Zahl Tage.':
    'Larger than the chosen MB and older than the chosen days.',
  'keine Runden': 'no turns',
  'nie benutzt': 'never used',
  'älter als {n} Tage · ohne Tag': 'older than {n} days · untagged',
  '{size} · älter als {n} Tage': '{size} · older than {n} days',
  '{reason} · zuletzt {when}': '{reason} · last active {when}',
  'älter als': 'older than',
  'älter als ': 'older than ',
  'Tage': 'days',
  'größer als': 'larger than',
  'größer als ': 'larger than ',
  'Keine Kandidaten für dieses Kriterium.': 'No candidates for this criterion.',
  '{n} Kandidaten · {size} gesamt · {m} gewählt ({size2})':
    '{n} candidates · {size} total · {m} selected ({size2})',
  '… und ': '… and ',
  'In den Papierkorb': 'Move to trash',
  'In den Papierkorb ({n})': 'Move to trash ({n})',
  'In den Papierkorb verschoben.': 'Moved to trash.',
  'Der Papierkorb ist leer.': 'The trash is empty.',
  'Wiederhergestellt.': 'Restored.',
  'Endgültig gelöscht · {size} freigegeben.': 'Permanently deleted · {size} freed.',
  'Vernichtet · {size} freigegeben.': 'Destroyed · {size} freed.',
  'Erst einen Tag ins Feld schreiben.': 'Type a tag into the field first.',

  // Dialoge
  'Zum Bestätigen <code>{token}</code> eingeben': 'Type <code>{token}</code> to confirm',
  '{n} Sessions löschen?': 'Delete {n} sessions?',
  'Session löschen?': 'Delete session?',
  '{names} wandern in den Papierkorb. Zurückholen ist jederzeit möglich.':
    '{names} will be moved to the trash. You can restore them at any time.',
  '{names} wandert in den Papierkorb. Zurückholen ist jederzeit möglich.':
    '{names} will be moved to the trash. You can restore it at any time.',
  ' {n} Untersitzung(en) bleiben erhalten und müssen separat gelöscht werden.':
    ' {n} child session(s) remain and must be deleted separately.',
  'Session ist im Speicher geladen': 'Session is loaded in memory',
  'Harness hält diese Session(s) noch im Betrieb, deshalb wurden die Dateien nicht angefasst. Sie werden jetzt geschlossen und anschließend gelöscht — auch eine abgebrochene Runde wird dabei beendet. Ein laufender Auftrag in dieser Session wird also abgeschnitten.':
    'The harness still has this session (or these sessions) in memory, so the files were left untouched. They will now be closed and then deleted — an interrupted turn is stopped as well. A running task in this session is therefore cut off.',
  '{n} Sessions vernichten?': 'Destroy {n} sessions?',
  'Session vernichten?': 'Destroy session?',
  '{names} — Log, Sperrdatei und Projektions-Cache werden sofort und unwiderruflich entfernt. Kein Papierkorb, keine Wiederherstellung.':
    '{names} — log, lock file and projection cache are removed immediately and irreversibly. No trash, no recovery.',
  '„{title}“ wird mit allen Dateien aus dem Papierkorb entfernt. Danach ist nichts mehr wiederherstellbar.':
    '"{title}" will be removed from the trash with all its files. After that nothing can be restored.',
  'Ohne Papierkorb: Dateien sofort und unwiderruflich entfernen':
    'Without trash: remove files immediately and irreversibly',
  'Rohmaterial für eine neue Unterhaltung: letzte Anfragen, offene ToDos, Kontext':
    'Raw material for a new conversation: recent requests, open TODOs, context',
  'Lesefassung als HTML herunterladen — im Browser geöffnet funktioniert dort Strg+F':
    'Download a reading version as HTML — Ctrl+F works there in the browser',
  'Markdown-Transkript herunterladen — folgt dem Umschalter „Nur Unterhaltung"':
    'Download a Markdown transcript — follows the "Conversation only" switch',
  'Nur deine Anfragen und die Antworten zeigen — ohne Systemkontext, Skills und Werkzeugausgaben':
    'Show only your requests and the answers — without system context, skills and tool output',
  'Session im Harness öffnen und dort weiterarbeiten':
    'Open the session in the harness and continue there',
  'Gelöschte Sessions bleiben hier, bis sie endgültig entfernt werden.':
    'Deleted sessions stay here until they are permanently removed.',
  'Kandidaten zum Aussortieren — nichts wird gelöscht, bis du es bestätigst.':
    'Candidates for cleanup — nothing is deleted until you confirm.',
  'Alle wählen': 'Select all',
  'Keine': 'None',
  'Abbrechen': 'Cancel',
  'Tag + ↵': 'Tag + ↵',
  'Tag setzen': 'Add tag',
  'Tag löschen': 'Remove tag',
  'Details': 'Details',

  // Such-Tab (rechte Seitenleiste)
  'Sitzungssuche': 'Session search',
  'Suchbegriffe im Inhalt aller Sessions finden': 'Find search terms in all session content',
  'Im Inhalt aller Sessions suchen und Treffer öffnen':
    'Search all session content and open hits',
  'Im Inhalt aller Sessions suchen …': 'Search all session content …',
  'diese Session': 'this session',
  'diese Session (unbekannt)': 'this session (unknown)',
  'alle Sessions': 'all sessions',
  '‹ zurück': '‹ back',
  'vor ›': 'next ›',
  'im Verlauf': 'in transcript',
  'lade Fenster …': 'loading window …',
  'Diese Session ist bereits geöffnet.': 'This session is already open.',
  'Session öffnen': 'Open session',
  'Mindestens zwei Zeichen eingeben.': 'Enter at least two characters.',
  'Keine Treffer.': 'No hits.',
  'suche …': 'searching …',
  '{n} von Platte': '{n} from disk',
  '{n} aus dem Cache': '{n} from cache',
  '{n} über die App': '{n} via the app',
  'kein Zugriff': 'no access',
  '{n} Sessions übersprungen (zu groß oder gesperrt)':
    '{n} sessions skipped (too large or locked)',
}

let current = null

/** Sprache aus Systemeinstellung oder gespeicherter Wahl. */
export function detectLang() {
  if (current !== null) return current
  try {
    const stored = localStorage.getItem('dsh.sessionManager.lang')
    if (stored === 'de' || stored === 'en') {
      current = stored
      return current
    }
  } catch {
    /* Speichern ist Komfort */
  }
  const system = String(navigator.language ?? 'de').toLowerCase()
  current = system.startsWith('de') ? 'de' : 'en'
  return current
}

export function setLang(lang) {
  current = lang === 'de' ? 'de' : 'en'
  try {
    localStorage.setItem('dsh.sessionManager.lang', current)
  } catch {
    /* Speichern ist Komfort */
  }
  return current
}

export function getLang() {
  return detectLang()
}

/** Intl-Locale passend zur Oberflächensprache (Zahlen, Datum). */
export function locale() {
  return detectLang() === 'de' ? 'de-DE' : 'en-GB'
}

/**
 * Übersetzt einen deutschen Text. Unbekannte Texte bleiben deutsch.
 * Platzhalter `{name}` werden ersetzt, wenn `params` übergeben wird.
 */
export function t(text, params) {
  const lang = detectLang()
  let out = lang === 'de' ? text : (DE[text] ?? text)
  if (params !== undefined) {
    out = out.replace(/\{(\w+)\}/g, (match, key) => (key in params ? String(params[key]) : match))
  }
  return out
}

/** Alle bekannten Schlüssel — für Tests und Vollständigkeitsprüfung. */
export function translationKeys() {
  return Object.keys(DE)
}

export { DE }
