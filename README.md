# Session Plugin

_English · [Deutsch](README.de.md)_

_Technical name: `dsh-session-manager` — client and host part of a harness plugin._

Session management for DeepSeek Harness. An icon in the sidebar opens a separate
panel: search, filter, tag, rename, pin, archive, read and export all sessions.
In addition, a **session search** is available as a tab in the right sidebar of
the chat window. The interface is available in **German and English**: the
language is taken from the browser on first start and can be switched with the
`DE · EN` button in the toolbar. The choice is stored per browser.

## Screenshots

**Overview** — session list with filters, badges (PIN, OPEN, COMPACTED) and the trash:

![Session manager overview](docs/screenshots/overview.png)

**Detail view** — metadata, context usage, compaction, turn index and search in the transcript:

![Detail view](docs/screenshots/drawer.png)

**Search in the right sidebar** — search this session or all sessions, with a reading window:

![Search tab](docs/screenshots/search.png)


## Prerequisites

- **DeepSeek Harness** (dsh) with the profile `desktop`; the plugin consists of a
  host part and a client part and is included via `package.json` → `dsh.bundle.patch`.
- **Node.js ≥ 20** (only needed for the tests).
- **`zstd`** (command line) for the local full-text search. If it is missing, the
  plugin searches via the app service `sessionQuery` — slower, but functional.
- Linux; the paths follow `$DSH_HOME` (default: `~/.dsh`).

## Installation

```bash
git clone https://github.com/ChartaTheory/dsh-session-manager.git \
  ~/.dsh/plugins/dsh-session-manager
```

Then add the plugin to the profile (example `~/.dsh/profiles/desktop/cordis.patch.yml`):

```yaml
- insert:
    - id: session-manager
      name: dsh-session-manager
```

Then restart the harness. The client part reloads automatically when the panel is
opened; changes to `lib/index.js` or `lib/sessions.js` require a restart.

## Tests

```bash
node test/smoke.mjs && node test/client-smoke.mjs \
  && node test/apply-smoke.mjs && node test/delete-smoke.mjs
```

All tests build their fixtures themselves in a temporary directory and need **no**
real sessions. `delete-smoke.mjs` deletes only there.

## Features

### List

- **List** of all sessions with title, project, last activity, tokens and turns.
- **Search** across title, tags, notes and project — immediately while typing.
- **Full-text search** in the content of the sessions (opt-in) with a hit count
  per session and sorting by hits. **Read locally**: `lib/log-source.js` unpacks
  the log with `zstd -dc` and keeps it in memory (cache keyed by mtime and size);
  the search then runs in Node. No detour through the app, no validation of the
  entire transcript per request. Measured: 560 ms cold for an 11 MB session,
  afterwards 0 ms; one search takes 20–50 ms. If `zstd` or the file is missing,
  the search falls back to `sessionQuery.filterEvents`.
- **Warm-up**: 4 s after start the host reads the 40 most recently used sessions
  in the background (120 ms pause in between, cap 200 MB of plain text; measured
  109 MB for 40 sessions, ~1.9 s of compute time). This makes the first search
  across "all sessions" fast right away. Can be switched off with
  `DSH_SESSION_MANAGER_WARMUP=0`; progress appears as `warmup: start/fertig` in
  the probe log.
- **Filters** by status (active, pinned, archived, open, with goal, with tag),
  time range, project and tag.
- **KOMPR marker** on sessions whose context has already been compacted; the
  tooltip names the turn, the number of turns replaced by it and the size of the
  summary.
- **Tags and notes** per session, freely assignable, including bulk editing.
- **Pinning / archiving** via the official workspace registry.
- **Renaming** via the title service (live) or a write handle (cold).

### Detail view (drawer)

The drawer slides in from the right when a row is clicked. Its width can be
**dragged at the left edge** (360 px up to 92 % of the window width) and is
remembered in `localStorage`. On the automatic refresh (60 s) the drawer is
rebuilt; the **scroll position is preserved** in the process — unless the session
changes. The same applies to the hit list of the full-text search: it is rebuilt
when paging further, but keeps its position and brings the active row into view.

- **Metadata**: project, path, ID, times, turns/steps, tokens, log size, model,
  preset, state.
- **Context**: used tokens against the context window, in percent. The source is
  `contextPressure` and `contextBreakdown` of the projection.
- **Compaction**: turn of the last cut, the number of turns it replaced, the size
  of the summary; in the tooltip the beginning of the summary.
- **Turn index**: list of all turns with a filter field. Matches are marked in
  yellow — in the prompt, in the turn number, or as a second line
  "↳ Antwort: …" when the word appears only in the answer. A click jumps to the
  turn; if it lies outside the loaded transcript, the window is reloaded via
  `/around` and shown framed above the transcript.
- **Search in the transcript**: full-text search across *all* messages of the
  session — your own questions, the answers and tool output. Hit list with turn,
  origin and a snippet around the find; "‹ vorheriger / nächster ›" pages
  through, a click loads the window via `/around` and marks the search word.
- **Transcript page by page with one click**: the drawer loads 240 messages and
  offers "Restliche N Nachrichten laden (240 von 4123)" at the top. One click
  fetches the entire remainder — internally in pages of 1000, collected and
  rendered only at the end, so that only one rebuild takes place. The pages come
  from `GET /transcript` and are built from the local log; a jump via the turn
  index or the full-text search loads the matching page instead of reporting
  "außerhalb des geladenen Verlaufs".
- **Transcript as a chronicle**, with more than 240 messages plus the note
  "Hier stehen nur die letzten 240 Nachrichten. Für den vollen Verlauf bitte
  exportieren" — the exports contain everything: timestamps in a narrow column on
  the left (today only the time, otherwise date and time), content on the right,
  separators instead of cards. Only the label of the user contributions is blue —
  the coloured side bar is dropped. Reloaded finds (`/around`) keep their card
  form.
- **Transcript**: pure tool turns are **bundled into one row**
  ("6 Werkzeugaufrufe · bash, read") instead of one card per call — six cards
  with "(keine Textausgabe)" were the most frequent reason for the restless
  impression.
- **Toggle "Nur Unterhaltung"**: hides system context, skill catalog, working
  instructions and tool output, so that only your requests and the answers remain;
  tool-only turns are dropped entirely. The choice is remembered in
  `localStorage` and also applies to the HTML reading version (`/read?clean=1`)
  and the Markdown export (`/export?format=md&clean=1`).
- **Hits in the content**, **tags**, **note**.
- **Open**: takes the session over into the main window (`postMessage` → the
  client calls `uiWorkspace.openSession`). Jumps to the end of the session — the
  public API knows no position parameter.
- **Export without ballast**: messages without text and the bullet list of the
  tools are dropped — in the filtered export additionally all tool output. Tool
  turns no longer appear as "(keine Textausgabe)".
- **Export**: Markdown, JSONL and an **HTML reading version for the browser**
  (`/read`). The reading version bypasses the intercepted browser search of the
  document viewer: download the file, open it in the browser, press `Strg+F`
  there.
- **Briefing** (`/briefing`): raw material for a new conversation as a Markdown
  download. Content: session, period, number of turns, compactions, a **scope
  statement** ("Runden 468–507 von 507"), a keyword list of the **earlier turns
  (every tenth)** and the last 40 requests with turn number **and one truncated
  answer line each** (without them the model had to reconstruct decisions from
  files), open ToDos from the projection, **all active reminders** from
  `storages/schedule.json` including their scope ("diese Session", "andere
  Session …", "global") and the **ten most frequent paths mentioned in tool
  calls** (marked as a heuristic). Truncated texts carry `[gekürzt]` so that they
  are not mistaken for an aborted turn. In addition an **instruction to the
  model** (what was it about last, which decisions, what is open — with the
  instruction to ask where the material is not sufficient). The ToDo section
  deliberately does not claim completeness: "in der Projektion keine offenen
  ToDos" does not mean "none". The instruction additionally contains the hint
  that status statements from projections can be outdated and have to be
  cross-checked.
  Deliberately raw material:
  the compaction into prose is done by the model in the new session. The file
  name contains the session title and the date (`briefing — <title> — <YYYY-MM-DD>.md`)
  so that several briefings can be told apart.

### Session search in the right sidebar

A tab type `session-manager-search`, reachable via the **guide card
"Sitzungssuche"** when the right sidebar is empty.

- Toggle **"diese Session" / "alle Sessions"**; the default is the current one.
- Hits with session title, sequence and a snippet **around the find**, the search
  word highlighted in colour.
- Whole-word hits come before partial hits; identical snippets are merged.
- **"Session öffnen"** in the reading window switches to the main window. The call
  has to run delayed by one tick (`setTimeout(…, 0)`): from the click handler of
  the session view, `uiWorkspace.openSession()` runs without error but has no
  effect. From the panel it works without the delay as well.
- **"Nur Unterhaltung"** hides tool output and injected blocks — in the hit list
  and in the reading window. The same setting as in the sessions panel (shared
  `localStorage` key).
- A click on a hit opens a **reading window**: 40 messages before and after, the
  find highlighted, the search word marked. With "‹ zurück" and "vor ›" you page
  through the transcript by 40 messages each — without leaving the session.
  "Session öffnen" switches to the main window.
- The search state survives the re-mounting of the sidebar (session change, tab
  dispatch).

## Origin of the messages

`user/message` events carry a `source` field. Only `kind: "user"` is a real input;
`runtime-context`, `time-context`, `skill-catalog`, `agent-instructions`,
`model-selection`, `compact-checkpoint`, `schedule`, `tool-jobs` and
`user-approval` are **injected blocks** or events of the harness. In the
transcript they are labelled "Systemkontext", "Zeitkontext", "Skill-Katalog",
"Arbeitsanweisungen", "Modellwechsel", "Verdichtung", "Erinnerung",
"Hintergrundjobs" and "Freigabe" and do **not** count as user requests — neither
in the turn index nor in the briefing. Unknown origins are shown with their raw
value, not as "Nutzer". Before, they appeared as "Nutzer", which invented requests
that nobody had made.

## Where the data comes from

| Source | Use |
|---|---|
| `$DSH_HOME/sessions/**` (directly) | full-text search via `lib/log-source.js`, unpacked with `zstd -dc` |
| `ctx.sessionQuery` | session list, event logs, fallback for the full-text search |
| `$DSH_HOME/storages/session_projcache` | title, tokens, counters, goals, `contextPressure`, `contextBreakdown`, `turnOutline` |
| `$DSH_HOME/sessions/**` | file size, modification time, mtime key for caches |
| `ctx.workspaceRegistry` | projects, pin and archive status |
| `$DSH_HOME/storages/session-manager.json` | own tags and notes (sidecar) |

The projection cache also contains **foreign entries** (e.g. `pr-…` from the
paper reader). These are no sessions, have no log and cannot be deleted — they are
neither listed nor accepted; an attempt to delete such an identifier now reports
this explicitly instead of silently disappearing.

The sidecar is the only file of its own. It is written atomically (temporary file
+ `rename`) and contains exclusively tags and notes.

Two caches in the process, both invalidated via the mtime of the session log:

- **Compaction scan** (`/compactions`) – which sessions were compacted.
- **Turn index** (`/turns`) – built from the real log, not from the 50/120
  character snippets of the projection. This is necessary because `turnOutline`
  stores only mini previews and a filter on it practically finds nothing.

## Routes

Everything under `/api/session-manager`:

| Route | Purpose |
|---|---|
| `GET /app` | the interface (HTML/JS/CSS) |
| `GET /i18n.js` | the panel's translation module (ES module) |
| `GET /i18n.json` | the same table as JSON, for the search tab |
| `GET /state` | sessions, projects, tags |
| `GET /session?id=…` | compacted transcript (last 240 messages) |
| `GET /transcript?id=…[&limit=240][&before=seq][&around=seq][&span=60]` | transcript page by page or as a window around a position |
| `GET /turns?id=…` | turn index from the log, with mtime cache |
| `GET /find?id=…&q=…` | full-text search across all events, up to 200 hits |
| `GET /briefing?id=…` | briefing raw material as a Markdown download |
| `GET /around?id=…&seq=…` | six messages around a find, also outside the last 240 |
| `GET /compactions` | compaction markers for the list |
| `GET /read?id=…[&download=1][&clean=1]` | HTML reading version; `clean=1` = only conversation |
| `GET /export?id=…&format=md\|jsonl[&clean=1]` | download; `clean=1` = only conversation (Markdown only) |
| `POST /probe` | diagnostic lines to `$DSH_HOME/session-manager-probe.log` |
| `POST /rename`, `/pin`, `/archive`, `/tags`, `/tags/bulk`, `/note`, `/search` | actions |

Only same-origin calls are answered (origin / `Sec-Fetch-Site` check); the server
anyway listens only on loopback.

**Important for browser access:** the harness web server requires an
address-bound cookie. An external browser does not get one and receives `401`.
Therefore `/read` serves the reading version as a **download**, which is then
opened via `file://`.

## Client part: four Cordis rules

The client part is a browser extension and runs in the harness window. Three
things have cost time there and apply to every client plugin:

1. **No property access on undeclared services.** `ctx.sidebarRightTabs` throws
   `cannot get property "…" without inject` and thereby takes down the web boot —
   the whole program no longer starts. Always read optional services via
   `ctx.get('…')`, wait for late services via `ctx.inject(['…'], (child) => …)`.
2. **A tab type needs an entry point.** `sidebarRightTabs.register({ id, kind,
   priority, title })` registers the type, but without `guide: [{ id, order, title,
   description }]` it does not appear anywhere in the interface.
3. **`window.prompt`, `confirm` and `alert` do not exist in Electron.** The call
   silently returns `null` — a button appears "dead", without an error message.
   The panel therefore uses its own modal (`askText`, `openConfirm`).
4. **Errors must not take down the start.** Every step in `apply()` sits in its
   own `try/catch` and writes errors to `/probe`. A broken client plugin should
   lose its tab, not the program.

The tab body is registered under `sidebar.right.pane.tab` with `key = tab ID`, the
guide card under `sidebar.right.tab.guide.entry` with the same key.

## What the plugin writes — and what it does not

- **Writes** tags/notes (sidecar), pin/archive status (registry) and, when
  renaming, exactly one `session/title` event via the persistence handle. In
  addition, diagnostic lines to `$DSH_HOME/session-manager-probe.log`.
- **Deletes** nothing permanently unless you confirm it: a session moves together
  with its projection cache to `$DSH_HOME/session-trash/` and can be recovered
  from there. If the harness still holds the session in memory, it is closed
  beforehand after a confirmation (`sessions.drop`). An open turn deliberately no
  longer blocks: after an abort, `openTurnStartSeq` often remains in the
  projection without anything still running — the state is written to the probe
  log before closing. "Endgültig" deletes the trash entry — and with it the files
  contained in it. "Vernichten" deletes immediately in place, without the detour,
  and then checks that the path has really disappeared.
- **Does not write** into `.zstd` logs and does not touch foreign files.
- Renaming an **open** session runs via `ctx.sessionTitle`; a **closed** session is
  briefly opened exclusively (`open(id, 'write')`), the event appended, flushed and
  closed again. If the session is currently held by another instance, the
  interface reports this instead of waiting.

## Applying changes

The plugin is located at `~/.dsh/plugins/dsh-session-manager` and is entered in the
profile `desktop` (`dependencies` + `dsh.profile.bundles`), with a symlink in
`~/.dsh/profiles/desktop/node_modules`.

After changes: client parts (`lib/app/*`, `lib/client.js`) reload the next time the
panel is opened; **host changes** (`lib/index.js`, `lib/sessions.js`) require a
restart of the harness. A `404` in the panel almost always means: the host is
still running with the old state.

```bash
cp -a <source> ~/.dsh/plugins/dsh-session-manager
```

## Limits

- **No jump to a position in the main window (chat).** `uiWorkspace.openSession(id)`
  only knows the session; the mechanics exist internally (`loadThrough(seq)`), but
  are not exposed. Jumps therefore happen inside the plugin's own interface: in the
  session manager (turn index, search) and in the reader window of the right
  sidebar. An upstream wish would be `openSession(id, { seq })`.
- **From a click handler inside the session view**, `openSession()` only takes
  effect one tick later (`setTimeout(…, 0)`); from the panel it works directly.
- **The turn filter sees 400 characters** per prompt/answer. If a word sits deeper,
  the full-text search finds it (complete event text).
- **Full-text search in the transcript (panel)** returns at most 200 hits and reads
  the whole log for it — the first call takes a moment on very large sessions,
  afterwards it is cached.
- **Search in the sidebar** checks up to 60 sessions, at most **200 hits per
  session and 1000 in total**. Multi-word searches require the words to be
  directly adjacent.
- **While a session is running**, new messages appear in the loaded transcript
  only after reopening or after loading another page.

## Known pitfall: cookie jar of the desktop

The desktop client sets one address-bound `dsh-auth-*` cookie per start
(host + port). Every restart on a new port adds another one; after many starts the
welcome handshake fails with `Web authentication failed` and the start aborts.

Cleaning up (the harness must be stopped):

```bash
# 1. Back up the database first — Chromium must not be running.
cp -a "$HOME/.config/@deepseek-ai/dsh-desktop/Cookies" \
      "$HOME/.config/@deepseek-ai/dsh-desktop/Cookies.bak-$(date +%Y%m%d-%H%M%S)"

# 2. Remove only the stale address-bound cookies of the desktop.
sqlite3 "$HOME/.config/@deepseek-ai/dsh-desktop/Cookies" \
  "DELETE FROM cookies WHERE host_key='127.0.0.1' AND name LIKE 'dsh-auth-%'; VACUUM;"
```

This is environment maintenance, not part of the plugin, and no cleanup script
ships with it. `sqlite3` must be installed.

## Verification

```bash
node test/smoke.mjs         # host handlers against the real projection cache
node test/client-smoke.mjs  # client bundle without a browser: slots, tab type, listeners
node test/apply-smoke.mjs   # the route is registered
node test/delete-smoke.mjs  # deletion on a copy in the temp home
```

The tests run against real session artifacts, but with faked write services; they
write only into a temporary directory.
