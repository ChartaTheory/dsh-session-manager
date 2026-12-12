/**
 * dsh-session-manager — Host-Teil.
 *
 * Registriert eine Prefix-Route unter /api/session-manager und liefert dort
 * sowohl die eingebettete Oberfläche als auch deren JSON-API aus. Gelesen wird
 * über ctx.sessionQuery und den Projektions-Cache; geschrieben wird nur über
 * offizielle Wege (sessionTitle bzw. Persistenz-Handle, workspaceRegistry).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createSidecar, isSessionId, normalizeTags } from './store.js'
import { createTrash } from './trash.js'
import { findArtifact, readLocalSession } from './log-source.js'
import { DE as TRANSLATIONS } from './app/i18n.js'
import {
  buildState,
  listArtifacts,
  createProjectionReader,
  normalizeTitle,
  patchTitleCache,
  renderJsonl,
  renderMarkdown,
  renderReaderHtml,
  buildTurnIndex,
  buildBriefing,
  excerptAround,
  transcriptSlice,
  findInEvents,
  windowAround,
  summarizeSession,
  contextFromProjection,
} from './sessions.js'

export const name = 'dsh-session-manager'
export const inject = ['webServer']

const ROUTE = '/api/session-manager'

/**
 * Zählt aktive Erinnerungen je Session aus dem Speicher des Schedulers.
 * Fehlt die Datei oder ist sie unlesbar, gibt es keine Marken.
 */
async function reminderCounts(dshHome) {
  const zaehler = {}
  try {
    const roh = await fs.readFile(path.join(dshHome, 'storages', 'schedule.json'), 'utf8')
    const daten = JSON.parse(roh)
    const tabelle = daten?.tables?.tasks
    const liste = Array.isArray(tabelle) ? tabelle : Object.values(tabelle ?? {})
    for (const aufgabe of liste) {
      if (!aufgabe || aufgabe.status !== 'active') continue
      const ziel = aufgabe?.target?.sessionId
      if (typeof ziel !== 'string' || ziel === '') continue
      zaehler[ziel] = (zaehler[ziel] ?? 0) + 1
    }
  } catch {
    /* ohne Scheduler-Datei keine Marken */
  }
  return zaehler
}
const HERE = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url))
const APP_DIR = path.join(HERE, 'app')
const MAX_BODY_BYTES = 1 << 20
const MAX_SEARCH_IDS = 200
/** Treffer je Session in der Trefferliste — seit der lokalen Suche großzügig. */
const HITS_PER_SESSION = 200
/** Obergrenze über alle durchsuchten Sessions. */
const MAX_HITS = 1000

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}

function resolveDshHome() {
  const fromEnv = (process.env.DSH_HOME ?? '').trim()
  return fromEnv === '' ? path.join(os.homedir(), '.dsh') : fromEnv
}

function httpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Übernimmt die Fehlernamen der Session-Dienste auf HTTP-Status. */
function mapError(error) {
  if (error?.status !== undefined) return error
  const name = error?.name
  if (name === 'SessionAlreadyOwnedError' || name === 'SessionReadOnlyError') {
    return httpError(409, 'Diese Session wird gerade verwendet und kann jetzt nicht geändert werden.')
  }
  if (name === 'SessionPersistenceNotFoundError' || name === 'ApiSessionNotFound') {
    return httpError(404, 'Session nicht gefunden.')
  }
  if (name === 'SessionFormatUnsupportedError' || name === 'SessionPersistenceCorruptionError') {
    return httpError(422, `Session kann nicht gelesen werden: ${messageOf(error)}`)
  }
  if (name === 'WorkspaceActiveSessionError') {
    return httpError(409, 'In dieser Session läuft noch etwas. Bitte zuerst beenden.')
  }
  return httpError(500, messageOf(error))
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw httpError(413, 'Anfrage zu groß.')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw httpError(400, 'Ungültiges JSON.')
  }
}

function sendJson(res, status, value) {
  const text = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' })
  res.end(text)
}

/**
 * Ist dieser Schedule-Eintrag noch aktiv? Der Store persistiert nur die
 * Definition (id, kind, title, prompt, rrule, scheduledAt) — kein `status`,
 * kein `target`. Fehlender Status gilt deshalb als aktiv; ein Datum in der
 * Vergangenheit heißt abgelaufen (bei Wiederholungen steht dort der nächste
 * Termin, also immer in der Zukunft).
 */
function isActiveReminder(record) {
  if (!record) return false
  if (record.status === 'done' || record.status === 'inactive') return false
  return !record.scheduledAt || Date.parse(record.scheduledAt) > Date.now()
}

/** Aktive Erinnerungen als anzeigefertige Zeilen, für Briefing und Drawer. */
async function readReminders(dshHome, sessionId) {
  const raw = JSON.parse(
    await fs.readFile(path.join(dshHome, 'storages', 'schedule.json'), 'utf8'),
  )
  const tasks = raw?.tables?.tasks ?? {}
  return Object.values(tasks)
    .filter((entry) => entry?.target?.sessionId === sessionId)
    .map((entry) => entry?.record)
    .filter(isActiveReminder)
    .map((record) => {
      const target = record.target ?? {}
      const scope =
        target.sessionId === undefined
          ? ''
          : target.sessionId === sessionId
            ? 'diese Session'
            : `andere Session ${String(target.sessionId).slice(8, 16)}…`
      return {
        title: String(record.title ?? '(ohne Titel)'),
        when: String(record.scheduledAtLocal ?? record.scheduledAt ?? record.rrule ?? '').split('\n').pop(),
        scope,
        mine: target.sessionId === undefined || target.sessionId === sessionId,
      }
    })
}

/** Nur gleich-originige Aufrufe: schützt gegen DNS-Rebinding und fremde Seiten. */
function trusted(req) {
  const origin = req.headers.origin
  if (origin !== undefined) {
    try {
      if (new URL(origin).host !== req.headers.host) return false
    } catch {
      return false
    }
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  return true
}

async function serveFile(res, name) {
  const file = path.join(APP_DIR, name)
  let body
  try {
    body = await fs.readFile(file)
  } catch (error) {
    if (error.code === 'ENOENT') {
      sendText(res, 404, `Datei fehlt: ${name}`)
      return
    }
    throw error
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(name)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  })
  res.end(body)
}

/** Wie idsFrom, meldet aber verworfene Kennungen zurück statt sie zu verschlucken. */
function idsFromWithRejects(body, results) {
  const raw = Array.isArray(body?.ids) ? body.ids : []
  const valid = []
  for (const value of raw) {
    const id = String(value ?? '')
    if (isSessionId(id)) valid.push(id)
    else results.push({ id: id.slice(0, 40), ok: false, code: 'invalid', error: 'Keine gültige Session-ID — dieser Eintrag ist keine Session.' })
  }
  return valid
}

function idsFrom(body) {
  const list = Array.isArray(body?.ids) ? body.ids : []
  const ids = []
  for (const value of list) {
    if (isSessionId(value) && !ids.includes(value)) ids.push(value)
  }
  if (ids.length === 0) throw httpError(400, 'Keine gültigen Session-IDs übergeben.')
  return ids.slice(0, 500)
}

async function readEvents(ctx, id) {
  const query = ctx.get('sessionQuery')
  if (query === undefined || typeof query.readSession !== 'function') {
    throw httpError(501, 'Lesen von Sessions ist nicht verfügbar (sessionQuery fehlt).')
  }
  try {
    return await query.readSession(id)
  } catch (error) {
    throw mapError(error)
  }
}

/** Session umbenennen: live über den Titel-Dienst, sonst über ein Schreib-Handle. */
async function renameSession(ctx, dshHome, id, rawTitle) {
  const title = normalizeTitle(rawTitle)
  if (title === '') throw httpError(400, 'Der Titel darf nicht leer sein.')

  const sessions = ctx.get('sessions')
  const live = sessions?.get?.(id)
  const titles = ctx.get('sessionTitle')
  if (live !== undefined && typeof titles?.rename === 'function') {
    try {
      const snapshot = titles.rename(live, title)
      return { id, title: snapshot.title, mode: 'live' }
    } catch (error) {
      if (error?.name !== 'SessionTitleInvalidError') throw mapError(error)
      throw httpError(400, messageOf(error))
    }
  }

  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined || typeof persistence.open !== 'function') {
    throw httpError(501, 'Umbenennen ist nicht verfügbar (kein Persistenz-Dienst).')
  }
  let handle
  try {
    handle = await persistence.open(id, 'write')
  } catch (error) {
    throw mapError(error)
  }
  try {
    let seq
    if (typeof persistence.stat === 'function') {
      try {
        seq = Number((await persistence.stat(id))?.eventCount)
      } catch {
        seq = Number.NaN
      }
    }
    if (!Number.isInteger(seq) || seq < 0) {
      const read = await handle.read()
      seq = Array.isArray(read?.events) ? read.events.length : 0
    }
    const event = {
      type: 'session/title',
      seq,
      time: Date.now(),
      data: { title, messageSeqs: [], source: { kind: 'user' } },
    }
    await handle.append([event])
    await handle.flush()
    await patchTitleCache(dshHome, id, title, seq).catch(() => false)
    return { id, title, mode: 'cold', seq }
  } catch (error) {
    throw mapError(error)
  } finally {
    await handle.close().catch(() => undefined)
  }
}

async function setPinned(ctx, ids, value) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || typeof registry.pinSession !== 'function') {
    throw httpError(501, 'Pinnen ist nicht verfügbar (keine Workspace-Registry).')
  }
  const results = []
  for (const id of ids) {
    try {
      if (value) await registry.pinSession(id)
      else await registry.unpinSession(id)
      results.push({ id, ok: true })
    } catch (error) {
      results.push({ id, ok: false, error: messageOf(error) })
    }
  }
  return { results }
}

async function setArchived(ctx, ids, value) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || typeof registry.archiveSession !== 'function') {
    throw httpError(501, 'Archivieren ist nicht verfügbar (keine Workspace-Registry).')
  }
  const results = []
  for (const id of ids) {
    try {
      if (value) await registry.archiveSession(id)
      else await registry.unarchiveSession(id)
      results.push({ id, ok: true })
    } catch (error) {
      results.push({ id, ok: false, error: messageOf(error) })
    }
  }
  return { results }
}

/** Promise mit Zeitlimit; der Timer wird in jedem Fall aufgeräumt. */
function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(Symbol.for('session-manager/timeout')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Nimmt eine im Speicher geladene Session aus dem Betrieb, damit ihre Dateien
 * gelöscht werden dürfen. Nur auf ausdrückliche Anweisung (`closeIfOpen`) und
 * nur, wenn keine Runde offen ist.
 */
async function closeResident(ctx, deps, id, allow, sessions) {
  const live = sessions?.get?.(id)
  if (live === undefined) return { ok: true }
  if (allow !== true) {
    return { ok: false, code: 'open', error: 'Session ist im Speicher geladen — schließen und löschen?' }
  }
  // Eine offene Runde blockiert nicht mehr: nach einem Abbruch bleibt
  // `openTurnStartSeq` oft stehen, ohne dass noch etwas läuft. Die Entscheidung
  // wird protokolliert, damit sich der Zustand nachvollziehen lässt.
  try {
    const boundary = (await deps.readProjection(id))?.rows?.turnBoundary?.val
    if (boundary !== undefined && boundary !== null && boundary.openTurnStartSeq !== undefined && boundary.openTurnStartSeq !== null) {
      await fs
        .appendFile(
          path.join(deps.dshHome, 'session-manager-probe.log'),
          `[${new Date().toISOString()}] close-resident: ${id} offene Runde (seq ${boundary.openTurnStartSeq}) — wird trotzdem geschlossen\n`,
          'utf8',
        )
        .catch(() => undefined)
    }
  } catch {
    /* ohne Projektion wird trotzdem geschlossen */
  }
  if (typeof sessions.drop !== 'function') {
    return { ok: false, code: 'open', error: 'Session ist geladen und lässt sich nicht schließen.' }
  }
  try {
    await sessions.drop(id, live)
    await fs
      .appendFile(
        path.join(deps.dshHome, 'session-manager-probe.log'),
        `[${new Date().toISOString()}] close-resident: ${id} geschlossen\n`,
        'utf8',
      )
      .catch(() => undefined)
    return { ok: true, closed: true }
  } catch (error) {
    await fs
      .appendFile(
        path.join(deps.dshHome, 'session-manager-probe.log'),
        `[${new Date().toISOString()}] close-resident: ${id} Fehler ${messageOf(error)}\n`,
        'utf8',
      )
      .catch(() => undefined)
    return { ok: false, code: 'open', error: messageOf(error) }
  }
}

/** Zwischenspeicher für die vollständige Nachrichtenliste, entwertet über die mtime. */
const TRANSCRIPT_CACHE = new Map()

/** Zwischenspeicher für Rundenverzeichnisse, entwertet über die mtime des Logs. */
const TURN_INDEX_CACHE = new Map()

/** Zwischenspeicher für den Verdichtungs-Scan, entwertet über die mtime des Artefakts. */
const COMPACTION_MEMO = new Map()

/**
 * Liest für alle Session-Artefakte, ob und wo verdichtet wurde. Ergebnis wird pro
 * Session an der mtime festgemacht, damit nur geänderte Logs erneut gelesen werden.
 */
async function scanCompactions(ctx, deps) {
  const artifacts = await listArtifacts(path.join(deps.dshHome, 'sessions'))
  const entries = {}
  const skipped = []
  const queue = [...artifacts.entries()]
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (;;) {
      const item = queue.shift()
      if (item === undefined) return
      const [id, artifact] = item
      const memo = COMPACTION_MEMO.get(id)
      if (memo !== undefined && memo.mtimeMs === artifact.mtimeMs) {
        entries[id] = memo.value
        continue
      }
      try {
        const read = await withTimeout(readEvents(ctx, id), 15000)
        if (read === Symbol.for('session-manager/timeout')) {
          skipped.push({ id, reason: 'Zeitüberschreitung' })
          continue
        }
        const rows = summarizeSession(id, read?.events ?? []).compactions ?? []
        const last = rows[rows.length - 1]
        const value = {
          count: rows.length,
          lastTurn: last?.turn ?? null,
          replacedTurns: last?.replacedTurns ?? null,
          summaryTokens: last?.summaryTokens ?? 0,
          summaryChars: last?.summaryChars ?? 0,
          head: last?.head ?? '',
        }
        COMPACTION_MEMO.set(id, { mtimeMs: artifact.mtimeMs, value })
        entries[id] = value
      } catch (error) {
        skipped.push({ id, reason: messageOf(error) })
      }
    }
  })
  await Promise.all(workers)
  return { sessions: entries, skipped }
}


/** Literale Volltextsuche über die Logs der angefragten Sessions. */
async function searchSessions(ctx, deps, query, ids) {
  const text = String(query ?? '').trim()
  if (text.length < 2) return { query: text, hits: [], scanned: 0, skipped: [] }
  const service = ctx.get('sessionQuery')
  const targets = (ids.length > 0 ? ids : []).slice(0, MAX_SEARCH_IDS)
  if (targets.length === 0) throw httpError(400, 'Keine Sessions zum Durchsuchen übergeben.')

  const hits = []
  const counts = {}
  const skipped = []
  let scanned = 0
  const origin = { local: 0, api: 0 }
  const startedAt = Date.now()
  const queue = [...targets]
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (;;) {
      const id = queue.shift()
      if (id === undefined) return
      scanned += 1
      try {
        // Erster Weg: die Datei lokal lesen und im Speicher durchsuchen.
        // Kein App-Aufruf, kein Validieren des ganzen Logs, kein Timeout.
        const local = await readLocalSession(deps.dshHome, id).catch(() => undefined)
        if (local !== undefined) {
          if (local.cached) origin.cacheHit = (origin.cacheHit ?? 0) + 1
          else origin.local += 1
          const found = findInEvents(local.events, text, { limit: HITS_PER_SESSION * 3 })
          if (found.length > 0) counts[id] = found.length
          for (const hit of found.slice(0, HITS_PER_SESSION)) {
            hits.push({ id, type: hit.kind, ...hit })
            if (hits.length >= MAX_HITS) return
          }
          continue
        }

        // Rückfall: der Dienst der App, wenn die Datei fehlt oder zstd fehlt.
        if (service === undefined || typeof service.filterEvents !== 'function') {
          skipped.push({ id, reason: 'weder lokale Datei noch sessionQuery verfügbar' })
          continue
        }
        origin.api += 1
        const documents = await withTimeout(service.filterEvents(id, [{ kind: 'text', text }]), 8000)
        if (documents === Symbol.for('session-manager/timeout')) {
          skipped.push({ id, reason: 'Zeitüberschreitung' })
          continue
        }
        const matched = Array.isArray(documents) ? documents : []
        if (matched.length > 0) counts[id] = matched.length
        for (const document of matched.slice(0, HITS_PER_SESSION)) {
          const flat = String(document?.text ?? document?.preview ?? '').replace(/\s+/gu, ' ').trim()
          const excerpt = excerptAround(flat, text, 110)
          hits.push({
            id,
            seq: document?.seq ?? null,
            type: document?.type ?? null,
            time: document?.time ?? null,
            snippet: excerpt.text,
            match: [excerpt.start, excerpt.end],
            word: excerpt.word,
          })
          if (hits.length >= MAX_HITS) return
        }
      } catch (error) {
        skipped.push({ id, reason: messageOf(error) })
      }
    }
  })
  await Promise.all(workers)
  // Doppelte Ausschnitte (Werkzeugaufruf und sein Ergebnis tragen denselben Text)
  // zusammenfassen, ganze Wörter vor Teiltreffern sortieren.
  const seen = new Set()
  const unique = hits.filter((hit) => {
    const key = `${hit.id}:${hit.snippet}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  unique.sort((a, b) => Number(Boolean(b.word)) - Number(Boolean(a.word)))
  const ms = Date.now() - startedAt
  await fs
    .appendFile(
      path.join(deps.dshHome, 'session-manager-probe.log'),
      `[${new Date().toISOString()}] search: q=${text} lokal=${origin.local} cache=${origin.cacheHit ?? 0} api=${origin.api} hits=${unique.length} ms=${ms}\n`,
      'utf8',
    )
    .catch(() => undefined)
  return { query: text, hits: unique, counts, scanned, skipped, source: origin, ms }
}

export async function handleRequest(ctx, deps, req, res) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const pathname = url.pathname
  if (pathname !== ROUTE && !pathname.startsWith(`${ROUTE}/`)) {
    sendText(res, 404, 'Nicht gefunden.')
    return
  }
  if (!trusted(req)) {
    sendText(res, 403, 'Ungültige Herkunft.')
    return
  }
  const sub = pathname.slice(ROUTE.length)
  const method = req.method ?? 'GET'

  try {
    if (method === 'GET' || method === 'HEAD') {
      if (sub === '' || sub === '/') {
        res.writeHead(302, { location: `${ROUTE}/app` })
        res.end()
        return
      }
      if (sub === '/app' || sub === '/app/') {
        await serveFile(res, 'index.html')
        return
      }
      if (sub === '/app.js' || sub === '/app.css' || sub === '/i18n.js') {
        await serveFile(res, sub.slice(1))
        return
      }
      if (sub === '/i18n.json') {
        // Der Such-Tab lebt im Hauptfenster und kann das Panel-Modul nicht
        // importieren; er holt sich dieselbe Tabelle als JSON.
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-cache',
        })
        res.end(JSON.stringify(TRANSLATIONS))
        return
      }
      if (sub === '/health') {
        sendJson(res, 200, { ok: true, version: 1 })
        return
      }
      if (sub === '/state') {
        const state = await buildState(ctx, deps.dshHome, deps.sidecar, { readProjection: deps.readProjection })
        state.trash = await deps.trash.list()
        state.reminders = await reminderCounts(deps.dshHome)
        sendJson(res, 200, state)
        return
      }
      if (sub === '/trash') {
        sendJson(res, 200, { ok: true, entries: await deps.trash.list() })
        return
      }
      if (sub === '/session') {
        const id = url.searchParams.get('id') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const read = await readEvents(ctx, id)
        const summary = summarizeSession(id, read?.events ?? [])
        let projection
        try {
          projection = await deps.readProjection(id)
        } catch {
          projection = undefined
        }
        // Leere Verläufe sind der verdächtige Fall: einmal protokollieren,
        // damit sich „Inhalt war plötzlich weg" belegen lässt statt zu raten.
        if ((summary.messages ?? []).length === 0) {
          await fs
            .appendFile(
              path.join(deps.dshHome, 'session-manager-probe.log'),
              `[${new Date().toISOString()}] session-leer: ${id} events=${(read?.events ?? []).length} live=${read?.session ? 'ja' : 'nein'}\n`,
              'utf8',
            )
            .catch(() => undefined)
        }
        sendJson(res, 200, {
          ...summary,
          header: read?.session ?? null,
          inheritedEventCount: read?.inheritedEventCount ?? 0,
          context: contextFromProjection(projection),
        })
        return
      }
      if (sub === '/reminders') {
        const id = url.searchParams.get('id') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        let items = []
        try {
          items = await readReminders(deps.dshHome, id)
        } catch {
          items = []
        }
        sendJson(res, 200, { items })
        return
      }
      if (sub === '/briefing') {
        const id = url.searchParams.get('id') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const read = await readEvents(ctx, id)
        const projection = await deps.readProjection(id).catch(() => undefined)
        let schedule
        try {
          const raw = JSON.parse(
            await fs.readFile(path.join(deps.dshHome, 'storages', 'schedule.json'), 'utf8'),
          )
          const tasks = raw?.tables?.tasks ?? {}
          schedule = Object.values(tasks)
            .filter((entry) => entry?.target?.sessionId === id)
            .map((entry) => entry?.record)
            .filter(isActiveReminder)
            .map((record) => {
              const target = record.target ?? {}
              const scope =
                target.sessionId === undefined
                  ? ''
                  : target.sessionId === id
                    ? 'diese Session'
                    : `andere Session ${String(target.sessionId).slice(8, 16)}…`
              return {
                title: String(record.title ?? '(ohne Titel)'),
                when: String(record.scheduledAtLocal ?? record.scheduledAt ?? record.rrule ?? '').split('\n').pop(),
                scope,
              }
            })
        } catch {
          schedule = undefined
        }
        const body = buildBriefing(id, read?.events ?? [], { projection, schedule })
        const rawTitle = (read?.events ?? []).find(
          (event) => event && event.type === 'session/title' && typeof event.data?.title === 'string',
        )?.data.title
        const stamp = new Date().toISOString().slice(0, 10)
        const readable = String(rawTitle ?? 'session')
          .replace(/[\\/:*?"<>|]/gu, ' ')
          .replace(/\s+/gu, ' ')
          .trim()
          .slice(0, 70)
        const asciiName = `briefing-${id.slice(8, 16)}-${stamp}.md`
        res.writeHead(200, {
          'content-type': 'text/markdown; charset=utf-8',
          'content-disposition':
            `attachment; filename="${asciiName}"; ` +
            `filename*=UTF-8''${encodeURIComponent(`briefing — ${readable} — ${stamp}.md`)}`,
          'cache-control': 'no-store',
        })
        res.end(body)
        return
      }
      if (sub === '/find') {
        const id = url.searchParams.get('id') ?? ''
        const q = url.searchParams.get('q') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        if (String(q).trim().length < 2) {
          sendJson(res, 200, { id, q, hits: [] })
          return
        }
        const read = await readEvents(ctx, id)
        const hits = findInEvents(read?.events ?? [], q)
        sendJson(res, 200, { id, q, hits })
        return
      }
      if (sub === '/transcript') {
        const id = url.searchParams.get('id') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const artifact = await findArtifact(deps.dshHome, id)
        const cached = TRANSCRIPT_CACHE.get(id)
        let messages
        if (artifact !== undefined && cached !== undefined && cached.mtimeMs === artifact.mtimeMs) {
          messages = cached.messages
        } else {
          const read = await readEvents(ctx, id)
          messages = summarizeSession(id, read?.events ?? [], { messageLimit: Number.MAX_SAFE_INTEGER }).messages
          if (artifact !== undefined) TRANSCRIPT_CACHE.set(id, { mtimeMs: artifact.mtimeMs, messages })
        }
        // Nur auswerten, was wirklich im Aufruf steht: `Number(null)` ist 0 und
        // damit "finite" — das hätte die Seite bei Sequenz 0 abgeschnitten.
        const readNumber = (name) => {
          const raw = url.searchParams.get(name)
          if (raw === null || raw.trim() === '') return undefined
          const value = Number(raw)
          return Number.isFinite(value) ? value : undefined
        }
        const before = readNumber('before')
        const around = readNumber('around')
        const limit = readNumber('limit')
        const span = readNumber('span')
        const startedAt = Date.now()
        const page = transcriptSlice(messages, {
          before,
          around,
          limit: limit ?? 240,
          span: span ?? 60,
        })
        await fs
          .appendFile(
            path.join(deps.dshHome, 'session-manager-probe.log'),
            `[${new Date().toISOString()}] transcript: id=${id.slice(8, 16)} total=${messages.length} ` +
              `page=${page.messages.length} before=${before ?? '-'} ` +
              `around=${around ?? '-'} ms=${Date.now() - startedAt} ` +
              `cache=${cached !== undefined && artifact !== undefined && cached.mtimeMs === artifact.mtimeMs ? 'hit' : 'miss'}\n`,
            'utf8',
          )
          .catch(() => undefined)
        sendJson(res, 200, { id, total: messages.length, ...page })
        return
      }
      if (sub === '/turns') {
        const id = url.searchParams.get('id') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const artifacts = await listArtifacts(path.join(deps.dshHome, 'sessions'))
        const artifact = artifacts.get(id)
        const cached = TURN_INDEX_CACHE.get(id)
        if (artifact !== undefined && cached !== undefined && cached.mtimeMs === artifact.mtimeMs) {
          sendJson(res, 200, { id, turns: cached.turns, source: 'cache' })
          return
        }
        let turns = []
        let source = 'projection'
        try {
          const read = await withTimeout(readEvents(ctx, id), 20000)
          if (read !== Symbol.for('session-manager/timeout')) {
            turns = buildTurnIndex(read?.events ?? [])
            source = 'log'
          }
        } catch {
          turns = []
        }
        if (turns.length === 0) {
          const projection = await deps.readProjection(id)
          const outline = projection?.rows?.turnOutline?.val ?? {}
          turns = Array.isArray(outline.turns) ? outline.turns : []
        }
        if (artifact !== undefined) TURN_INDEX_CACHE.set(id, { mtimeMs: artifact.mtimeMs, turns })
        sendJson(res, 200, { id, turns, source })
        return
      }
      if (sub === '/read') {
        const id = url.searchParams.get('id') ?? ''
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const read = await readEvents(ctx, id)
        const header = read?.session ?? {}
        const clean = url.searchParams.get('clean') === '1'
        const full = url.searchParams.get('full') !== '0'
        const body = renderReaderHtml(id, read?.events ?? [], { title: header.title, clean, full })
        const download = url.searchParams.get('download') === '1'
        const headers = {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        }
        if (download) {
          headers['content-disposition'] = `attachment; filename="session-${id.slice(8, 16)}-lesefassung.html"`
        }
        res.writeHead(200, headers)
        res.end(body)
        return
      }
      if (sub === '/around') {
        const id = url.searchParams.get('id') ?? ''
        const seq = Number(url.searchParams.get('seq'))
        if (!isSessionId(id) || !Number.isFinite(seq)) throw httpError(400, 'Ungültige Anfrage.')
        const read = await readEvents(ctx, id)
        const q = String(url.searchParams.get('q') ?? '').trim()
        const window = windowAround(read?.events ?? [], seq, { q, span: 6 })
        sendJson(res, 200, { id, seq, found: window.found, messages: window.messages })
        return
      }
      if (sub === '/compactions') {
        sendJson(res, 200, await scanCompactions(ctx, deps))
        return
      }
      if (sub === '/export') {
        const id = url.searchParams.get('id') ?? ''
        const format = url.searchParams.get('format') === 'jsonl' ? 'jsonl' : 'md'
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const read = await readEvents(ctx, id)
        const header = read?.session ?? {}
        const body =
          format === 'jsonl'
            ? renderJsonl(read?.events ?? [])
            : renderMarkdown(id, read?.events ?? [], {
                title: header.title,
                cwd: header.cwd,
                createdAt: header.createdAt,
                clean: url.searchParams.get('clean') === '1',
                full: url.searchParams.get('full') !== '0',
              })
        const suffix = new Date().toISOString().replace(/[:.]/gu, '-').slice(0, 19)
        res.writeHead(200, {
          'content-type': format === 'jsonl' ? 'application/x-ndjson; charset=utf-8' : 'text/markdown; charset=utf-8',
          'content-disposition': `attachment; filename="session-${id.slice(8, 16)}-${suffix}.${format === 'jsonl' ? 'jsonl' : 'md'}"`,
          'cache-control': 'no-store',
        })
        res.end(body)
        return
      }
      sendText(res, 404, 'Nicht gefunden.')
      return
    }

    if (method === 'POST') {
      const body = await readBody(req)
      if (sub === '/rename') {
        const id = String(body.id ?? '')
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        sendJson(res, 200, { ok: true, ...(await renameSession(ctx, deps.dshHome, id, body.title)) })
        return
      }
      if (sub === '/pin') {
        const value = body.value !== false
        sendJson(res, 200, { ok: true, ...(await setPinned(ctx, idsFrom(body), value)) })
        return
      }
      if (sub === '/archive') {
        const value = body.value !== false
        sendJson(res, 200, { ok: true, ...(await setArchived(ctx, idsFrom(body), value)) })
        return
      }
      if (sub === '/tags') {
        const id = String(body.id ?? '')
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const tags = await deps.sidecar.setTags(id, normalizeTags(body.tags))
        sendJson(res, 200, { ok: true, id, tags })
        return
      }
      if (sub === '/tags/bulk') {
        const ids = idsFrom(body)
        const add = normalizeTags(body.add)
        const remove = normalizeTags(body.remove)
        if (add.length > 0) await deps.sidecar.addTags(ids, add)
        if (remove.length > 0) await deps.sidecar.removeTags(ids, remove)
        sendJson(res, 200, { ok: true, ids, add, remove })
        return
      }
      if (sub === '/note') {
        const id = String(body.id ?? '')
        if (!isSessionId(id)) throw httpError(400, 'Ungültige Session-ID.')
        const note = await deps.sidecar.setNote(id, body.note)
        sendJson(res, 200, { ok: true, id, note })
        return
      }
      if (sub === '/delete') {
        const sessions = ctx.get('sessions')
        const registry = ctx.get('workspaceRegistry')
        const artifacts = await listArtifacts(path.join(deps.dshHome, 'sessions'))
        const titles = body?.titles !== null && typeof body?.titles === 'object' ? body.titles : {}
        const results = []
        const ids = idsFromWithRejects(body, results)
        for (const id of ids) {
          const closed = await closeResident(ctx, deps, id, body?.closeIfOpen === true, sessions)
          if (!closed.ok) {
            results.push({ id, ok: false, code: closed.code ?? null, error: closed.error })
            continue
          }
          const artifact = artifacts.get(id)
          if (artifact === undefined) {
            results.push({ id, ok: false, error: 'Session nicht gefunden.' })
            continue
          }
          try {
            const meta = await deps.trash.move({
              id,
              title: typeof titles[id] === 'string' ? titles[id] : null,
              sourceDir: path.dirname(artifact.file),
              cacheFile: path.join(deps.dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`),
              sizeBytes: artifact.sizeBytes,
            })
            results.push({ id, ok: true, trashId: meta.trashId })
          } catch (error) {
            results.push({ id, ok: false, error: messageOf(error) })
          }
        }
        if (registry !== undefined && typeof registry.list === 'function') {
          for (const result of results) {
            if (!result.ok) continue
            for (const workspace of registry.list()) {
              try {
                await workspace.detachSession?.(result.id)
              } catch {
                /* ein verwaister Verweis ist harmlos */
              }
            }
          }
        }
        // Ohne Auffrischung behält die Seitenleiste den Eintrag im Gedächtnis,
        // obwohl Dateien und Projektion schon weg sind.
        try {
          await sessions?.refreshList?.()
        } catch {
          /* Liste ist Beiwerk */
        }
        sendJson(res, 200, { ok: true, results })
        return
      }
      if (sub === '/destroy') {
        const sessions = ctx.get('sessions')
        const registry = ctx.get('workspaceRegistry')
        const artifacts = await listArtifacts(path.join(deps.dshHome, 'sessions'))
        const cacheDir = path.join(deps.dshHome, 'storages', 'session_projcache', 'sessions')
        const results = []
        const ids = idsFromWithRejects(body, results)
        for (const id of ids) {
          const closed = await closeResident(ctx, deps, id, body?.closeIfOpen === true, sessions)
          if (!closed.ok) {
            results.push({ id, ok: false, code: closed.code ?? null, error: closed.error })
            continue
          }
          const artifact = artifacts.get(id)
          if (artifact === undefined) {
            results.push({ id, ok: false, error: 'Session nicht gefunden.' })
            continue
          }
          const dir = path.dirname(artifact.file)
          const cacheFile = path.join(cacheDir, `${id}.json`)
          try {
            let freedBytes = await deps.trash.dirSize(dir)
            try {
              freedBytes += (await fs.stat(cacheFile)).size
            } catch {
              /* kein Cache */
            }
            await fs.rm(dir, { recursive: true, force: true })
            await fs.rm(cacheFile, { force: true })
            let stillThere = true
            try {
              await fs.access(dir)
            } catch {
              stillThere = false
            }
            if (stillThere) throw httpError(500, 'Session ließ sich nicht vollständig entfernen.')
            try {
              await fs.rmdir(path.dirname(dir))
            } catch {
              /* anderer Sessions im Projektordner */
            }
            results.push({ id, ok: true, hard: true, freedBytes })
          } catch (error) {
            results.push({ id, ok: false, error: messageOf(error) })
          }
        }
        if (registry !== undefined && typeof registry.list === 'function') {
          for (const result of results) {
            if (!result.ok) continue
            for (const workspace of registry.list()) {
              try {
                await workspace.detachSession?.(result.id)
              } catch {
                /* verwaister Verweis ist harmlos */
              }
            }
          }
        }
        // Ohne Auffrischung behält die Seitenleiste den Eintrag im Gedächtnis,
        // obwohl Dateien und Projektion schon weg sind.
        try {
          await sessions?.refreshList?.()
        } catch {
          /* Liste ist Beiwerk */
        }
        sendJson(res, 200, { ok: true, results })
        return
      }
      if (sub === '/restore') {
        const meta = await deps.trash.restore(String(body.trashId ?? ''))
        sendJson(res, 200, { ok: true, id: meta.id, trashId: meta.trashId })
        return
      }
      if (sub === '/purge') {
        const meta = await deps.trash.purge(String(body.trashId ?? ''))
        sendJson(res, 200, { ok: true, id: meta.id, trashId: meta.trashId, freedBytes: meta.freedBytes })
        return
      }
      if (sub === '/probe') {
        const text = String(body.text ?? '').slice(0, 8000)
        const line = `[${new Date().toISOString()}] ${text}\n`
        await fs.appendFile(path.join(deps.dshHome, 'session-manager-probe.log'), line, 'utf8')
        sendJson(res, 200, { ok: true })
        return
      }
      if (sub === '/search') {
        const ids = Array.isArray(body.ids) ? body.ids.filter(isSessionId) : []
        sendJson(res, 200, await searchSessions(ctx, deps, body.query, ids))
        return
      }
      sendText(res, 404, 'Nicht gefunden.')
      return
    }

    sendText(res, 405, 'Methode nicht erlaubt.')
  } catch (error) {
    const mapped = error?.status !== undefined ? error : httpError(500, messageOf(error))
    sendJson(res, mapped.status, { ok: false, error: mapped.message })
  }
}

/** Abhängigkeiten eines Hosts bündeln — auch für Tests nutzbar. */
export function createDeps(dshHome = resolveDshHome()) {
  return {
    dshHome,
    sidecar: createSidecar(dshHome),
    trash: createTrash(dshHome),
    readProjection: createProjectionReader(dshHome),
  }
}

/** Warmlauf: liest die zuletzt benutzten Sessions im Hintergrund in den Cache. */
const WARMUP_DELAY_MS = 4000
const WARMUP_MAX_SESSIONS = 40
// Obergrenze für den Speicher, den der Klartext belegen darf (nicht die Dateigröße).
const WARMUP_MAX_MEMORY = 200 * 1024 * 1024
let warmupStarted = false

async function warmUpCache(deps) {
  if (warmupStarted) return
  // Abschaltbar: DSH_SESSION_MANAGER_WARMUP=0
  if (process.env.DSH_SESSION_MANAGER_WARMUP === '0') return
  warmupStarted = true
  const startedAt = Date.now()
  const log = (text) =>
    fs
      .appendFile(path.join(deps.dshHome, 'session-manager-probe.log'), `[${new Date().toISOString()}] ${text}\n`, 'utf8')
      .catch(() => undefined)

  try {
    const artifacts = await listArtifacts(path.join(deps.dshHome, 'sessions'))
    const ordered = [...artifacts.entries()].sort((a, b) => b[1].mtimeMs - a[1].mtimeMs)
    let bytes = 0
    let read = 0
    await log(`warmup: start sessions=${ordered.length}`)
    for (const [id, artifact] of ordered) {
      if (read >= WARMUP_MAX_SESSIONS) break
      if (bytes > WARMUP_MAX_MEMORY) break
      const local = await readLocalSession(deps.dshHome, id).catch(() => undefined)
      if (local !== undefined) {
        bytes += local.plain.length
        read += 1
      }
      // Dem Prozess Luft lassen: kleine Pause zwischen zwei Sessions.
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    await log(`warmup: fertig sessions=${read} bytes=${bytes} ms=${Date.now() - startedAt}`)
  } catch (error) {
    await log(`warmup: Fehler ${messageOf(error)}`)
  }
}

export function apply(ctx) {
  const deps = createDeps()

  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: ROUTE,
      handler: (req, res) => handleRequest(ctx, deps, req, res),
    }),
  )

  void deps.sidecar.ready()

  // Nach dem Start im Hintergrund vorwärmen, damit die erste Suche nicht
  // 60 Sessions kalt lesen muss. Verzögert, damit der Start nicht leidet.
  setTimeout(() => void warmUpCache(deps), WARMUP_DELAY_MS)
}
