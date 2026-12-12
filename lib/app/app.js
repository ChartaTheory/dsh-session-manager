// dsh-session-manager — Oberfläche (Vanilla JS, keine Abhängigkeiten).

// Der Panel-Code wird bei jedem Öffnen frisch geladen, die Route /i18n.js aber
// erst mit einem Host-Neustart bekannt. Schlägt der Import fehl (alter Host),
// bleibt die Oberfläche deutsch, statt weiß zu werden.
let t = (text) => text
let getLang = () => 'de'
let setLang = () => 'de'
let locale = () => 'de-DE'
try {
  const i18n = await import('./i18n.js')
  t = i18n.t
  getLang = i18n.getLang
  setLang = i18n.setLang
  locale = i18n.locale
} catch {
  /* Alter Host: deutsche Oberfläche ohne Umschalter. */
}

const BASE = '/api/session-manager'
const REFRESH_MS = 60_000

const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => [...document.querySelectorAll(selector)]

const state = {
  loading: true,
  error: null,
  all: [],
  workspaces: [],
  trash: [],
  filtered: [],
  selected: new Set(),
  query: '',
  deep: false,
  hits: new Map(),
  hitCounts: new Map(),
  compactions: new Map(),
  searching: false,
  sort: 'updated-desc',
  filters: { status: 'all', range: 'all', workspace: null, tag: null },
  detail: null,
  conversationOnly: (() => {
    try {
      return localStorage.getItem('dsh.sessionManager.conversationOnly') === '1'
    } catch {
      return false
    }
  })(),
  drawerWidth: (() => {
    try {
      return Number(localStorage.getItem('dsh.sessionManager.drawerWidth')) || 0
    } catch {
      return 0
    }
  })(),
  turnFilter: '',
  transcript: { id: null, list: [], hasMore: false, total: 0, loading: false },
  fullQuery: '',
  fullHits: [],
  fullIndex: -1,
  findTimer: null,
  detailId: null,
  detailLoading: false,
  cleanup: { preset: 'blank', days: 30, megabytes: 25, selected: new Set() },
}

// ---------------------------------------------------------------- Helpers

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue
    if (key === 'class') node.className = value
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value)
    else if (key === 'text') node.textContent = value
    else node.setAttribute(key, value === true ? '' : String(value))
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue
    node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return node
}

async function api(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    headers: options.body === undefined ? undefined : { 'content-type': 'application/json' },
    method: options.method ?? 'GET',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const type = response.headers.get('content-type') ?? ''
  const payload = type.includes('application/json') ? await response.json() : null
  if (!response.ok) {
    throw new Error(payload?.error ?? `HTTP ${response.status}`)
  }
  return payload
}

let numberFormat = { lang: '', format: null }

function fmtNum(value) {
  const lang = getLang()
  if (numberFormat.lang !== lang) {
    numberFormat = { lang, format: new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }) }
  }
  return numberFormat.format.format(Number(value) || 0)
}

function fmtAge(timestamp) {
  if (!timestamp) return '—'
  const delta = Date.now() - timestamp
  const minutes = Math.round(delta / 60_000)
  if (minutes < 1) return t('gerade eben')
  if (minutes < 60) return t('vor {n} Min', { n: minutes })
  const hours = Math.round(minutes / 60)
  if (hours < 24) return t('vor {n} Std', { n: hours })
  const days = Math.round(hours / 24)
  if (days === 1) return t('gestern')
  if (days < 30) return t('vor {n} Tagen', { n: days })
  return new Date(timestamp).toLocaleDateString(locale())
}

/** Kurze Zeit für den Verlauf: heute nur die Uhrzeit, sonst Tag und Uhrzeit. */
function fmtClock(timestamp) {
  if (!timestamp) return '—'
  const date = new Date(timestamp)
  const time = date.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
  const today = new Date()
  const sameDay =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear()
  return sameDay ? time : `${date.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' })} ${time}`
}

function fmtDate(timestamp) {
  if (!timestamp) return '—'
  return new Date(timestamp).toLocaleString(locale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** ISO-Zeitstempel des Schedule-Stores als lokale Zeit. */
function fmtWhen(value) {
  const ms = Date.parse(String(value ?? ''))
  return Number.isFinite(ms) ? new Date(ms).toLocaleString(locale()) : String(value ?? '')
}

function fmtBytes(bytes) {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function hue(text) {
  let hash = 0
  for (const char of String(text)) hash = (hash * 31 + char.codePointAt(0)) % 360
  return hash
}

function tagChip(tag, { removable = false, onRemove = null } = {}) {
  const h = hue(tag)
  const chip = el('span', { class: 'chip tag', title: tag }, tag)
  chip.style.background = `hsl(${h} 55% 22% / 0.55)`
  chip.style.color = `hsl(${h} 70% 78%)`
  chip.style.borderColor = `hsl(${h} 45% 40% / 0.6)`
  if (removable) {
    const x = el('span', { class: 'x', title: t('Tag entfernen') }, '×')
    x.addEventListener('click', (event) => {
      event.stopPropagation()
      onRemove?.(tag)
    })
    chip.append(x)
  }
  return chip
}

function toast(message, kind = 'ok') {
  const node = el('div', { class: `toast ${kind}` }, message)
  $('#toasts').append(node)
  setTimeout(() => {
    node.style.opacity = '0'
    node.style.transition = 'opacity .25s'
    setTimeout(() => node.remove(), 260)
  }, kind === 'error' ? 6500 : 3200)
}

function workspaceName(session) {
  if (!session.cwd) return t('ohne Projekt')
  const match = state.workspaces.find((workspace) => workspace.path === session.cwd.replace(/\/+$/u, ''))
  return match?.title ?? (session.cwd.split('/').filter(Boolean).at(-1) || session.cwd)
}

// ---------------------------------------------------------------- Laden

async function load({ quiet = false } = {}) {
  if (!quiet) state.loading = true
  state.error = null
  render()
  try {
    const data = await api('/state')
    state.all = data.sessions ?? []
    state.workspaces = data.workspaces ?? []
    state.trash = data.trash ?? []
  state.reminders = data.reminders ?? {}
    if (data.listError) toast(`${t('Session-Liste unvollständig: ')}${data.listError}`, 'error')
    for (const session of state.all) {
      if (!state.selected.has(session.id)) continue
      if (!state.all.some((entry) => entry.id === session.id)) state.selected.delete(session.id)
    }
  } catch (error) {
    state.error = error.message
  } finally {
    state.loading = false
    derive()
    render()
    if (state.detailId !== null) {
      const fresh = state.all.find((session) => session.id === state.detailId)
      if (fresh === undefined) closeDetail()
      else state.detail = { ...state.detail, ...fresh, messages: state.detail?.messages }
    }
    if (state.detailId !== null) refreshDetail(state.detailId, { quiet: true })
  }
}

function matchesQuery(session) {
  const query = state.query.trim().toLocaleLowerCase('de')
  if (query === '') return true
  return [session.title, session.id, session.cwd ?? '', session.note ?? '', ...(session.tags ?? [])]
    .join('\n')
    .toLocaleLowerCase('de')
    .includes(query)
}

function matchesFilters(session) {
  const { status, range, workspace, tag } = state.filters
  if (status === 'pinned' && !session.pinned) return false
  if (status === 'archived' && !session.archived) return false
  if (status === 'active' && (session.archived || session.blank)) return false
  if (status === 'live' && !session.live) return false
  if (status === 'goal' && !session.goal) return false
  if (status === 'tagged' && (session.tags ?? []).length === 0) return false
  if (status === 'hits' && !state.hitCounts.has(session.id)) return false
  if (workspace !== null && (session.cwd ?? '').replace(/\/+$/u, '') !== workspace) return false
  if (tag !== null && !(session.tags ?? []).includes(tag)) return false
  if (range !== 'all') {
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 90
    const cutoff = Date.now() - days * 86_400_000
    if (!session.updatedAt || session.updatedAt < cutoff) return false
  }
  return true
}

function compare(a, b) {
  switch (state.sort) {
    case 'updated-asc':
      return a.updatedAt - b.updatedAt
    case 'created-desc':
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    case 'created-asc':
      return (a.createdAt ?? 0) - (b.createdAt ?? 0)
    case 'title-asc':
      return a.title.localeCompare(b.title, 'de')
    case 'title-desc':
      return b.title.localeCompare(a.title, 'de')
    case 'tokens-desc':
      return (b.tokens?.total ?? 0) - (a.tokens?.total ?? 0)
    case 'size-desc':
      return (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)
    case 'hits-desc':
      return (state.hitCounts.get(b.id) ?? 0) - (state.hitCounts.get(a.id) ?? 0)
    case 'hits-asc':
      return (state.hitCounts.get(a.id) ?? 0) - (state.hitCounts.get(b.id) ?? 0)
    default:
      return b.updatedAt - a.updatedAt
  }
}

function derive() {
  const relevant = state.all.filter(matchesFilters)
  state.filtered = relevant
    .filter((session) => matchesQuery(session) || state.hitCounts.has(session.id))
    .sort(compare)
}

// ---------------------------------------------------------------- Render

function render() {
  renderFacets()
  renderRows()
  renderBulk()
  renderCount()
  renderTrashBadge()
  if (!$('#cleanup-drawer').hidden) renderCleanupBody()
}

function renderTrashBadge() {
  const count = state.trash.length
  const badge = $('#trash-count')
  badge.textContent = String(count)
  badge.hidden = count === 0
  if (!$('#trash-drawer').hidden) renderTrash()
}

function facetButton(label, count, active, onClick) {
  return el(
    'li',
    {},
    el(
      'button',
      { class: active ? 'active' : '', onclick: onClick },
      el('span', { class: 'name' }, label),
      el('span', { class: 'n' }, fmtNum(count)),
    ),
  )
}

function renderFacets() {
  const all = state.all
  const status = [
    ['all', t('Alle')],
    ['active', t('Aktiv')],
    ['pinned', t('Gepinnt')],
    ['archived', t('Archiviert')],
    ['live', t('Offen')],
    ['goal', t('Mit Ziel')],
    ['tagged', t('Mit Tag')],
    ['hits', t('Mit Treffern')],
  ]
  const statusList = $('#facets-status')
  statusList.replaceChildren(
    ...status.map(([key, label]) => {
      const count =
        key === 'all'
          ? all.length
          : all.filter((session) => {
              if (key === 'active') return !session.archived && !session.blank
              if (key === 'pinned') return session.pinned
              if (key === 'archived') return session.archived
              if (key === 'live') return session.live
              if (key === 'goal') return Boolean(session.goal)
              if (key === 'tagged') return (session.tags ?? []).length > 0
              if (key === 'hits') return state.hitCounts.has(session.id)
              return false
            }).length
      return facetButton(label, count, state.filters.status === key, () => {
        state.filters.status = key
        derive()
        render()
      })
    }),
  )

  const ranges = [
    ['all', t('Gesamt')],
    ['7d', t('7 Tage')],
    ['30d', t('30 Tage')],
    ['90d', t('90 Tage')],
  ]
  $('#facets-range').replaceChildren(
    ...ranges.map(([key, label]) =>
      facetButton(label, key === 'all' ? all.length : all.filter((session) => {
        const days = key === '7d' ? 7 : key === '30d' ? 30 : 90
        return (session.updatedAt ?? 0) >= Date.now() - days * 86_400_000
      }).length, state.filters.range === key, () => {
        state.filters.range = key
        derive()
        render()
      }),
    ),
  )

  const byWorkspace = new Map()
  for (const session of all) {
    const path = (session.cwd ?? '').replace(/\/+$/u, '') || '—'
    byWorkspace.set(path, (byWorkspace.get(path) ?? 0) + 1)
  }
  const workspaceEntries = [...byWorkspace.entries()].sort((a, b) => b[1] - a[1])
  const workspaceList = [$('#facets-workspace')]
  workspaceList[0].replaceChildren(
    ...[
      ['__all__', t('Alle Projekte'), all.length],
      ...workspaceEntries.map(([path, count]) => {
        const title = state.workspaces.find((workspace) => workspace.path === path)?.title ?? (path.split('/').filter(Boolean).at(-1) || path)
        return [path, title, count]
      }),
    ].map(([path, title, count]) =>
      facetButton(title, count, (state.filters.workspace ?? '__all__') === path, () => {
        state.filters.workspace = path === '__all__' ? null : path
        derive()
        render()
      }),
    ),
  )

  const tagCounts = new Map()
  for (const session of all) {
    for (const tag of session.tags ?? []) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
  }
  const tagList = $('#facets-tag')
  const tagRows = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'))
  tagList.replaceChildren(
    ...[
      facetButton(t('Alle Tags'), tagRows.length, state.filters.tag === null, () => {
        state.filters.tag = null
        derive()
        render()
      }),
      ...tagRows.map(([tag, count]) =>
        facetButton(tag, count, state.filters.tag === tag, () => {
          state.filters.tag = state.filters.tag === tag ? null : tag
          derive()
          render()
        }),
      ),
    ],
  )

  const totalTokens = all.reduce((sum, session) => sum + (session.tokens?.total ?? 0), 0)
  const archived = all.filter((session) => session.archived).length
  const pinned = all.filter((session) => session.pinned).length
  const tagged = all.filter((session) => (session.tags ?? []).length > 0).length
  $('#summary').replaceChildren(
    el('div', {}, t('Sessions: '), el('b', {}, fmtNum(all.length))),
    el('div', {}, t('Tokens gesamt: '), el('b', {}, fmtNum(totalTokens))),
    el('div', {}, t('Gepinnt: '), el('b', {}, fmtNum(pinned)), t(' · Archiviert: '), el('b', {}, fmtNum(archived))),
    el('div', {}, t('Mit Tags: '), el('b', {}, fmtNum(tagged))),
  )

  const datalist = $('#known-tags')
  datalist.replaceChildren(...[...tagCounts.keys()].sort().map((tag) => el('option', { value: tag })))
}

function renderCount() {
  if (state.loading) {
    $('#count').textContent = t('lade …')
    return
  }
  if (state.error) {
    $('#count').textContent = `${t('Fehler: ')}${state.error}`
    return
  }
  const total = state.all.length
  const shown = state.filtered.length
  const parts = [t('{shown} von {total}', { shown: fmtNum(shown), total: fmtNum(total) })]
  if (state.selected.size > 0) parts.push(t('{n} gewählt', { n: fmtNum(state.selected.size) }))
  if (state.searching) parts.push(t('suche im Inhalt …'))
  else if (state.hitCounts.size > 0) {
    const total = [...state.hitCounts.values()].reduce((sum, value) => sum + value, 0)
    parts.push(t('{n} Treffer in {m} Sessions', { n: fmtNum(total), m: fmtNum(state.hitCounts.size) }))
  }
  $('#count').textContent = parts.join(' · ')
}

function renderRows() {
  const container = $('#rows')
  const empty = $('#empty')
  if (state.loading) {
    container.replaceChildren(...Array.from({ length: 6 }, () => el('div', { class: 'skeleton' })))
    empty.hidden = true
    return
  }
  container.replaceChildren(
    ...state.filtered.map((session) => {
      const hitCount = state.hitCounts.get(session.id) ?? 0
      const row = el(
        'div',
        {
          class: `row${session.archived ? ' archived' : ''}${state.selected.has(session.id) ? ' selected' : ''}`,
          dataset: { id: session.id },
          role: 'row',
        },
        el('input', {
          type: 'checkbox',
          class: 'col-check',
          checked: state.selected.has(session.id),
          onclick: (event) => {
            event.stopPropagation()
            toggleSelect(session.id, event.target.checked)
          },
        }),
        el(
          'div',
          { class: 'row-main' },
          el('span', { class: 'title', title: session.title }, session.title),
          el(
            'span',
            { class: 'chips' },
            session.pinned ? el('span', { class: 'badge pin' }, 'PIN') : null,
            session.archived ? el('span', { class: 'badge archived' }, t('ARCHIV')) : null,
            session.live ? el('span', { class: 'badge live', title: t('Session ist geöffnet') }, t('OFFEN')) : null,
            hitCount > 0
              ? el(
                  'span',
                  { class: 'badge hit', title: t('{n} Treffer im Inhalt', { n: fmtNum(hitCount) }) },
                  t('{n} Treffer', { n: fmtNum(hitCount) }),
                )
              : null,
            (() => {
              const info = state.compactions.get(session.id)
              if (info === undefined || (info.count ?? 0) === 0) return null
              const title =
                info.lastTurn === null || info.lastTurn === undefined
                  ? t('Kontext wurde verdichtet')
                  : t('Kontext verdichtet bei Runde {turn} · Runden 1–{replaced} ersetzt · Zusammenfassung ≈ {tokens} Token', {
                      turn: fmtNum(info.lastTurn),
                      replaced: fmtNum(info.replacedTurns),
                      tokens: fmtNum(info.summaryTokens),
                    })
              return el('span', { class: 'badge compacted', title }, t('KOMPR'))
            })(),
            (() => {
              const anzahl = state.reminders?.[session.id] ?? 0
              if (anzahl === 0) return null
              return el(
                'span',
                {
                  class: 'badge reminders',
                  title:
                    anzahl === 1
                      ? t('1 aktive Erinnerung')
                      : t('{n} aktive Erinnerungen', { n: fmtNum(anzahl) }),
                },
                `⏰ ${anzahl}`,
              )
            })(),
            ...(session.tags ?? []).map((tag) => tagChip(tag)),
          ),
        ),
        el('span', { class: 'project', title: session.cwd ?? '' }, workspaceName(session)),
        el('span', { class: 'age', title: fmtDate(session.updatedAt) }, fmtAge(session.updatedAt)),
        el(
          'span',
          { class: 'tokens', title: t('{n} Tokens', { n: fmtNum(session.tokens?.total ?? 0) }) },
          fmtNum(session.tokens?.total ?? 0),
        ),
        el('span', { class: 'turns' }, fmtNum(session.stats?.turns ?? 0)),
      )
      row.addEventListener('click', () => openDetail(session.id))
      return row
    }),
  )
  empty.hidden = state.filtered.length > 0
  empty.textContent =
    state.all.length === 0
      ? t('Keine Sessions gefunden.')
      : t('Kein Treffer für diese Filter. Suche löschen oder Filter zurücksetzen.')
}

function renderBulk() {
  const bar = $('#bulkbar')
  bar.hidden = state.selected.size === 0
  $('#bulk-count').textContent = t('{n} gewählt', { n: fmtNum(state.selected.size) })
  $('#clear-selection').hidden = state.selected.size === 0
}

function toggleSelect(id, value) {
  if (value) state.selected.add(id)
  else state.selected.delete(id)
  derive()
  render()
}

// ---------------------------------------------------------------- Aktionen

async function mutate(path, body, message) {
  try {
    const result = await api(path, { method: 'POST', body })
    if (message) toast(message)
    await load({ quiet: true })
    return result
  } catch (error) {
    toast(error.message, 'error')
    return null
  }
}

async function rename(id, title) {
  if (title === null) return
  const clean = title.trim()
  if (clean === '') return
  const result = await mutate('/rename', { id, title: clean }, t('Titel geändert.'))
  if (result && state.detailId === id) {
    state.detail.title = result.title
    renderDetail()
  }
}

async function setPinned(ids, value) {
  return mutate('/pin', { ids, value }, value ? t('Gepinnt.') : t('Pin gelöst.'))
}

async function setArchived(ids, value) {
  const result = await mutate('/archive', { ids, value }, value ? t('Archiviert.') : t('Zurückgeholt.'))
  if (Array.isArray(result?.results)) {
    const failed = result.results.filter((entry) => !entry.ok)
    for (const entry of failed) toast(`${entry.id.slice(0, 16)}…: ${entry.error}`, 'error')
  }
  return result
}

async function setTags(id, tags) {
  const result = await mutate('/tags', { id, tags }, t('Tags gespeichert.'))
  if (result && state.detailId === id) {
    state.detail.tags = result.tags
    renderDetail()
  }
  return result
}

async function bulkTags(add, remove) {
  const ids = [...state.selected]
  if (ids.length === 0) return
  await mutate('/tags/bulk', { ids, add, remove }, t('Tags aktualisiert.'))
}

async function saveNote(id, note) {
  try {
    await api('/note', { method: 'POST', body: { id, note } })
    const session = state.all.find((entry) => entry.id === id)
    if (session) session.note = note
    if (state.detailId === id) state.detail.note = note
  } catch (error) {
    const message = String(error?.message ?? error)
    // Der Client lädt bei jedem Öffnen neu, der Host nur beim Programmstart:
    // ein 404 hier heißt fast immer „Host läuft noch mit altem Stand".
    if (message.includes('404')) {
      toast(t('Diese Route kennt der laufende Harness noch nicht — bitte einmal neu starten.'), 'error')
      return
    }
    toast(message, 'error')
  }
}

async function deepSearch() {
  const query = state.query.trim()
  if (query.length < 2) {
    toast(t('Für die Volltextsuche mindestens zwei Zeichen eingeben.'), 'error')
    return
  }
  state.searching = true
  renderCount()
  try {
    const ids = state.all.filter(matchesFilters).map((session) => session.id)
    const result = await api('/search', { method: 'POST', body: { query, ids } })
    const map = new Map()
    for (const hit of result.hits ?? []) {
      if (!map.has(hit.id)) map.set(hit.id, [])
      map.get(hit.id).push(hit)
    }
    state.hits = map
    state.hitCounts = new Map(Object.entries(result.counts ?? {}))
    // Beim ersten Treffer die Standard-Sortierung auf Trefferzahl umstellen,
    // aber eine vom Nutzer gewählte Sortierung respektieren.
    if (state.hitCounts.size > 0 && state.sort === 'updated-desc') {
      state.sort = 'hits-desc'
      $('#sort').value = 'hits-desc'
    }
    const skipped = result.skipped ?? []
    if (skipped.length > 0) {
      toast(t('{n} Session(s) übersprungen — zu groß oder nicht lesbar.', { n: skipped.length }), 'error')
    }
    const total = [...state.hitCounts.values()].reduce((sum, value) => sum + value, 0)
    toast(
      state.hitCounts.size === 0
        ? t('Keine Treffer im Inhalt.')
        : t('{n} Treffer in {m} Sessions.', { n: fmtNum(total), m: fmtNum(state.hitCounts.size) }),
    )
  } catch (error) {
    toast(error.message, 'error')
  } finally {
    state.searching = false
    derive()
    renderRows()
    renderCount()
    if (state.detailId !== null) renderDetail()
  }
}

// ---------------------------------------------------------------- Detail

function openDetail(id) {
  state.turnFilter = ''
  state.fullQuery = ''
  state.fullHits = []
  state.fullIndex = -1
  state.detailId = id
  state.detail = state.all.find((session) => session.id === id) ?? null
  state.detailLoading = true
  state.transcript = { id, list: [], hasMore: false, total: 0, loading: true }
  renderDetail()
  void loadTranscript(id)
  refreshDetail(id)
}

/**
 * Lädt eine Seite des vollständigen Verlaufs. Ohne `before`/`around` die letzte
 * Seite; mit `before` die davor; mit `around` ein Fenster um eine Stelle.
 */
async function loadTranscript(id, { before = undefined, around = undefined, limit = 240, render = true } = {}) {
  const params = new URLSearchParams({ id, limit: String(limit) })
  if (before !== undefined) params.set('before', String(before))
  if (around !== undefined) params.set('around', String(around))
  try {
    const data = await api(`/transcript?${params.toString()}`)
    if (state.detailId !== id) return
    const incoming = Array.isArray(data?.messages) ? data.messages : []
    const merged = new Map(state.transcript.list.map((message) => [message.seq, message]))
    for (const message of incoming) merged.set(message.seq, message)
    state.transcript = {
      id,
      list: [...merged.values()].sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0)),
      hasMore: data?.hasMore === true,
      total: Number(data?.total) || state.transcript.total,
      loading: false,
      around: around ?? state.transcript.around ?? null,
    }
    if (render) renderDetail()
    return state.transcript
  } catch (error) {
    state.transcript.loading = false
    if (render) renderDetail()
    toast(error.message, 'error')
    return state.transcript
  }
}

/**
 * Lädt den gesamten restlichen Verlauf mit einem Klick: Seiten zu je 1000
 * Nachrichten, gesammelt und erst am Ende gerendert. So gibt es nur einen
 * Neuaufbau statt einen pro Seite.
 */
async function loadAllTranscript(id) {
  state.transcript.loading = true
  renderDetail()
  let guard = 0
  for (;;) {
    const oldest = state.transcript.list[0]?.seq
    if (!state.transcript.hasMore || oldest === undefined) break
    const before = oldest
    await loadTranscript(id, { before, limit: 1000, render: false })
    if (state.detailId !== id) return
    guard += 1
    if (guard > 100) break
  }
  state.transcript.loading = false
  renderDetail()
}

function closeDetail() {
  state.detailId = null
  state.detail = null
  state.detailLoading = false
  $('#drawer').hidden = true
  $('#drawer').replaceChildren()
}

async function refreshDetail(id, { quiet = false } = {}) {
  try {
    const [data, outline, reminders] = await Promise.all([
      api(`/session?id=${encodeURIComponent(id)}`),
      api(`/turns?id=${encodeURIComponent(id)}`).catch(() => ({ turns: [] })),
      api(`/reminders?id=${encodeURIComponent(id)}`).catch(() => ({ items: [] })),
    ])
    if (state.detailId !== id) return
    state.detail = {
      ...(state.detail ?? {}),
      ...data,
      turns: outline?.turns ?? [],
      reminders: reminders?.items ?? [],
    }
  } catch (error) {
    if (!quiet) toast(error.message, 'error')
  } finally {
    if (state.detailId === id) {
      state.detailLoading = false
      renderDetail()
    }
  }
}

function openInHarness(id) {
  if (window.parent === window) {
    toast(t('Öffnen ist nur in der Harness-Oberfläche möglich.'), 'error')
    return
  }
  window.parent.postMessage({ type: 'dsh-session-manager:open', id }, '*')
}

/** Zieht die Breite des Detail-Drawers und merkt sie über Sitzungen hinweg. */
function startDrawerResize(event) {
  const drawer = $('#drawer')
  if (drawer === null) return
  event.preventDefault()
  const startX = event.clientX
  const startWidth = drawer.getBoundingClientRect().width
  const move = (moveEvent) => {
    const next = Math.min(Math.max(360, startWidth + (startX - moveEvent.clientX)), window.innerWidth * 0.92)
    drawer.style.width = `${next}px`
    state.drawerWidth = next
  }
  const stop = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    if (state.drawerWidth > 0) {
      try {
        localStorage.setItem('dsh.sessionManager.drawerWidth', String(Math.round(state.drawerWidth)))
      } catch {
        /* Speichern ist Komfort. */
      }
    }
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
}

/**
 * Entfernt lokal gespeicherte Zeiger auf Sessions, die es nicht mehr gibt.
 * Harness merkt sich in localStorage die aktuelle Session und je Session einen
 * Seitenleisten-Zustand; nach einem Löschen von außen bleiben diese Einträge
 * zurück und erzeugen Geisterzeilen in der Oberfläche.
 */
async function repairDisplay() {
  let sessions
  try {
    sessions = await api('/state')
  } catch (error) {
    toast(error.message, 'error')
    return
  }
  const known = new Set((sessions?.sessions ?? []).map((session) => session.id))
  const removed = []
  const forget = (key) => {
    try {
      localStorage.removeItem(key)
      removed.push(key)
    } catch {
      /* Speicher nicht verfügbar */
    }
  }

  try {
    const raw = localStorage.getItem('dsh.sessions.current')
    if (raw !== null) {
      const id = JSON.parse(raw)?.sessionId
      if (typeof id === 'string' && id !== '' && !known.has(id)) forget('dsh.sessions.current')
    }
  } catch {
    /* kaputter Eintrag wird unten über den Namensabgleich erwischt */
  }

  const keys = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key !== null) keys.push(key)
  }
  for (const key of keys) {
    const match = /(session-[0-9a-f-]{8,})/u.exec(key)
    if (match !== null && !known.has(match[1])) forget(key)
  }

  if (removed.length === 0) {
    toast(t('Nichts zu reparieren — keine verwaisten Einträge gefunden.'))
    return
  }
  toast(
    t('{n} verwaiste(r) Eintrag/Einträge entfernt. Fenster neu laden (Strg+R), damit die Seitenleiste nachzieht.', {
      n: removed.length,
    }),
  )
}

/** Verzögerte Volltextsuche im Verlauf; alter Timer wird verworfen. */
function scheduleFind(text) {
  state.fullQuery = text
  if (state.findTimer) clearTimeout(state.findTimer)
  state.findTimer = setTimeout(() => void runFind(text), 420)
}

async function runFind(text) {
  const needle = String(text ?? '').trim()
  if (needle.length < 2) {
    state.fullHits = []
    state.fullIndex = -1
    renderFindResults()
    return
  }
  const id = state.detailId
  if (id === null) return
  try {
    const data = await api(`/find?id=${encodeURIComponent(id)}&q=${encodeURIComponent(needle)}`)
    if (state.detailId !== id || state.fullQuery !== text) return
    state.fullHits = Array.isArray(data?.hits) ? data.hits : []
    state.fullIndex = -1
    renderFindResults()
  } catch (error) {
    reportPanel('find', `${error?.message ?? error}`)
  }
}

function findCounterText() {
  if (state.fullHits.length === 0) return t('Im Verlauf suchen')
  const base = t('Im Verlauf · {n} Treffer', { n: fmtNum(state.fullHits.length) })
  return state.fullIndex >= 0 ? `${base} · ${fmtNum(state.fullIndex + 1)}` : base
}

function renderFindResults() {
  const list = $('#find-list')
  if (list === null) return
  const needle = state.fullQuery ?? ''
  // Beim Weiterschalten wird die Liste neu gebaut — ohne dieses Merken springt
  // sie bei jedem Klick zurück nach oben.
  const previousScroll = list.scrollTop
  list.replaceChildren(
    ...state.fullHits.map((hit, index) =>
      el(
        'button',
        {
          type: 'button',
          class: `turn-row${index === state.fullIndex ? ' active' : ''}`,
          onclick: () => selectFind(index),
        },
        el('span', { class: 'turn-no' }, `R${fmtNum(hit.turn ?? 0)}`),
        el(
          'span',
          { class: 'turn-text' },
          el(
            'span',
            { class: 'turn-kind' },
            `${hit.originLabel ?? (hit.kind === 'user' ? t('Du') : hit.kind === 'assistant' ? t('Assistent') : t('Werkzeug'))} · `,
          ),
          ...(Array.isArray(highlightMatch(hit.snippet, needle)) ? highlightMatch(hit.snippet, needle) : [hit.snippet ?? '']),
        ),
      ),
    ),
  )
  list.scrollTop = previousScroll
  // Nur innerhalb der Liste scrollen. `scrollIntoView` würde auch den Drawer
  // verschieben und die gelesene Stelle beim nächsten Refresh zurücksetzen.
  const active = list.querySelector('.turn-row.active')
  if (active !== null) {
    const top = active.offsetTop
    const bottom = top + active.offsetHeight
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
  }
  const counter = $('#find-count')
  if (counter !== null) {
    counter.textContent =
      findCounterText()
  }
  const nav = $('.find-nav')
  if (nav !== null) nav.hidden = state.fullHits.length === 0
}

function selectFind(index) {
  const hit = state.fullHits[index]
  if (hit === undefined) return
  state.fullIndex = index
  renderFindResults()
  void scrollToSeq(hit.seq, state.fullQuery)
}

function stepFind(delta) {
  if (state.fullHits.length === 0) return
  const next = state.fullIndex < 0 ? 0 : (state.fullIndex + delta + state.fullHits.length) % state.fullHits.length
  selectFind(next)
}

function matchingTurnsFrom(allTurns, filterText) {
  const needle = String(filterText ?? '').trim().toLowerCase()
  if (needle === '') return allTurns
  return allTurns.filter((entry) =>
    `${entry.turn} ${entry.prompt} ${entry.response}`.toLowerCase().includes(needle),
  )
}

/** Hebt das Filterwort im Text hervor. */
function highlightMatch(text, needle) {
  const value = String(text ?? '')
  const search = String(needle ?? '').trim()
  if (search === '') return value
  const at = value.toLowerCase().indexOf(search.toLowerCase())
  if (at < 0) return value
  return [
    value.slice(0, at),
    el('mark', { key: 'hit', class: 'turn-hit' }, value.slice(at, at + search.length)),
    value.slice(at + search.length),
  ]
}

/** Ausschnitt aus meiner Antwort um die Fundstelle, wenn der Prompt sie nicht enthält. */
function responseExcerpt(text, needle) {
  const value = String(text ?? '')
  const search = String(needle ?? '').trim()
  if (search === '' || value === '') return null
  const at = value.toLowerCase().indexOf(search.toLowerCase())
  if (at < 0) return null
  const start = Math.max(0, at - 70)
  const end = Math.min(value.length, at + search.length + 90)
  const prefix = start > 0 ? '… ' : ''
  const body = value.slice(start, end)
  const hitAt = at - start
  return [
    `${prefix}${body.slice(0, hitAt)}`,
    el('mark', { key: 'hit', class: 'turn-hit' }, body.slice(hitAt, hitAt + search.length)),
    `${body.slice(hitAt + search.length)}${end < value.length ? ' …' : ''}`,
  ]
}

/** Zuletzt gesehene Scrollposition im Drawer, fortlaufend gepflegt. */
let drawerScroll = { id: null, top: 0 }

function reportPanel(stage, detail) {
  try {
    void fetch(`${BASE}/probe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `${stage}: ${String(detail).slice(0, 1200)}` }),
    }).catch(() => {})
  } catch {
    /* Melden ist Beiwerk. */
  }
}

function renderTurnList(container, entries, needle = '') {
  if (container === null) {
    reportPanel('turnlist', 'Container #turn-list fehlt')
    return
  }
  const search = String(needle ?? '').trim()
  container.replaceChildren(
    ...entries.map((entry) => {
      const turnLabel = t('Runde {n}', { n: fmtNum(entry.turn ?? 0) })
      const prompt = entry.prompt || t('(kein Prompt)')
      const promptHasHit = search !== '' && prompt.toLowerCase().includes(search.toLowerCase())
      const labelHasHit = search !== '' && turnLabel.toLowerCase().includes(search.toLowerCase())
      const fallback = promptHasHit || labelHasHit ? null : responseExcerpt(entry.response, search)
      return el(
        'button',
        {
          class: 'turn-row',
          type: 'button',
          title: entry.response ? `${t('Antwort: ')}${entry.response}` : undefined,
          onclick: () => void scrollToSeq(entry.seq, needle),
        },
        el('span', { class: 'turn-no' }, highlightMatch(turnLabel, needle)),
        el(
          'span',
          { class: 'turn-text' },
          ...(Array.isArray(highlightMatch(prompt, needle))
            ? highlightMatch(prompt, needle)
            : [highlightMatch(prompt, needle)]),
          fallback === null
            ? null
            : el('span', { class: 'turn-match' }, el('span', { class: 'turn-match-label' }, t('↳ Antwort: ')), ...fallback),
        ),
      )
    }),
  )
}

/**
 * Markiert ein Wort in einem bereits gerenderten Knoten. Arbeitet auf Textknoten,
 * damit vorhandene Struktur (Absätze, Werkzeugausgaben) erhalten bleibt. Bereits
 * markierte Stellen werden übersprungen, sonst verschachteln sich die Marken.
 */
function markInNode(node, needle) {
  const search = String(needle ?? '').trim()
  if (node === null || search === '') return 0
  const needleLower = search.toLowerCase()
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  const targets = []
  let current = walker.nextNode()
  while (current !== null) {
    const parent = current.parentElement
    const alreadyMarked = parent !== null && parent.closest('mark.turn-hit') !== null
    if (!alreadyMarked && (current.nodeValue ?? '').toLowerCase().includes(needleLower)) targets.push(current)
    current = walker.nextNode()
  }
  let count = 0
  for (const textNode of targets) {
    const text = textNode.nodeValue ?? ''
    const lower = text.toLowerCase()
    let index = lower.indexOf(needleLower)
    if (index < 0) continue
    const fragment = document.createDocumentFragment()
    let cursor = 0
    while (index >= 0) {
      if (index > cursor) fragment.append(document.createTextNode(text.slice(cursor, index)))
      const mark = document.createElement('mark')
      mark.className = 'turn-hit'
      mark.textContent = text.slice(index, index + search.length)
      fragment.append(mark)
      count += 1
      cursor = index + search.length
      index = lower.indexOf(needleLower, cursor)
    }
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)))
    textNode.replaceWith(fragment)
  }
  return count
}

function flashNode(node) {
  node.scrollIntoView({ behavior: 'smooth', block: 'center' })
  node.classList.add('flash')
  setTimeout(() => node.classList.remove('flash'), 1200)
}

/**
 * Springt zu einer Fundstelle im Verlauf. Ist sie nicht geladen (der Drawer hält
 * nur die letzten 240 Nachrichten), wird das Fenster um die Stelle nachgeladen
 * und über dem Verlauf eingeblendet.
 */
async function scrollToSeq(seq, needle = '') {
  if (seq === null || seq === undefined) return
  // Liegt die Stelle nicht in den geladenen Nachrichten, die passende Seite holen.
  const id = state.detailId
  if (id !== null && state.transcript.id === id && !state.transcript.list.some((m) => m.seq === seq)) {
    await loadTranscript(id, { around: seq })
  }
  const node = document.querySelector(`#drawer [data-seq="${seq}"]`)
  if (node !== null) {
    // Auch im bereits geladenen Verlauf markieren, nicht nur scrollen.
    const marked = markInNode(node, needle)
    flashNode(node)
    // Ohne Markierung steckt das Wort tiefer, als der Verlauf zeigt (Texte sind
    // serverseitig gekürzt) — dann das Fenster um die Stelle nachladen.
    if (marked > 0 || String(needle ?? '').trim() === '') return
  }
  if (state.detailId === null) return
  try {
    const query = String(needle ?? '').trim()
    const data = await api(
      `/around?id=${encodeURIComponent(state.detailId)}&seq=${seq}${query === '' ? '' : `&q=${encodeURIComponent(query)}`}`,
    )
    const messages = data?.messages ?? []
    if (messages.length === 0) {
      toast(t('Zu dieser Stelle gibt es keinen lesbaren Text.'), 'error')
      return
    }
    document.querySelector('#drawer .hit-context')?.remove()
    const block = el(
      'div',
      { class: 'hit-context' },
      el(
        'div',
        { class: 'hit-head' },
        t('Fundstelle · seq {seq} (außerhalb der letzten 240 Nachrichten)', { seq }),
      ),
      ...messages.map((message) =>
        el(
          'div',
          {
            class: `msg ${message.kind}${message.seq === seq ? ' hit' : ''}`,
            dataset: { seq: String(message.seq ?? '') },
          },
          el(
            'div',
            { class: 'who' },
            el(
              'b',
              {},
              message.originLabel ??
                (message.kind === 'user' ? t('Nutzer') : message.kind === 'assistant' ? t('Assistent') : message.name ?? t('Werkzeug')),
            ),
            el('span', {}, fmtDate(message.time)),
          ),
          (() => {
            // Der Host liefert bereits ein Fenster um die Fundstelle; hier nur
            // noch eine Obergrenze für den Notfall.
            const body = String(message.text ?? '').slice(0, 4000) || t('(kein Text)')
            const marked = highlightMatch(body, needle)
            return el(message.kind === 'tool' ? 'pre' : 'p', {}, ...(Array.isArray(marked) ? marked : [marked]))
          })(),
        ),
      ),
    )
    const transcript = document.querySelector('#drawer .transcript')
    if (transcript === null) return
    transcript.prepend(block)
    flashNode(block)
  } catch (error) {
    toast(error.message, 'error')
  }
}

/** Verdichtungsmarken für die Liste nachladen; blockiert die Oberfläche nicht. */
async function loadCompactions() {
  try {
    const data = await api('/compactions')
    state.compactions = new Map(Object.entries(data?.sessions ?? {}))
    renderRows()
  } catch {
    /* Marken sind Beiwerk: ohne sie bleibt die Liste vollständig nutzbar. */
  }
}

function describeContext(session) {
  const context = session.context
  if (!context || !context.surfaceTokens) return '—'
  const window = context.contextWindow
  const tokens = t('{n} Token', { n: fmtNum(context.surfaceTokens) })
  if (!window) return tokens
  const percent = Math.round((context.surfaceTokens / window) * 100)
  const of = t('{n} von {m}', { n: fmtNum(context.surfaceTokens), m: fmtNum(window) })
  return `${of} (${percent}${getLang() === 'de' ? ' %' : '%'})`
}

function describeCompaction(session) {
  const list = Array.isArray(session.compactions) ? session.compactions : []
  if (list.length === 0) return t('keine — gesamter Verlauf im Kontext')
  const last = list[list.length - 1]
  const parts = []
  if (last.turn !== null && last.turn !== undefined) {
    parts.push(t('letzter Schnitt bei Runde {n}', { n: fmtNum(last.turn) }))
    if (last.replacedTurns) parts.push(t('Runden 1–{n} ersetzt', { n: fmtNum(last.replacedTurns) }))
  } else {
    parts.push(t('Zeitpunkt unbekannt'))
  }
  parts.push(t('Zusammenfassung ≈ {n} Token', { n: fmtNum(last.summaryTokens) }))
  if (list.length > 1) parts.push(t('{n} Schnitte insgesamt', { n: fmtNum(list.length) }))
  return parts.join(' · ')
}

function renderDetail() {
  const drawer = $('#drawer')
  const session = state.detail
  if (state.detailId === null || session === null) {
    drawer.hidden = true
    drawer.replaceChildren()
    return
  }
  drawer.hidden = false

  // Der Drawer wird beim 60-Sekunden-Refresh neu aufgebaut. Die Position wird
  // fortlaufend beim Scrollen mitgeschrieben, nicht beim Rendern abgelesen:
  // zwei Aufbauten kurz hintereinander würden sonst 0 lesen und 0 setzen.
  const sameSession = drawer.dataset.sessionId === session.id
  const scrollTop = sameSession && drawerScroll.id === session.id ? drawerScroll.top : 0

  const tags = session.tags ?? []
  const tagEditor = el(
    'div',
    { class: 'tag-editor' },
    ...tags.map((tag) =>
      tagChip(tag, {
        removable: true,
        onRemove: (value) => setTags(session.id, tags.filter((entry) => entry !== value)),
      }),
    ),
    el('input', {
      type: 'text',
      placeholder: t('Tag hinzufügen …'),
      list: 'known-tags',
      onkeydown: (event) => {
        if (event.key !== 'Enter') return
        const value = event.target.value.trim()
        if (value === '') return
        event.target.value = ''
        setTags(session.id, [...tags, value])
      },
    }),
  )

  const note = el('textarea', {
    class: 'note',
    placeholder: t('Notiz zu dieser Session …'),
    onblur: (event) => {
      if (event.target.value !== (session.note ?? '')) saveNote(session.id, event.target.value)
    },
  })
  note.value = session.note ?? ''

  const meta = el(
    'dl',
    { class: 'grid' },
    el('dt', {}, t('Projekt')),
    el('dd', {}, workspaceName(session)),
    el('dt', {}, t('Pfad')),
    el('dd', {}, session.cwd ?? '—'),
    el('dt', {}, t('Session-ID')),
    el('dd', {}, session.id),
    el('dt', {}, t('Angelegt')),
    el('dd', {}, fmtDate(session.createdAt)),
    el('dt', {}, t('Aktivität')),
    el('dd', {}, fmtDate(session.updatedAt)),
    el('dt', {}, t('Runden / Schritte')),
    el('dd', {}, `${fmtNum(session.stats?.turns ?? 0)} / ${fmtNum(session.stats?.steps ?? 0)}`),
    el('dt', {}, t('Kontext')),
    el('dd', {}, describeContext(session)),
    el('dt', {}, t('Verdichtung')),
    el(
      'dd',
      { title: session.compactions?.at(-1)?.head ?? '' },
      describeCompaction(session),
    ),
    el('dt', {}, t('Tokens')),
    el(
      'dd',
      {},
      `${fmtNum(session.tokens?.total ?? 0)}${t(' gesamt · ')}${fmtNum(session.tokens?.uncachedInput ?? 0)}${t(' Eingabe · ')}${fmtNum(session.tokens?.cacheRead ?? 0)}${t(' Cache · ')}${fmtNum(session.tokens?.output ?? 0)}${t(' Ausgabe')}`,
    ),
    el('dt', {}, t('Loggröße')),
    el('dd', {}, fmtBytes(session.sizeBytes)),
    el('dt', {}, t('Modell')),
    el('dd', {}, session.model ? `${session.model.provider ?? '—'} / ${session.model.model}` : '—'),
    el('dt', {}, t('Preset')),
    el('dd', {}, session.preset ?? '—'),
    el('dt', {}, t('Zustand')),
    el(
      'dd',
      {},
      [
        session.live ? t('offen') : t('geschlossen'),
        session.pinned ? t('gepinnt') : null,
        session.archived ? t('archiviert') : null,
        session.formatStatus ? `Format ${session.formatStatus}` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  )

  const hits = state.hits.get(session.id) ?? []
  const hitTotal = state.hitCounts.get(session.id) ?? hits.length
  const shownHits = hits.slice(0, 20)
  const hitBlock =
    hitTotal === 0
      ? null
      : el(
          'section',
          {},
          el('h3', { class: 'section' }, t('Treffer im Inhalt ({n})', { n: fmtNum(hitTotal) })),
          ...shownHits.map((hit) =>
            el(
              'div',
              { class: 'snippet' },
              el('div', {}, hit.snippet || t('(kein Text)')),
              el('div', { class: 'meta' }, `seq ${hit.seq ?? '?'} · ${hit.type ?? ''}`),
              el('button', { class: 'snippet-jump', onclick: () => scrollToSeq(hit.seq, state.query) }, t('Im Verlauf zeigen')),
            ),
          ),
          hitTotal > shownHits.length
            ? el('div', { class: 'snippet-more' }, t('… und {n} weitere Treffer', { n: fmtNum(hitTotal - shownHits.length) }))
            : null,
        )

  const loaded = state.transcript.id === session.id ? state.transcript.list : []
  const allMessages = loaded.length > 0 ? loaded : (session.messages ?? [])
  const visibleMessages = state.conversationOnly
    ? allMessages.filter(
        (message) =>
          message.kind === 'assistant' ||
          (message.kind === 'user' && (message.origin === undefined || message.origin === 'user')),
      )
    : allMessages

  // Reine Werkzeug-Runden zu einer Zeile bündeln; im Modus „Nur Unterhaltung"
  // entfallen sie ganz, weil sie nichts zur Unterhaltung beitragen.
  const transcriptRows = []
  for (const message of visibleMessages) {
    const calls = message.calls ?? []
    const toolOnly =
      message.kind === 'assistant' && String(message.text ?? '').trim() === '' && calls.length > 0
    if (toolOnly) {
      if (state.conversationOnly) continue
      const previous = transcriptRows[transcriptRows.length - 1]
      if (previous !== undefined && previous.kind === 'toolOnly') {
        previous.count += calls.length
        previous.names.push(...calls.map((call) => call.name))
        continue
      }
      transcriptRows.push({ kind: 'toolOnly', count: calls.length, names: calls.map((call) => call.name), time: message.time })
      continue
    }
    transcriptRows.push({ kind: 'message', message })
  }

  const transcript = state.detailLoading
    ? el('div', { class: 'empty' }, t('lade Verlauf …'))
    : el(
        'div',
        { class: 'transcript' },
        ...transcriptRows.map((row) => {
          if (row.kind === 'toolOnly') {
            const names = [...new Set(row.names)].slice(0, 6).join(', ')
            return el(
              'div',
              { class: 'msg tool-only' },
              el(
                'b',
                {},
                row.count === 1
                  ? t('{n} Werkzeugaufruf', { n: fmtNum(row.count) })
                  : t('{n} Werkzeugaufrufe', { n: fmtNum(row.count) }),
              ),
              names === '' ? null : el('span', {}, ` · ${names}`),
            )
          }
          const message = row.message
          if (message.kind === 'user') {
            return el(
              'div',
              { class: 'msg user', dataset: { seq: String(message.seq ?? '') } },
              el(
                'div',
                { class: 'who' },
                el('b', {}, message.originLabel ?? t('Nutzer')),
                el('span', {}, fmtClock(message.time)),
              ),
              el('p', {}, message.text),
            )
          }
          if (message.kind === 'assistant') {
            return el(
              'div',
              { class: 'msg', dataset: { seq: String(message.seq ?? '') } },
              el('div', { class: 'who' }, el('b', {}, t('Assistent')), el('span', {}, fmtClock(message.time))),
              el('p', {}, message.text || t('(keine Textausgabe)')),
              (message.calls ?? []).length === 0
                ? null
                : el(
                    'details',
                    { class: 'calls' },
                    el('summary', {}, t('{n} Werkzeugaufrufe', { n: fmtNum(message.calls.length) })),
                    el('div', {}, message.calls.map((call) => call.name).join(', ')),
                  ),
            )
          }
          return el(
            'div',
            { class: `msg tool${message.ok ? '' : ' err'}`, dataset: { seq: String(message.seq ?? '') } },
            el(
              'div',
              { class: 'who' },
              el('b', {}, message.name ?? t('Werkzeug')),
              el('span', {}, message.ok ? t('ok') : t('Fehler')),
              el('span', {}, fmtClock(message.time)),
            ),
            el('pre', {}, message.text || t('(keine Ausgabe)')),
          )
        }),
      )

  const findBlock = el(
    'section',
    {},
    el(
      'h3',
      { class: 'section', id: 'find-count' },
      findCounterText(),
    ),
    el('input', {
      type: 'search',
      class: 'turn-filter',
      id: 'find-input',
      placeholder: t('Im ganzen Verlauf suchen …'),
      value: state.fullQuery ?? '',
      oninput: (event) => scheduleFind(event.target.value),
    }),
    el(
      'div',
      { class: 'find-nav', hidden: state.fullHits.length === 0 },
      el('button', { type: 'button', class: 'ghost', onclick: () => stepFind(-1) }, t('‹ vorheriger')),
      el('button', { type: 'button', class: 'ghost', onclick: () => stepFind(1) }, t('nächster ›')),
    ),
    el('div', { class: 'turn-list', id: 'find-list' }),
  )

  const allTurns = Array.isArray(session.turns) ? session.turns : []
  const turnFilterValue = state.turnFilter ?? ''
  const matchingTurns = turnFilterValue.trim() === ''
    ? allTurns
    : allTurns.filter((entry) =>
        `${entry.turn} ${entry.prompt} ${entry.response}`.toLowerCase().includes(turnFilterValue.trim().toLowerCase()),
      )
  const turnsBlock =
    allTurns.length === 0
      ? null
      : el(
          'section',
          {},
          el(
            'h3',
            { class: 'section', id: 'turn-count' },
            matchingTurns.length === allTurns.length
              ? t('Runden ({n})', { n: fmtNum(allTurns.length) })
              : t('Runden · {shown} von {total}', {
                  shown: fmtNum(matchingTurns.length),
                  total: fmtNum(allTurns.length),
                }),
          ),
          el('input', {
            type: 'search',
            class: 'turn-filter',
            placeholder: t('Runden filtern …'),
            value: turnFilterValue,
            oninput: (event) => {
              state.turnFilter = event.target.value
              const list = $('#turn-list')
              if (list === null) return
              const filtered = matchingTurnsFrom(allTurns, event.target.value)
              renderTurnList(list, filtered, event.target.value)
              const counter = $('#turn-count')
              if (counter !== null) {
                counter.textContent =
                  filtered.length === allTurns.length
                    ? t('Runden ({n})', { n: fmtNum(allTurns.length) })
                    : t('Runden · {shown} von {total}', {
                        shown: fmtNum(filtered.length),
                        total: fmtNum(allTurns.length),
                      })
              }
            },
          }),
          el('div', { class: 'turn-list', id: 'turn-list' }),
        )

  if (state.drawerWidth > 0) drawer.style.width = `${state.drawerWidth}px`

  drawer.replaceChildren(
    el('div', {
      class: 'drawer-resizer',
      title: t('Breite ziehen'),
      onpointerdown: (event) => startDrawerResize(event),
    }),
    el(
      'div',
      { class: 'drawer-head' },
      el('h1', {}, session.title ?? session.id),
      el('div', { class: 'meta' }, session.id),
      el(
        'div',
        { class: 'drawer-actions' },
        el(
          'button',
          {
            onclick: () => openInHarness(session.id),
            title: t('Session im Harness öffnen und dort weiterarbeiten'),
          },
          t('Öffnen'),
        ),
        el('button', {
          onclick: async () => {
            const title = await askText({
              title: t('Session umbenennen'),
              value: session.title ?? '',
              okLabel: t('Umbenennen'),
            })
            if (title !== null) rename(session.id, title)
          },
        }, t('Umbenennen')),
        el('button', {
          onclick: () => setPinned([session.id], !session.pinned),
        }, session.pinned ? t('Pin lösen') : t('Pinnen')),
        el('button', {
          onclick: () => setArchived([session.id], !session.archived),
        }, session.archived ? t('Zurückholen') : t('Archivieren')),
        el(
          'a',
          {
            class: 'link',
            href: `${BASE}/read?id=${encodeURIComponent(session.id)}&download=1${state.conversationOnly ? '&clean=1' : ''}`,
            title: t('Lesefassung als HTML herunterladen — im Browser geöffnet funktioniert dort Strg+F'),
          },
          t('HTML für Browser'),
        ),
        el(
          'a',
          {
            class: 'link',
            href: `${BASE}/briefing?id=${encodeURIComponent(session.id)}`,
            title: t('Rohmaterial für eine neue Unterhaltung: letzte Anfragen, offene ToDos, Kontext'),
          },
          t('Briefing'),
        ),
        el(
          'a',
          {
            class: 'link',
            href: `${BASE}/export?id=${encodeURIComponent(session.id)}&format=md${state.conversationOnly ? '&clean=1' : ''}`,
            title: t('Markdown-Transkript herunterladen — folgt dem Umschalter „Nur Unterhaltung"'),
          },
          t('Markdown'),
        ),
        el('a', { class: 'link', href: `${BASE}/export?id=${encodeURIComponent(session.id)}&format=jsonl` }, t('JSONL')),
        el('button', {
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(session.id)
              toast(t('Session-ID kopiert.'))
            } catch {
              toast(t('Kopieren nicht möglich.'), 'error')
            }
          },
        }, t('ID kopieren')),
        el('button', { class: 'danger', onclick: () => confirmDelete([session.id]) }, t('Löschen')),
        el(
          'button',
          {
            class: 'danger subtle',
            title: t('Ohne Papierkorb: Dateien sofort und unwiderruflich entfernen'),
            onclick: () => confirmDestroySessions([session.id]),
          },
          t('Vernichten'),
        ),
      ),
      el('button', { class: 'icon-btn drawer-close', onclick: closeDetail, title: t('Schließen (Esc)') }, '×'),
    ),
    el(
      'div',
      { class: 'drawer-body' },
      meta,
      el(
        'section',
        {},
        el(
          'h3',
          { class: 'section' },
          `Geplante Erinnerungen${(session.reminders ?? []).length === 0 ? '' : ` (${session.reminders.length})`}`,
        ),
        (session.reminders ?? []).length === 0
          ? el('div', { class: 'hint' }, t('Keine aktiven Erinnerungen im Schedule-Store.'))
          : el(
              'ul',
              { class: 'reminders' },
              ...(session.reminders ?? []).map((entry) =>
                el(
                  'li',
                  { title: entry.scope ?? '' },
                  entry.title,
                  entry.when === '' ? '' : ` — ${fmtWhen(entry.when)}`,
                  entry.scope === '' || entry.scope.startsWith('unbekannt')
                    ? ''
                    : el('span', { class: 'hint' }, ` (${entry.scope})`),
                ),
              ),
            ),
      ),
      turnsBlock,
      findBlock,
      el('h3', { class: 'section' }, t('Tags')),
      tagEditor,
      el('h3', { class: 'section' }, t('Notiz')),
      note,
      hitBlock,
      el(
        'label',
        { class: 'toggle conversation-toggle', title: t('Nur deine Anfragen und die Antworten zeigen — ohne Systemkontext, Skills und Werkzeugausgaben') },
        el('input', {
          type: 'checkbox',
          checked: state.conversationOnly,
          onchange: (event) => {
            state.conversationOnly = event.target.checked
            try {
              localStorage.setItem('dsh.sessionManager.conversationOnly', event.target.checked ? '1' : '0')
            } catch {
              /* Merken ist Komfort. */
            }
            renderDetail()
          },
        }),
        el('span', {}, t('Nur Unterhaltung')),
      ),
      el(
        'h3',
        { class: 'section' },
        `${t('Verlauf')}${session.truncated ? t(' (gekürzt)') : ''}${state.conversationOnly ? t(' · gefiltert') : ''}`,
      ),
      state.transcript.id === session.id && state.transcript.hasMore
        ? el(
            'button',
            {
              class: 'ghost load-older',
              disabled: state.transcript.loading,
              onclick: async () => {
                const body = $('#drawer .drawer-body')
                const beforeHeight = body === null ? 0 : body.scrollHeight
                const beforeTop = body === null ? 0 : body.scrollTop
                await loadAllTranscript(session.id)
                // Eingefügter Inhalt oberhalb verschiebt den Blick: Differenz
                // nachziehen, damit dieselbe Stelle sichtbar bleibt.
                const after = $('#drawer .drawer-body')
                if (after !== null && beforeHeight > 0) {
                  after.scrollTop = beforeTop + (after.scrollHeight - beforeHeight)
                }
              },
            },
            state.transcript.loading
              ? t('lade den restlichen Verlauf …')
              : state.transcript.total > 0
                ? t('Restliche {n} Nachrichten laden ({shown} von {total})', {
                    n: fmtNum(Math.max(0, state.transcript.total - state.transcript.list.length)),
                    shown: fmtNum(state.transcript.list.length),
                    total: fmtNum(state.transcript.total),
                  })
                : t('Ältere Nachrichten laden'),
          )
        : null,
      session.truncated && state.transcript.id !== session.id
        ? el(
            'div',
            { class: 'hint' },
            t('Hier stehen nur die letzten 240 Nachrichten. Für den vollen Verlauf bitte exportieren — „Markdown" oder „HTML für Browser" enthalten alles.'),
          )
        : null,
      transcript,
    ),
  )

  // Ohne Runden gibt es den Block nicht — dann auch nicht nach ihm suchen.
  if (turnsBlock !== null) renderTurnList($('#turn-list'), matchingTurns, turnFilterValue)
  renderFindResults()

  drawer.dataset.sessionId = session.id
  const nextBody = drawer.querySelector('.drawer-body')
  if (nextBody !== null) {
    // Position laufend mitschreiben, damit kein Aufbau sie verlieren kann.
    nextBody.addEventListener('scroll', () => {
      if (nextBody.scrollTop > 0) drawerScroll = { id: session.id, top: nextBody.scrollTop }
    })
    if (sameSession && scrollTop > 0) {
      // Erst nach dem Layout setzen: direkt nach dem Einfügen ist scrollHeight
      // oft noch kleiner, der Wert würde auf 0 gekappt.
      nextBody.scrollTop = scrollTop
      requestAnimationFrame(() => {
        nextBody.scrollTop = scrollTop
      })
    }
  }
}

// ---------------------------------------------------------------- Aufräumen

const CLEANUP_PRESETS = [
  { id: 'blank', label: t('Leere Sessions'), hint: t('Sessions ohne eine einzige Runde.') },
  {
    id: 'unused',
    label: t('Ohne Nutzer-Prompt'),
    hint: t('Sessions, in denen nie du geschrieben hast — auch automatische Läufe (Ziele, Zeitpläne).'),
  },
  { id: 'stale', label: t('Alt & ungetaggt'), hint: t('Älter als die gewählte Zahl Tage und ohne Tag.') },
  { id: 'large', label: t('Große alte Logs'), hint: t('Größer als die gewählte Zahl MB und älter als die Zahl Tage.') },
]

/** Kandidaten nach dem gewählten Kriterium. Laufende Sessions sind immer ausgenommen. */
function cleanupCandidates() {
  const days = Math.max(1, Number(state.cleanup.days) || 30)
  const megabytes = Math.max(1, Number(state.cleanup.megabytes) || 25)
  const cutoff = Date.now() - days * 86_400_000
  const found = []
  for (const session of state.all) {
    if (session.live) continue
    let reason = null
    switch (state.cleanup.preset) {
      case 'blank':
        if ((session.stats?.turns ?? 0) === 0) reason = t('keine Runden')
        break
      case 'unused':
        if (session.lastPromptAt === null) reason = t('nie benutzt')
        break
      case 'stale':
        if ((session.updatedAt ?? 0) < cutoff && (session.tags ?? []).length === 0) {
          reason = t('älter als {n} Tage · ohne Tag', { n: days })
        }
        break
      case 'large':
        if ((session.sizeBytes ?? 0) > megabytes * 1_000_000 && (session.updatedAt ?? 0) < cutoff) {
          reason = t('{size} · älter als {n} Tage', { size: fmtBytes(session.sizeBytes), n: days })
        }
        break
      default:
        break
    }
    if (reason !== null) found.push({ session, reason })
  }
  return found.sort((a, b) =>
    state.cleanup.preset === 'large'
      ? (b.session.sizeBytes ?? 0) - (a.session.sizeBytes ?? 0)
      : a.session.updatedAt - b.session.updatedAt,
  )
}

function openCleanup() {
  state.cleanup.selected.clear()
  $('#cleanup-drawer').hidden = false
  renderCleanup()
}

function closeCleanup() {
  $('#cleanup-drawer').hidden = true
}

function renderCleanup() {
  $('#cleanup-presets').replaceChildren(
    ...CLEANUP_PRESETS.map((preset) =>
      el(
        'button',
        {
          class: `chip preset${state.cleanup.preset === preset.id ? ' active' : ''}`,
          onclick: () => {
            state.cleanup.preset = preset.id
            state.cleanup.selected.clear()
            renderCleanup()
          },
        },
        preset.label,
      ),
    ),
  )

  const active = CLEANUP_PRESETS.find((preset) => preset.id === state.cleanup.preset)
  const controls = [el('div', { class: 'cleanup-hint' }, active?.hint ?? '')]
  if (state.cleanup.preset === 'stale' || state.cleanup.preset === 'large') {
    controls.push(
      el('label', {}, t('älter als ')),
      el('input', {
        type: 'number',
        min: '1',
        value: String(state.cleanup.days),
        onchange: (event) => {
          state.cleanup.days = Math.max(1, Number(event.target.value) || 30)
          renderCleanup()
        },
      }),
      el('span', {}, t('Tage')),
    )
  }
  if (state.cleanup.preset === 'large') {
    controls.push(
      el('label', {}, t('größer als ')),
      el('input', {
        type: 'number',
        min: '1',
        value: String(state.cleanup.megabytes),
        onchange: (event) => {
          state.cleanup.megabytes = Math.max(1, Number(event.target.value) || 25)
          renderCleanup()
        },
      }),
      el('span', {}, 'MB'),
    )
  }
  $('#cleanup-controls').replaceChildren(...controls)
  renderCleanupBody()
}

function renderCleanupBody() {
  const candidates = cleanupCandidates()
  const valid = new Set(candidates.map((entry) => entry.session.id))
  for (const id of [...state.cleanup.selected]) if (!valid.has(id)) state.cleanup.selected.delete(id)

  const bytes = candidates
    .filter((entry) => state.cleanup.selected.has(entry.session.id))
    .reduce((sum, entry) => sum + (entry.session.sizeBytes ?? 0), 0)

  $('#cleanup-summary').textContent =
    candidates.length === 0
      ? t('Keine Kandidaten für dieses Kriterium.')
      : t('{n} Kandidaten · {size} gesamt · {m} gewählt ({size2})', {
          n: fmtNum(candidates.length),
          size: fmtBytes(candidates.reduce((sum, entry) => sum + (entry.session.sizeBytes ?? 0), 0)),
          m: fmtNum(state.cleanup.selected.size),
          size2: fmtBytes(bytes),
        })

  $('#cleanup-list').replaceChildren(
    ...candidates.map(({ session, reason }) =>
      el(
        'label',
        { class: 'cleanup-row' },
        el('input', {
          type: 'checkbox',
          checked: state.cleanup.selected.has(session.id),
          onchange: (event) => {
            if (event.target.checked) state.cleanup.selected.add(session.id)
            else state.cleanup.selected.delete(session.id)
            renderCleanupBody()
          },
        }),
        el(
          'div',
          { class: 'info' },
          el('div', { class: 't' }, session.title),
          el(
            'div',
            { class: 'r' },
            t('{reason} · zuletzt {when}', { reason, when: fmtAge(session.updatedAt) }),
          ),
        ),
        el('span', { class: 'r' }, fmtBytes(session.sizeBytes)),
      ),
    ),
  )

  const button = $('#cleanup-delete')
  button.textContent =
    state.cleanup.selected.size > 0
      ? t('In den Papierkorb ({n})', { n: state.cleanup.selected.size })
      : t('In den Papierkorb')
  button.disabled = state.cleanup.selected.size === 0
}

// ---------------------------------------------------------------- Papierkorb

function openTrash() {
  $('#trash-drawer').hidden = false
  renderTrash()
}

function closeTrash() {
  $('#trash-drawer').hidden = true
}

let modalAction = null
let modalCancel = null

function closeModal() {
  const cancel = modalCancel
  modalAction = null
  modalCancel = null
  $('#modal').hidden = true
  cancel?.()
}

/**
 * Textdialog über demselben Modal. `window.prompt` gibt es in Electron nicht —
 * deshalb dieser Weg statt der Browser-Eingabe.
 */
function askText({ title, value = '', okLabel = t('Übernehmen'), label = t('Neuer Titel') }) {
  return new Promise((resolve) => {
    $('#modal-title').textContent = title
    $('#modal-text').textContent = ''
    const typing = $('#modal-typing')
    typing.hidden = false
    $('#modal-typing-text').textContent = label
    const input = $('#modal-input')
    input.value = value
    const ok = $('#modal-ok')
    ok.className = ''
    ok.textContent = okLabel
    ok.disabled = value.trim() === ''
    input.oninput = () => {
      ok.disabled = input.value.trim() === ''
    }
    modalAction = () => {
      const result = input.value.trim()
      resolve(result === '' ? null : result)
    }
    modalCancel = () => resolve(null)
    input.onkeydown = (event) => {
      if (event.key === 'Enter' && !ok.disabled) {
        event.preventDefault()
        ok.click()
      }
    }
    $('#modal').hidden = false
    input.focus()
    input.select()
  })
}

/**
 * Ein Bestätigungsdialog für alle destruktiven Aktionen.
 * token: null = ein Klick genügt; sonst muss das Wort exakt getippt werden.
 */
function openConfirm({ title, text, token = null, okLabel = t('Löschen'), action }) {
  $('#modal-title').textContent = title
  $('#modal-text').textContent = text
  const typing = $('#modal-typing')
  typing.hidden = token === null
  if (token !== null) {
    $('#modal-typing-text').innerHTML = t('Zum Bestätigen <code>{token}</code> eingeben', { token })
  }
  const input = $('#modal-input')
  input.value = ''
  const ok = $('#modal-ok')
  ok.className = 'danger'
  ok.textContent = okLabel
  ok.disabled = token !== null
  input.oninput = () => {
    ok.disabled = token !== null && input.value.trim().toUpperCase() !== token
  }
  modalAction = action
  modalCancel = null
  $('#modal').hidden = false
  if (token !== null) input.focus()
  else ok.focus()
}

function describeSessions(ids) {
  return ids
    .map((id) => state.all.find((session) => session.id === id))
    .filter(Boolean)
}

function confirmDelete(ids) {
  const selected = describeSessions(ids)
  const bulk = ids.length > 1
  const names = selected
    .slice(0, 3)
    .map((session) => `„${session.title}“`)
    .join(', ')
  const children = state.all.filter(
    (session) => session.parentSession && ids.includes(session.parentSession) && !ids.includes(session.id),
  )
  const childHint =
    children.length > 0
      ? t(' {n} Untersitzung(en) bleiben erhalten und müssen separat gelöscht werden.', {
          n: children.length,
        })
      : ''

  openConfirm({
    title: bulk ? t('{n} Sessions löschen?', { n: ids.length }) : t('Session löschen?'),
    text: bulk
      ? `${t('{names} wandern in den Papierkorb. Zurückholen ist jederzeit möglich.', {
          names: `${names}${selected.length > 3 ? ' …' : ''}`,
        })}${childHint}`
      : `${t('{names} wandert in den Papierkorb. Zurückholen ist jederzeit möglich.', {
          names: names || ids[0],
        })}${childHint}`,
    token: bulk ? t('LÖSCHEN') : null,
    okLabel: t('In den Papierkorb'),
    action: async () => {
      const titles = Object.fromEntries(selected.map((session) => [session.id, session.title]))
      const result = await mutate('/delete', { ids, titles }, t('In den Papierkorb verschoben.'))
      const blocked = []
      for (const entry of result?.results ?? []) {
        if (!entry.ok && entry.code === 'open') blocked.push(entry)
        else if (!entry.ok) toast(`${entry.id.slice(0, 16)}…: ${entry.error}`, 'error')
      }
      state.selected.clear()
      render()
      if (blocked.length > 0) offerCloseAndRetry('/delete', blocked, { titles }, t('In den Papierkorb verschoben.'))
    },
  })
}

/**
 * Zweite Runde für Sessions, die Harness noch im Speicher hält: erst schließen,
 * dann löschen — nur nach ausdrücklicher Bestätigung.
 */
function offerCloseAndRetry(path, failed, extra, doneMessage) {
  const ids = failed.map((entry) => entry.id)
  openConfirm({
    title:
      ids.length > 1
        ? t('{n} Sessions sind geladen', { n: ids.length })
        : t('Session ist im Speicher geladen'),
    text: t(
      'Harness hält diese Session(s) noch im Betrieb, deshalb wurden die Dateien nicht angefasst. Sie werden jetzt geschlossen und anschließend gelöscht — auch eine abgebrochene Runde wird dabei beendet. Ein laufender Auftrag in dieser Session wird also abgeschnitten.',
    ),
    okLabel: t('Schließen und löschen'),
    action: async () => {
      try {
        const result = await api(path, { method: 'POST', body: { ids, closeIfOpen: true, ...extra } })
        let failedAgain = 0
        for (const entry of result?.results ?? []) {
          if (!entry.ok) {
            failedAgain += 1
            toast(`${entry.id.slice(0, 16)}…: ${entry.error}`, 'error')
          }
        }
        if (failedAgain === 0 && doneMessage) toast(doneMessage)
        await load({ quiet: true })
        render()
      } catch (error) {
        toast(error.message, 'error')
      }
    },
  })
}

/** Ultimate Kill: Dateien sofort entfernen, ohne Papierkorb. */
function confirmDestroySessions(ids) {
  const selected = describeSessions(ids)
  const names = selected
    .slice(0, 3)
    .map((session) => `„${session.title}“`)
    .join(', ')
  openConfirm({
    title: ids.length > 1 ? t('{n} Sessions vernichten?', { n: ids.length }) : t('Session vernichten?'),
    text: t(
      '{names} — Log, Sperrdatei und Projektions-Cache werden sofort und unwiderruflich entfernt. Kein Papierkorb, keine Wiederherstellung.',
      { names: `${names || ids[0]}${selected.length > 3 ? ' …' : ''}` },
    ),
    token: 'KILL',
    okLabel: t('Vernichten'),
    action: async () => {
      const result = await mutate('/destroy', { ids }, null)
      let freed = 0
      const blocked = []
      for (const entry of result?.results ?? []) {
        if (entry.ok) freed += entry.freedBytes ?? 0
        else if (entry.code === 'open') blocked.push(entry)
        else toast(`${entry.id.slice(0, 16)}…: ${entry.error}`, 'error')
      }
      if (freed > 0) toast(t('Vernichtet · {size} freigegeben.', { size: fmtBytes(freed) }))
      state.selected.clear()
      if (state.detailId !== null && ids.includes(state.detailId)) closeDetail()
      render()
      if (blocked.length > 0) offerCloseAndRetry('/destroy', blocked, {}, null)
    },
  })
}

function confirmDestroyTrash(entry) {
  openConfirm({
    title: t('Endgültig löschen?'),
    text: t(
      '„{title}“ wird mit allen Dateien aus dem Papierkorb entfernt. Danach ist nichts mehr wiederherstellbar.',
      { title: entry.title ?? entry.id },
    ),
    token: 'KILL',
    okLabel: t('Endgültig löschen'),
    action: async () => {
      const result = await mutate('/purge', { trashId: entry.trashId }, null)
      toast(t('Endgültig gelöscht · {size} freigegeben.', { size: fmtBytes(result?.freedBytes ?? 0) }))
      renderTrash()
    },
  })
}

function renderTrash() {
  const list = $('#trash-list')
  if (state.trash.length === 0) {
    list.replaceChildren(el('div', { class: 'empty' }, t('Der Papierkorb ist leer.')))
    return
  }
  list.replaceChildren(
    ...state.trash.map((entry) =>
      el(
        'div',
        { class: 'trash-row' },
        el(
          'div',
          { class: 'info' },
          el('div', { class: 't', title: entry.id }, entry.title ?? entry.id),
          el('div', { class: 'd' }, `${fmtDate(entry.deletedAt)} · ${fmtBytes(entry.sizeBytes)}`),
        ),
        el(
          'button',
          {
            onclick: async () => {
              await mutate('/restore', { trashId: entry.trashId }, t('Wiederhergestellt.'))
              renderTrash()
            },
          },
          t('Zurückholen'),
        ),
        el('button', { class: 'danger', onclick: () => confirmDestroyTrash(entry) }, t('Endgültig')),
      ),
    ),
  )
}

// ---------------------------------------------------------------- Sprache

const STATIC_ATTRS = [
  ['title', 'i18nTitle'],
  ['placeholder', 'i18nPlaceholder'],
  ['aria-label', 'i18nAriaLabel'],
]

/** Übersetzt die statischen Teile aus index.html. Die deutschen Texte stehen
 *  als data-i18n-Merkmal am Knoten — dadurch ist jeder Wechsel wiederholbar. */
function applyStaticTranslations() {
  for (const node of $$('[data-i18n]')) {
    // Nur Blätter: sonst würden Symbol und Zähler mitgelöscht.
    if (node.children.length > 0) continue
    node.textContent = t(node.dataset.i18n)
  }
  for (const [attribute, key] of STATIC_ATTRS) {
    for (const node of $$(`[data-i18n-${attribute}]`)) {
      node.setAttribute(attribute, t(node.dataset[key]))
    }
  }
}

function updateLangButton() {
  const lang = getLang()
  for (const span of $$('#lang-btn [data-lang]')) {
    span.classList.toggle('active', span.dataset.lang === lang)
  }
}

/** Nach einem Sprachwechsel alles neu zeichnen, was Text enthält. */
function applyLanguage() {
  document.documentElement.lang = getLang()
  document.title = t('Sitzungen')
  applyStaticTranslations()
  updateLangButton()
  render()
  if (state.detailId !== null) renderDetail()
  if (!$('#cleanup-drawer').hidden) renderCleanup()
  if (!$('#trash-drawer').hidden) renderTrash()
}

// ---------------------------------------------------------------- Events

function bind() {
  $('#search').addEventListener('input', (event) => {
    state.query = event.target.value
    // Treffer gehören immer zur abgeschickten Suche, nicht zum halb getippten Text.
    state.hits = new Map()
    state.hitCounts = new Map()
    derive()
    render()
  })

  $('#search').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && state.deep) {
      event.preventDefault()
      deepSearch()
    }
  })

  $('#deep').addEventListener('change', (event) => {
    state.deep = event.target.checked
    state.hits = new Map()
    state.hitCounts = new Map()
    render()
    if (state.deep && state.query.trim().length >= 2) deepSearch()
  })

  $('#sort').addEventListener('change', (event) => {
    state.sort = event.target.value
    derive()
    render()
  })

  $('#refresh').addEventListener('click', () => load())

  $('#lang-btn').addEventListener('click', () => {
    setLang(getLang() === 'de' ? 'en' : 'de')
    applyLanguage()
  })

  $('#cleanup-btn').addEventListener('click', openCleanup)
  $('#cleanup-close').addEventListener('click', closeCleanup)
  $('#cleanup-all').addEventListener('click', () => {
    for (const entry of cleanupCandidates()) state.cleanup.selected.add(entry.session.id)
    renderCleanupBody()
  })
  $('#cleanup-none').addEventListener('click', () => {
    state.cleanup.selected.clear()
    renderCleanupBody()
  })
  $('#cleanup-delete').addEventListener('click', () => {
    const ids = [...state.cleanup.selected]
    if (ids.length === 0) return
    confirmDelete(ids)
  })

  $('#repair-btn')?.addEventListener('click', () => void repairDisplay())
  $('#trash-btn').addEventListener('click', openTrash)
  $('#trash-close').addEventListener('click', closeTrash)
  $('#modal-cancel').addEventListener('click', closeModal)
  $('#modal-ok').addEventListener('click', async () => {
    const action = modalAction
    // OK ist keine Abbruchsituation: sonst löst closeModal den Dialog als
    // abgebrochen auf, bevor die Aktion den eingegebenen Wert zurückgeben kann.
    modalCancel = null
    closeModal()
    await action?.()
  })
  $('#modal').addEventListener('click', (event) => {
    if (event.target === $('#modal')) closeModal()
  })

  $('#select-visible').addEventListener('click', () => {
    for (const session of state.filtered) state.selected.add(session.id)
    render()
  })

  $('#clear-selection').addEventListener('click', () => {
    state.selected.clear()
    render()
  })

  document.addEventListener('keydown', (event) => {
    const tag = document.activeElement?.tagName
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    if (event.key === '/' && !typing) {
      event.preventDefault()
      $('#search').focus()
    }
    if (event.key === 'Escape') {
      if (!$('#modal').hidden) closeModal()
      else if (!$('#cleanup-drawer').hidden) closeCleanup()
      else if (!$('#trash-drawer').hidden) closeTrash()
      else if (state.detailId !== null) closeDetail()
      else if (typing) document.activeElement.blur()
    }
  })

  $('#bulkbar').addEventListener('click', (event) => {
    const action = event.target.closest('button')?.dataset.bulk
    if (action === undefined) return
    const ids = [...state.selected]
    if (ids.length === 0) return
    if (action === 'pin') setPinned(ids, true)
    else if (action === 'unpin') setPinned(ids, false)
    else if (action === 'archive') setArchived(ids, true)
    else if (action === 'delete') confirmDelete(ids)
    else if (action === 'unarchive') setArchived(ids, false)
    else if (action === 'tag-add' || action === 'tag-remove') {
      const value = $('#bulk-tag').value.trim()
      if (value === '') {
        toast(t('Erst einen Tag ins Feld schreiben.'), 'error')
        return
      }
      if (action === 'tag-add') bulkTags([value], [])
      else bulkTags([], [value])
    }
    else if (action === 'clear') {
      state.selected.clear()
      render()
    }
    if (action !== 'clear') $('#bulk-tag').value = ''
  })

  setInterval(() => void load({ quiet: true }), REFRESH_MS)
}

document.documentElement.lang = getLang()
document.title = t('Sitzungen')
applyStaticTranslations()
updateLangButton()
bind()
load()
void loadCompactions()
