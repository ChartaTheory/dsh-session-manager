# Changelog

_English · [Deutsch](CHANGELOG.de.md)_

## 0.3.0 — 2026-12-12

### Language
- Interface available in **German and English**: `DE · EN` in the toolbar, default
  from the browser language, choice stored under `dsh.sessionManager.lang`.
- More than 250 strings translated, including placeholders as well as date and
  number formatting (`Intl` follows the selected language).
- Panel and search tab share the language. The tab fetches the table via
  `GET /i18n.json` and re-renders when the language changes.
- Static text in `index.html` uses `data-i18n` attributes and is re-applied on
  every switch.
- The smoke test verifies that every used key exists and that the placeholders
  match in both languages.


## 0.2.0 — 2026-12-12

### Search
- Full-text search reads the session logs **locally** (`zstd -dc` + JSON parse)
  instead of via the app service: 15–250 ms instead of seconds, without
  validating the entire transcript.
- Warm-up: 4 s after start, the 40 most recently used sessions are read into
  memory (can be disabled with `DSH_SESSION_MANAGER_WARMUP=0`).
- Hits per session raised from 8 to 200, total to 1000.
- Shows the source of each search: "from disk", "from cache", "via the app".

### Transcript
- The transcript can be loaded completely page by page with **one click**
  (`GET /transcript`).
- Jump to any position in the session, even far outside the loaded pages.
- Chronicle layout: timestamp in a fixed column on the left, separators instead
  of cards.
- "Conversation only" also in the search tab, shared with the panel.
- Scroll position survives the 60-second refresh.

### Reading window (right sidebar)
- A hit opens 40 messages before and after it, with the search term highlighted.
- "‹ back" / "next ›" page through the transcript in steps of 40 messages.
- "Open session" switches to the main window (the call is delayed by one tick,
  otherwise the app swallows it in the click handler of the session view).

### Export
- Exports contain the **full** texts (previously truncated to 4000/3000/600
  characters).
- Filtered export without empty assistant blocks and without tool bullet lists.

### Fixed
- False alarm "container #turn-list missing" for sessions without turns.
- Empty transcripts are logged (`session-leer`).

## 0.1.0
First version: list, filters, tags, pinning, archiving, renaming, deleting,
context load, compaction marker, briefing.
