/**
 * Datenschicht: liest Sessions, Projektionen und Artefakte und baut daraus
 * die Zeilen, die die Oberfläche anzeigt. Ausschließlich lesend, bis auf
 * patchTitleCache(), das nur den Titel-Cache nachzieht.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const TITLE_MAX_BYTES = 60
const DETAIL_MESSAGE_LIMIT = 240

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rowValue(rows, key) {
  const row = rows?.[key]
  return isRecord(row) ? row.val : undefined
}

async function readJson(file) {
  try {
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/u, ''))
  } catch {
    return undefined
  }
}

async function writeAtomic(file, text) {
  const dir = path.dirname(file)
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`)
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, file)
}

/** Kürzt auf eine Byte-Grenze, ohne ein UTF-8-Zeichen zu zerschneiden. */
export function truncateUtf8(text, maxBytes) {
  const buffer = Buffer.from(text, 'utf8')
  if (buffer.length <= maxBytes) return text
  let end = maxBytes
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end -= 1
  return buffer.subarray(0, end).toString('utf8')
}

/** Titel so normalisieren, wie es der Titel-Dienst tut: Whitespace glätten, kappen. */
export function normalizeTitle(value) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  return truncateUtf8(text, TITLE_MAX_BYTES).trimEnd()
}

/** Alle Session-Artefakte auf der Platte: id -> { file, mtimeMs, sizeBytes }. */
export async function listArtifacts(sessionsRoot) {
  const found = new Map()
  let buckets
  try {
    buckets = await fs.readdir(sessionsRoot, { withFileTypes: true })
  } catch {
    return found
  }
  for (const bucket of buckets) {
    if (!bucket.isDirectory()) continue
    const dir = path.join(sessionsRoot, bucket.name)
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const base = path.join(dir, entry.name)
      for (const name of ['session.v4.jsonl.zstd', 'session.v4.jsonl']) {
        try {
          const stat = await fs.stat(path.join(base, name))
          found.set(entry.name, { file: path.join(base, name), mtimeMs: stat.mtimeMs, sizeBytes: stat.size })
          break
        } catch {
          /* nächste Endung */
        }
      }
    }
  }
  return found
}

/** Projektions-Cache je Session, mit mtime-Prüfung statt Blindlesen. */
export function createProjectionReader(dshHome) {
  const dir = path.join(dshHome, 'storages', 'session_projcache', 'sessions')
  const memo = new Map()
  return async function readProjection(id) {
    const file = path.join(dir, `${id}.json`)
    let stat
    try {
      stat = await fs.stat(file)
    } catch {
      memo.delete(id)
      return undefined
    }
    const cached = memo.get(id)
    if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.value
    const parsed = await readJson(file)
    const value = isRecord(parsed) && isRecord(parsed.record) ? parsed.record : undefined
    memo.set(id, { mtimeMs: stat.mtimeMs, size: stat.size, value })
    return value
  }
}

function goalSummary(value) {
  if (!isRecord(value)) return null
  const objective = [value.objective, value.title, value.text, value.summary].find(
    (candidate) => typeof candidate === 'string' && candidate.trim() !== '',
  )
  if (objective === undefined) return null
  return {
    objective: truncateUtf8(String(objective).replace(/\s+/gu, ' ').trim(), 240),
    phase: typeof value.phase === 'string' ? value.phase : typeof value.status === 'string' ? value.status : null,
    id: typeof value.id === 'string' ? value.id : null,
  }
}

function modelSummary(value) {
  if (typeof value === 'string') return { provider: null, model: value }
  if (!isRecord(value)) return null
  const provider = value.provider ?? value.providerId ?? null
  const model = value.model ?? value.modelId ?? null
  if (typeof model !== 'string') return null
  return { provider: typeof provider === 'string' ? provider : null, model }
}

function tokenTotals(value) {
  const totals = isRecord(value) && isRecord(value.totals) ? value.totals : {}
  const num = (key) => (typeof totals[key] === 'number' && Number.isFinite(totals[key]) ? totals[key] : 0)
  const uncachedInput = num('uncachedInputTokens')
  const cacheRead = num('cacheReadTokens')
  const cacheWrite = num('cacheWriteTokens')
  const output = num('outputTokens')
  return { uncachedInput, cacheRead, cacheWrite, output, total: uncachedInput + cacheRead + cacheWrite + output }
}

function workspaceKey(dir) {
  if (typeof dir !== 'string') return null
  return dir.replace(/\/+$/u, '') || '/'
}

function buildWorkspaces(registry, rows) {
  const workspaces = []
  if (registry !== undefined && typeof registry.list === 'function') {
    try {
      for (const entity of registry.list()) {
        const sessionIds = typeof entity.sessionIds === 'object' ? [...entity.sessionIds] : []
        workspaces.push({
          id: String(entity.id),
          title: String(entity.title ?? entity.path ?? 'Workspace'),
          path: workspaceKey(entity.path),
          sessionIds,
        })
      }
    } catch {
      /* Registry nicht verfügbar: unten aus cwds ableiten */
    }
  }
  if (workspaces.length === 0) {
    const seen = new Map()
    for (const row of rows) {
      const key = workspaceKey(row.cwd)
      if (key === null) continue
      if (!seen.has(key)) seen.set(key, { id: key, title: path.basename(key) || key, path: key, sessionIds: [] })
      seen.get(key).sessionIds.push(row.id)
    }
    workspaces.push(...seen.values())
  }
  return workspaces
}

/**
 * Baut den kompletten Zustand für die Oberfläche.
 * @returns {{ sessions: object[], workspaces: object[], pinned: string[], archived: string[], tags: object, notes: object }}
 */
export async function buildState(ctx, dshHome, sidecar, options = {}) {
  const query = ctx.get('sessionQuery')
  const registry = ctx.get('workspaceRegistry')
  const artifacts = await listArtifacts(path.join(dshHome, 'sessions'))
  const readProjection = options.readProjection ?? createProjectionReader(dshHome)

  let listed = []
  let listError = null
  if (query !== undefined && typeof query.listSessions === 'function') {
    try {
      listed = await query.listSessions()
    } catch (error) {
      listError = error instanceof Error ? error.message : String(error)
    }
  }
  if (listed.length === 0 && artifacts.size > 0) {
    listed = [...artifacts.keys()].map((id) => ({ header: { id }, live: false, persisted: true }))
  }

  const pinned = new Set(registry?.pinnedSessionIds ?? [])
  const archived = new Set(registry?.archivedSessionIds ?? [])
  const side = sidecar.snapshot()
  const now = Date.now()
  const sessions = []

  for (const item of listed) {
    const header = isRecord(item.header) ? item.header : { id: String(item.header ?? '') }
    const id = String(header.id ?? '')
    if (id === '') continue
    // Fremde Projektionen (z. B. Paper-Reader mit `pr-…`) sind keine Sessions:
    // sie haben kein Log und lassen sich nicht löschen.
    if (!/^session-[0-9a-f-]{8,}$/u.test(id)) continue
    const projection = await readProjection(id)
    const rows = projection?.rows ?? {}
    const cachedCwd = typeof projection?.identity?.cwd === 'string' ? projection.identity.cwd : null
    const artifact = artifacts.get(id)
    const titleRow = rows.title
    const listMeta = rowValue(rows, 'sessionListMetadata')
    const stats = rowValue(rows, 'sessionStats')
    const usage = rowValue(rows, 'tokenUsage')
    const lastPromptAt = isRecord(listMeta) && typeof listMeta.lastPromptAt === 'number' ? listMeta.lastPromptAt : null
    const title = typeof titleRow?.val === 'string' && titleRow.val.trim() !== '' ? titleRow.val : null
    const updatedAt = Math.max(
      artifact?.mtimeMs ?? 0,
      lastPromptAt ?? 0,
      typeof header.createdAt === 'number' ? header.createdAt : 0,
    )
    const goal = goalSummary(rowValue(rows, 'goal')?.current ?? rowValue(rows, 'goal'))
    sessions.push({
      id,
      title: title ?? `Ohne Titel · ${id.slice(8, 16)}`,
      hasTitle: title !== null,
      cwd: typeof header.cwd === 'string' ? header.cwd : cachedCwd,
      origin: typeof header.origin === 'string' ? header.origin : null,
      parentSession: typeof header.parentSession === 'string' ? header.parentSession : null,
      createdAt: typeof header.createdAt === 'number' ? header.createdAt : null,
      updatedAt: updatedAt > 0 ? updatedAt : now,
      lastPromptAt,
      live: item.live === true,
      persisted: item.persisted === true,
      formatStatus: item.formatStatus ?? null,
      blank: isRecord(listMeta) ? listMeta.blank === true : title === null,
      pinned: pinned.has(id),
      archived: archived.has(id),
      tags: side.tags[id] ?? [],
      note: side.notes[id] ?? '',
      stats: {
        turns: typeof stats?.turns === 'number' ? stats.turns : 0,
        steps: typeof stats?.steps === 'number' ? stats.steps : 0,
        llmMs: typeof stats?.llmMs === 'number' ? stats.llmMs : 0,
      },
      tokens: tokenTotals(usage),
      goal,
      preset: typeof rowValue(rows, 'agentPreset') === 'string' ? rowValue(rows, 'agentPreset') : (header.agentPreset ?? null),
      model: modelSummary(rowValue(rows, 'modelSelection')),
      sizeBytes: artifact?.sizeBytes ?? null,
      agentAvailable: item.agentAvailable ?? null,
    })
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt)
  return {
    sessions,
    workspaces: buildWorkspaces(registry, sessions),
    pinned: [...pinned],
    archived: [...archived],
    tags: side.tags,
    notes: side.notes,
    generatedAt: now,
    listError,
    host: { dshHome, hasSessionQuery: query !== undefined, hasRegistry: registry !== undefined },
  }
}

function textOf(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

function clip(text, max) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)} …`
}

/**
 * Verdichtet die Eventliste einer Session zu einer lesbaren Unterhaltung.
 * Reasoning wird optional mitgenommen, Tool-Aufrufe werden mit ihrem Ergebnis
 * verknüpft.
 */
export function summarizeSession(id, events, options = {}) {
  const limit = options.messageLimit ?? DETAIL_MESSAGE_LIMIT
  // Exporte sollen vollständig sein: ohne `full` gelten die Anzeigegrenzen.
  const full = options.full === true
  const messages = []
  const pending = new Map()
  const toolCounts = new Map()
  let turns = 0
  let errors = 0
  let title = null
  let lastSeq = null
  const compactions = []
  let openCompaction = null

  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event)) continue
    lastSeq = typeof event.seq === 'number' ? event.seq : lastSeq
    switch (event.type) {
      case 'session/title':
        if (typeof event.data?.title === 'string') title = event.data.title
        break
      case 'turn/start':
        turns += 1
        break
      case 'user/message': {
        const text = textOf(event.data?.content)
        if (text.trim() !== '') {
          const origin = userSourceKind(event)
          messages.push({
            kind: 'user',
            origin,
            originLabel: originLabel(origin),
            seq: event.seq,
            time: event.time,
            text: full ? text : clip(text, 4000),
          })
        }
        break
      }
      case 'assistant/message': {
        const content = event.data?.message?.content
        const text = textOf(content)
        const calls = []
        if (Array.isArray(content)) {
          for (const block of content) {
            if (isRecord(block) && block.type === 'tool-call') {
              const name = String(block.name ?? block.toolName ?? 'tool')
              const callId = String(block.id ?? block.toolCallId ?? '')
              calls.push({ id: callId, name })
              if (callId !== '') pending.set(callId, { name, ok: null })
              toolCounts.set(name, (toolCounts.get(name) ?? 0) + 1)
            }
          }
        }
        if (text.trim() !== '' || calls.length > 0) {
          messages.push({ kind: 'assistant', seq: event.seq, time: event.time, text: full ? text : clip(text, 3000), calls })
        }
        break
      }
      case 'tool/result': {
        const callId = String(event.data?.toolCallId ?? event.data?.message?.toolCallId ?? '')
        const isError = event.data?.isError === true || event.data?.message?.isError === true
        if (isError) errors += 1
        if (callId !== '' && pending.has(callId)) pending.get(callId).ok = !isError
        const name = pending.get(callId)?.name ?? 'tool'
        messages.push({
          kind: 'tool',
          seq: event.seq,
          time: event.time,
          name,
          ok: !isError,
          text: full ? textOf(event.data?.content ?? event.data?.message?.content) : clip(textOf(event.data?.content ?? event.data?.message?.content), 600),
        })
        break
      }
      case 'compaction/start': {
        openCompaction = {
          turn: typeof event.data?.turn === 'number' ? event.data.turn : null,
          seq: event.seq,
          endSeq: null,
          summary: '',
          shadowedTokens: 0,
        }
        compactions.push(openCompaction)
        break
      }
      case 'compaction/summary': {
        if (openCompaction !== null) openCompaction.summary = textOf(event.data?.summary)
        break
      }
      case 'compaction/prune': {
        const shadowed = typeof event.data?.shadowedTokenCount === 'number' ? event.data.shadowedTokenCount : 0
        if (openCompaction !== null && shadowed > 0) openCompaction.shadowedTokens += shadowed
        break
      }
      case 'compaction/end': {
        if (openCompaction !== null) openCompaction.endSeq = event.seq
        openCompaction = null
        break
      }
      default:
        break
    }
  }

  const kept = messages.length > limit ? messages.slice(-limit) : messages
  const compactionRows = compactions.map((entry) => {
    const chars = entry.summary.length
    return {
      turn: entry.turn,
      seq: entry.seq,
      endSeq: entry.endSeq,
      replacedTurns: typeof entry.turn === 'number' ? Math.max(0, entry.turn - 1) : null,
      summaryChars: chars,
      summaryTokens: Math.round(chars / 4),
      shadowedTokens: entry.shadowedTokens,
      head: clip(entry.summary.replace(/\s+/gu, ' ').trim(), 200),
    }
  })
  const lastCompaction = compactionRows[compactionRows.length - 1]
  const contextStartsAtTurn =
    lastCompaction !== undefined && typeof lastCompaction.turn === 'number' ? lastCompaction.turn : 1
  return {
    id,
    title,
    turns,
    errors,
    lastSeq,
    truncated: messages.length > limit,
    messageCount: messages.length,
    tools: [...toolCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    messages: kept,
    compactions: compactionRows,
    contextStartsAtTurn,
  }
}

/** Zieht den Titel im Projektions-Cache nach, damit die Seitenleiste ihn sofort zeigt. */
export async function patchTitleCache(dshHome, id, title, seq) {
  const file = path.join(dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`)
  const parsed = await readJson(file)
  const rows = parsed?.record?.rows
  if (!isRecord(rows)) return false
  const previous = isRecord(rows.title) ? rows.title : undefined
  rows.title = { ver: previous?.ver ?? 1, seq, val: title }
  await writeAtomic(file, `${JSON.stringify(parsed)}\n`)
  return true
}

/** Herkunft eines user/message-Events: "user" oder der injizierte Kontext-Typ. */
function userSourceKind(event) {
  const kind = event?.data?.source?.kind
  return typeof kind === 'string' && kind !== '' ? kind : 'user'
}

/** Anzeigename für injizierte Blöcke. */
function originLabel(origin) {
  switch (origin) {
    case 'user': return null
    case 'runtime-context': return 'Systemkontext'
    case 'time-context': return 'Zeitkontext'
    case 'skill-catalog': return 'Skill-Katalog'
    case 'agent-instructions': return 'Arbeitsanweisungen'
    case 'model-selection': return 'Modellwechsel'
    case 'compact-checkpoint': return 'Verdichtung'
    case 'schedule': return 'Erinnerung'
    case 'tool-jobs': return 'Hintergrundjobs'
    case 'user-approval': return 'Freigabe'
    default: return origin
  }
}

/**
 * Rundenverzeichnis aus dem echten Verlauf: pro Runde der volle Anfang des
 * Prompts und der Antwort (gekürzt), statt der 50/120-Zeichen-Ausschnitte
 * der Projektion. Grundlage für Filter und Hervorhebung im Drawer.
 */
export function buildTurnIndex(events, limit = 400) {
  const turns = []
  let current = null
  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event)) continue
    if (event.type === 'turn/start') {
      current = { turn: turns.length + 1, seq: typeof event.seq === 'number' ? event.seq : null, prompt: '', response: '', lastResponse: '', context: '', origin: null }
      turns.push(current)
      continue
    }
    if (current === null) continue
    if (event.type === 'user/message' && current.prompt === '') {
      const text = textOf(event.data?.content).replace(/\s+/gu, ' ').trim()
      const origin = userSourceKind(event)
      if (text !== '' && origin === 'user') {
        current.prompt = clip(text, limit)
        current.origin = 'user'
      } else if (text !== '' && current.context === '') {
        current.context = originLabel(origin) ?? origin
      }
      continue
    }
    if (event.type === 'assistant/message') {
      const text = textOf(event.data?.message?.content).replace(/\s+/gu, ' ').trim()
      if (text !== '') {
        if (current.response === '') current.response = clip(text, limit)
        current.lastResponse = clip(text, limit)
      }
    }
  }
  return turns
}

/**
 * Durchsucht den kompletten Verlauf einer Session nach einem Wortlaut und
 * liefert Treffer mit Sequenz, Runde und Ausschnitt um die Fundstelle.
 * Werkzeugausgaben werden mitgenommen, weil dort oft die eigentliche Information
 * steckt (Pfade, Fehlermeldungen, Ausgaben).
 */
export function findInEvents(events, query, options = {}) {
  const needle = String(query ?? '').trim()
  const limit = options.limit ?? 200
  if (needle.length < 2) return []
  const lower = needle.toLowerCase()
  const hits = []
  let turn = 0
  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event)) continue
    if (event.type === 'turn/start') {
      turn += 1
      continue
    }
    let kind = null
    let text = ''
    let origin = 'user'
    if (event.type === 'user/message') {
      kind = 'user'
      origin = userSourceKind(event)
      text = textOf(event.data?.content)
    } else if (event.type === 'assistant/message') {
      kind = 'assistant'
      text = textOf(event.data?.message?.content)
    } else if (event.type === 'tool/result') {
      kind = 'tool'
      text = textOf(event.data?.content ?? event.data?.message?.content)
    }
    if (kind === null || text === '') continue
    const flat = text.replace(/\s+/gu, ' ')
    const at = flat.toLowerCase().indexOf(lower)
    if (at < 0) continue
    const spread = options.radius ?? 120
    const from = Math.max(0, at - spread)
    const to = Math.min(flat.length, at + needle.length + spread)
    const prefix = from > 0 ? '… ' : ''
    const body = flat.slice(from, to)
    hits.push({
      seq: typeof event.seq === 'number' ? event.seq : null,
      turn,
      kind,
      origin,
      originLabel: originLabel(origin),
      time: typeof event.time === 'number' ? event.time : null,
      snippet: `${prefix}${body}${to < flat.length ? ' …' : ''}`,
      match: [prefix.length + (at - from), prefix.length + (at - from) + needle.length],
    })
    if (hits.length >= limit) break
  }
  return hits
}

/** Pfade, die in Werkzeugaufrufen vorkamen — Heuristik, bewusst unvollständig. */
export function touchedPaths(events, limit = 10) {
  const counts = new Map()
  const pattern = /(?:^|[\s"'(=])((?:~|\/)?[\w./-]*[\w-]\.(?:jsonl|zstd|json|mjs|js|ts|md|py|yml|yaml|toml|cfg|service|timer|sh|txt|odt|pdf|tex|css|html|v))/gu
  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event) || event.type !== 'tool/call') continue
    const raw = event.data?.arguments
    const args = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '')
    if (args === '') continue
    for (const match of args.matchAll(pattern)) {
      const value = match[1]
      if (value.length < 4 || value.startsWith('http')) continue
      counts.set(value, (counts.get(value) ?? 0) + 1)
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
}

/**
 * Ausschnitt um die Fundstelle statt am Anfang des Events — mit Position des
 * Treffers im Ausschnitt, damit die Oberfläche ihn hervorheben kann.
 * `word` ist true, wenn der Treffer nicht mitten in einem längeren Wort steckt
 * ("Kontrolle" in "Endkontrolle" ist keiner).
 */
export function excerptAround(flat, query, radius = 110) {
  const limit = radius * 2 + 20
  const text = String(flat ?? '')
  const escaped = String(query ?? '')
    .trim()
    .split(/\s+/u)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
    .join('\\s+')
  let match = null
  if (escaped !== '') {
    try {
      match = new RegExp(escaped, 'iu').exec(text)
    } catch {
      match = null
    }
  }
  if (match === null) {
    return { text: text.length > limit ? `${text.slice(0, limit)} …` : text, start: -1, end: -1, word: false }
  }
  const word = Boolean(new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text))
  if (text.length <= limit) return { text, start: match.index, end: match.index + match[0].length, word }
  const cut = Math.max(0, match.index - radius)
  const end = Math.min(text.length, match.index + match[0].length + radius)
  const prefix = cut > 0 ? '… ' : ''
  const body = text.slice(cut, end)
  return {
    text: `${prefix}${body}${end < text.length ? ' …' : ''}`,
    start: prefix.length + (match.index - cut),
    end: prefix.length + (match.index - cut) + match[0].length,
    word,
  }
}

/**
 * Schneidet aus der vollständigen Nachrichtenliste ein Fenster heraus:
 * die letzten `limit` vor `before`, oder ein Fenster um `around`.
 * Ohne diese Funktion müsste jede Seite die ganze Liste neu bauen.
 */
export function transcriptSlice(messages, options = {}) {
  const list = Array.isArray(messages) ? messages : []
  const limit = Math.max(1, Math.min(1000, options.limit ?? 240))
  if (list.length === 0) return { messages: [], hasMore: false, oldestSeq: null, found: false }

  if (Number.isFinite(options.around)) {
    const span = Math.max(1, Math.min(500, options.span ?? 60))
    let at = list.findIndex((message) => message.seq === options.around)
    if (at < 0) {
      for (let index = list.length - 1; index >= 0; index -= 1) {
        if ((list[index].seq ?? -1) <= options.around) {
          at = index
          break
        }
      }
    }
    if (at < 0) return { messages: [], hasMore: false, oldestSeq: null, found: false }
    const from = Math.max(0, at - span)
    const to = Math.min(list.length, at + span + 1)
    return {
      messages: list.slice(from, to),
      hasMore: from > 0,
      oldestSeq: list[from]?.seq ?? null,
      found: true,
    }
  }

  let stop = list.length
  if (Number.isFinite(options.before)) {
    const index = list.findIndex((message) => message.seq >= options.before)
    if (index >= 0) stop = index
  }
  const from = Math.max(0, stop - limit)
  return {
    messages: list.slice(from, stop),
    hasMore: from > 0,
    oldestSeq: list[from]?.seq ?? null,
    found: true,
  }
}

/**
 * Fenster um eine Fundstelle, direkt aus den Events. Anders als summarizeSession
 * kürzt es nicht vorab: erst der Ausschnitt um den Treffer, dann die Kürzung der
 * übrigen Nachrichten. Sonst sucht excerptAround in bereits beschnittenem Text.
 */
export function windowAround(events, seq, options = {}) {
  const list = Array.isArray(events) ? events : []
  const q = String(options.q ?? '').trim()
  const span = options.span ?? 6
  let at = -1
  for (let index = 0; index < list.length; index += 1) {
    if (isRecord(list[index]) && list[index].seq === seq) {
      at = index
      break
    }
  }
  if (at < 0) {
    for (let index = list.length - 1; index >= 0; index -= 1) {
      if (isRecord(list[index]) && Number.isFinite(list[index].seq) && list[index].seq <= seq) {
        at = index
        break
      }
    }
  }
  if (at < 0) return { messages: [], found: false }

  const out = []
  for (const event of list.slice(Math.max(0, at - span * 2), at + span * 2 + 1)) {
    if (!isRecord(event)) continue
    let kind = null
    let raw = ''
    let origin = 'user'
    if (event.type === 'user/message') {
      kind = 'user'
      origin = userSourceKind(event)
      raw = textOf(event.data?.content)
    } else if (event.type === 'assistant/message') {
      kind = 'assistant'
      raw = textOf(event.data?.message?.content)
    } else if (event.type === 'tool/result') {
      kind = 'tool'
      raw = textOf(event.data?.content ?? event.data?.message?.content)
    }
    if (kind === null) continue
    const flat = raw.replace(/\s+/gu, ' ')
    if (flat.trim() === '') continue
    let text = flat
    let match = null
    if (q !== '' && flat.toLowerCase().includes(q.toLowerCase())) {
      const excerpt = excerptAround(flat, q, 400)
      text = excerpt.text
      match = [excerpt.start, excerpt.end]
    } else if (flat.length > 600) {
      text = `${flat.slice(0, 600)} …`
    }
    out.push({ seq: event.seq, kind, origin, originLabel: originLabel(origin), time: event.time, text, match })
  }
  return { messages: out, found: true }
}

/**
 * Briefing-Rohmaterial: was in einer Session zuletzt gefragt wurde, welche
 * Aufgaben offen sind und wie der Kontext aussieht. Gedacht als Startpunkt für
 * eine neue Unterhaltung — die Verdichtung zu Prosa macht das Modell.
 */
export function buildBriefing(id, events, options = {}) {
  const list = Array.isArray(events) ? events : []
  const turns = buildTurnIndex(list, 300)
  const asked = turns.filter((entry) => entry.prompt !== '')
  const title =
    list.find((event) => isRecord(event) && event.type === 'session/title' && typeof event.data?.title === 'string')
      ?.data.title ?? id
  const first = list.find((event) => isRecord(event) && typeof event.time === 'number')
  const last = [...list].reverse().find((event) => isRecord(event) && typeof event.time === 'number')
  const stamp = (ms) => (typeof ms === 'number' ? new Date(ms).toLocaleString('de-DE') : '—')
  const compactions = list.filter((event) => isRecord(event) && event.type === 'compaction/start').length

  const todos = []
  const rows = options.projection?.rows ?? {}
  const rawTodos = rows.todos?.val
  const todoList = Array.isArray(rawTodos) ? rawTodos : Array.isArray(rawTodos?.todos) ? rawTodos.todos : []
  for (const todo of todoList) {
    if (!isRecord(todo)) continue
    const text = String(todo.content ?? todo.text ?? '').trim()
    if (text !== '' && (todo.status === 'pending' || todo.status === 'in_progress')) {
      todos.push(`- [${todo.status === 'in_progress' ? '~' : ' '}] ${text}`)
    }
  }

  const schedule = Array.isArray(options.schedule) ? options.schedule.slice(0, 20) : []
  const paths = touchedPaths(list, 10)
  const tail = asked.slice(-40)
  const coveredFrom = tail.length > 0 ? tail[0].turn : null
  const older = coveredFrom === null ? [] : asked.filter((entry) => entry.turn < coveredFrom).filter((entry) => entry.turn % 10 === 0)
  const short = (text, max) => {
    const value = String(text ?? '')
    return value.length > max ? `${value.slice(0, max)} … [gekürzt]` : value
  }
  const lines = [
    `# Briefing — ${title}`,
    '',
    `- Session: \`${id}\``,
    `- Zeitraum: ${stamp(first?.time)} bis ${stamp(last?.time)}`,
    `- Runden: ${turns.length}`,
    `- Verdichtungen: ${compactions}`,
    coveredFrom === null
      ? '- Umfang: keine Anfragen gefunden'
      : `- Umfang: **Runden ${coveredFrom}–${turns[turns.length - 1]?.turn ?? turns.length}** von ${turns.length} — Auszug bewusst auf das Ende beschränkt`,
    '',
    '## Frühere Runden (jede zehnte, nur Stichworte)',
    '',
    ...(older.length === 0
      ? ['_(keine früheren Runden)_']
      : older.map((entry) => `${entry.turn}. ${short(entry.prompt, 120)}`)),
    '',
    '## Woran zuletzt gearbeitet wurde (vollständiger Auszug)',
    '',
    ...(tail.length === 0
      ? ['_(keine Nutzeranfragen gefunden)_']
      : tail.flatMap((entry) => {
          const answer = String(entry.lastResponse ?? '')
            .replace(/\s+/gu, ' ')
            .replace(/#{2,}/gu, '·') // Überschriften aus Antworten nicht ins Dokument tragen
            .trim()
          const line = `${entry.turn}. ${short(entry.prompt.replace(/#{2,}/gu, '·'), 600)}`
          return answer === '' ? [line] : [line, `   → ${answer.slice(0, 200)}${answer.length > 200 ? ' …' : ''}`]
        })),
    '',
    ...(todos.length === 0 ? [] : ['## Offene Aufgaben', '', ...todos, '']),
    '## Geplante Erinnerungen',
    '',
    ...(schedule.length === 0
      ? ['_(keine aktiven Erinnerungen für diese Session)_']
      : schedule.map(
          (entry) =>
            `- ${entry.title}${entry.when ? ` — ${entry.when}` : ''}${entry.scope ? ` (${entry.scope})` : ''}`,
        )),
    '',
    '## Erwähnte Dateien',
    '',
    '_Heuristik: Pfade aus den Werkzeugaufrufen, häufigste zuerst. Unvollständig._',
    '',
    ...(paths.length === 0 ? ['_(keine Pfade erkannt)_'] : paths.map(([path, count]) => `- \`${path}\` (${count}×)`)),
    '',
    '## Auftrag',
    '',
    'Dieses Briefing ist der Einstieg in eine fortgesetzte Unterhaltung. Beantworte',
    'aus dem Material oben und frage nach, wo es nicht reicht:',
    '',
    '- Worum ging es zuletzt? Zwei Sätze, keine Nacherzählung.',
    '- Welche Entscheidungen wurden getroffen — und welche ausdrücklich verworfen?',
    '- Was ist offen, was als Nächstes zu tun?',
    '',
    'Statusangaben in diesem Dokument (ToDos, Erinnerungen) stammen aus Projektionen',
    'und können veraltet sein. Sie behaupten Abwesenheit, wenn die Quelle nichts weiß —',
    'vor dem Weiterarbeiten am Code, am Log oder an der Datei gegenprüfen.',
    '',
    '---',
    '',
    '_Auszüge aus dem Session-Protokoll: wörtlich, unredigiert, ungeordnet — keine Zusammenfassung._',
    '_Als erste Nachricht in eine neue Session einfügen und dort verdichten lassen. Die Liste der Anfragen ist kein Stand der Arbeit: erledigte und verworfene Punkte stehen unverändert darin._',
  ]
  return `${lines.join('\n')}\n`
}

/** Minimaler Markdown-Renderer für die Lesefassung im Browser. */
function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
}

function inlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/gu, '<strong>$1</strong>')
    .replace(/`([^`]+)`/gu, '<code>$1</code>')
}

/**
 * Lesefassung als eigenständige HTML-Seite: Verlauf vollständig, Werkzeugausgaben
 * gekürzt. Gedacht für den externen Browser, wo die Textsuche des Browsers greift.
 */
export function renderReaderHtml(id, events, meta = {}) {
  const onlyConversation = meta.clean === true
  const summary = summarizeSession(id, events, { messageLimit: Number.MAX_SAFE_INTEGER })
  const out = []
  let open = false
  let turn = 0
  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event)) continue
    if (event.type === 'turn/start') {
      turn += 1
      if (open) out.push('</section>')
      out.push(`<section id="turn-${turn}"><h2>Runde ${turn}</h2>`)
      open = true
      continue
    }
    if (event.type === 'user/message') {
      if (onlyConversation && userSourceKind(event) !== 'user') continue
      const text = textOf(event.data?.content)
      if (text.trim() !== '') out.push(`<p class="user"><b>Du</b><br>${inlineMarkdown(text)}</p>`)
      continue
    }
    if (event.type === 'assistant/message') {
      const text = textOf(event.data?.message?.content)
      if (text.trim() !== '') out.push(`<p class="assistant"><b>Assistent</b><br>${inlineMarkdown(text)}</p>`)
      continue
    }
    if (event.type === 'tool/result') {
      if (onlyConversation) continue
      const text = textOf(event.data?.content ?? event.data?.message?.content)
      if (text.trim() !== '') {
        const clipped = meta.full === false && text.length > 400 ? `${text.slice(0, 400)} …` : text
        out.push(`<pre class="tool">${escapeHtml(clipped)}</pre>`)
      }
    }
  }
  if (open) out.push('</section>')

  const title = escapeHtml(summary.title ?? meta.title ?? id)
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8">
<title>${title} · Lesefassung</title>
<style>
  :root { color-scheme: light dark; }
  body { max-width: 62rem; margin: 2rem auto; padding: 0 1.25rem;
         font: 15px/1.6 system-ui, sans-serif; }
  h1 { font-size: 1.5rem; margin-bottom: .25rem; }
  h2 { font-size: 1.05rem; margin: 2rem 0 .5rem; padding-top: .5rem;
       border-top: 1px solid rgba(128,128,128,.35); }
  .meta { opacity: .65; font-size: .85rem; margin-bottom: 2rem; }
  .user { background: rgba(120,170,255,.12); padding: .6rem .8rem; border-radius: 8px; }
  .assistant { padding: .2rem .8rem; }
  pre.tool { font-size: .78rem; opacity: .75; background: rgba(128,128,128,.12);
             padding: .5rem .7rem; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; }
</style></head>
<body>
<h1>${title}</h1>
<p class="meta">Session <code>${escapeHtml(id)}</code> · ${summary.turns} Runden · Lesefassung${onlyConversation ? ' · nur Unterhaltung' : ''}
(Auszüge der Werkzeugausgaben sind gekürzt)</p>
${out.join('\n')}
</body></html>`
}

/** Markdown-Export einer Session. */
export function renderMarkdown(id, events, meta = {}) {
  const onlyConversation = meta.clean === true
  const summary = summarizeSession(id, events, {
    messageLimit: Number.MAX_SAFE_INTEGER,
    full: meta.full !== false,
  })
  const lines = [
    `# ${summary.title ?? meta.title ?? id}`,
    '',
    `- Session: \`${id}\``,
    `- Arbeitsverzeichnis: \`${meta.cwd ?? '—'}\``,
    `- Angelegt: ${meta.createdAt ? new Date(meta.createdAt).toISOString() : '—'}`,
    `- Runden: ${summary.turns}`,
    `- Texte: ${meta.full === false ? 'gekürzt (Anzeigegrenzen)' : 'vollständig'}`,
    ...(onlyConversation ? ['- Umfang: nur Unterhaltung (ohne Systemkontext und Werkzeugausgaben)'] : []),
    `- Werkzeuge: ${summary.tools.map((tool) => `${tool.name} (${tool.count})`).join(', ') || '—'}`,
    '',
    '---',
    '',
  ]
  for (const message of summary.messages) {
    const time = typeof message.time === 'number' ? new Date(message.time).toLocaleString('de-DE') : ''
    if (onlyConversation && message.kind === 'tool') continue
    if (onlyConversation && message.kind === 'user' && message.origin !== 'user') continue
    if (message.kind === 'user') {
      lines.push(`## ${message.originLabel ?? 'Nutzer'} · ${time}`, '', message.text, '')
    } else if (message.kind === 'assistant') {
      const text = String(message.text ?? '').trim()
      const calls = message.calls ?? []
      // Nachrichten ohne Text tragen nichts bei — egal ob mit oder ohne
      // Werkzeugaufrufe. Im Export standen sie als „(keine Textausgabe)".
      if (text === '') continue
      lines.push(`## Assistent · ${time}`, '', message.text, '')
      // Im gefilterten Export entfällt auch die Stichliste der Werkzeuge.
      if (!onlyConversation) {
        for (const call of calls) lines.push(`- Werkzeug: \`${call.name}\``)
        if (calls.length > 0) lines.push('')
      }
    } else {
      lines.push(`> Werkzeug \`${message.name}\` · ${message.ok ? 'ok' : 'Fehler'}`, '', '```', message.text, '```', '')
    }
  }
  return `${lines.join('\n')}\n`
}

/** JSONL-Export: ein Event pro Zeile, unverändert. */
export function renderJsonl(events) {
  return `${(Array.isArray(events) ? events : []).map((event) => JSON.stringify(event)).join('\n')}\n`
}

/**
 * Aktuelle Kontextlast aus dem Projektions-Cache: belegte Token, Fenstergröße
 * und die Aufteilung in System, Werkzeuge und Nachrichten.
 */
export function contextFromProjection(projection) {
  const rows = projection?.rows ?? {}
  const pressure = rowValue(rows, 'contextPressure')
  const breakdown = rowValue(rows, 'contextBreakdown')
  if (!isRecord(pressure) && !isRecord(breakdown)) return null
  const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
  const parts = isRecord(breakdown?.breakdown) ? breakdown.breakdown : {}
  const surfaceTokens = num(pressure?.surfaceTokens) ?? num(breakdown?.surfaceTokens)
  if (surfaceTokens === null) return null
  return {
    surfaceTokens,
    contextWindow: num(pressure?.contextWindow),
    messageTokens: num(parts.messageTokens),
    systemTokens: num(parts.systemTokens),
    toolsTokens: num(parts.toolsTokens),
  }
}
