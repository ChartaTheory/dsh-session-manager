// Rauchtest: fährt den Host-Handler gegen einen echten Projektions-Cache und
// echte Session-Artefakte, aber mit gefälschten Schreibdiensten. Es wird
// nichts in ~/.dsh geschrieben — der Sidecar landet in einem Temp-Home.
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { handleRequest, createDeps } from '../lib/index.js'

// Vollständig eigenständig: alle Daten kommen aus Fixtures im Temp-Home.
// Kein Zugriff auf ~/.dsh, damit der Test auf jedem Rechner läuft.
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsm-test-'))
const workspace = '/tmp/dsm-workspace'

const ids = [
  'session-aaaa0000-1111-2222-3333-444455556666',
  'session-bbbb0000-1111-2222-3333-444455556666',
]

const fixtureEvents = [
  { type: 'session/title', seq: 0, time: 1796246276603, data: { title: 'Testtitel', messageSeqs: [], source: { kind: 'user' } } },
  { type: 'turn/start', seq: 1, time: 1796246276603, data: { turn: 1 } },
  {
    type: 'user/message',
    seq: 2,
    time: 1796246276603,
    data: { role: 'user', content: [{ type: 'text', text: 'Hallo aus der Fixture' }], source: { kind: 'user' } },
  },
  {
    type: 'assistant/message',
    seq: 3,
    time: 1796246276603,
    data: {
      turn: 1,
      step: 1,
      message: { role: 'assistant', content: [{ type: 'text', text: 'Antwort' }, { type: 'tool-call', id: 'call_1', name: 'bash' }] },
    },
  },
  {
    type: 'tool/result',
    seq: 4,
    time: 1796246276603,
    data: { turn: 1, step: 1, toolCallId: 'call_1', isError: false, content: [{ type: 'text', text: 'ok' }] },
  },
]

/** Legt Log und Projektion für eine Session an. */
async function writeSession(id, title, events) {
  const dir = path.join(temp, 'sessions', '--fixture--', id)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'session.v4.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
  const projDir = path.join(temp, 'storages', 'session_projcache', 'sessions')
  await fs.mkdir(projDir, { recursive: true })
  await fs.writeFile(
    path.join(projDir, `${id}.json`),
    JSON.stringify({
      version: 4,
      record: {
        identity: { formatVersion: 4, createdAt: 1796246276603, cwd: workspace, isSeeded: false, inheritedEventCount: 0 },
        rows: { title: { ver: 1, seq: 0, val: title } },
      },
    }),
    'utf8',
  )
}

await writeSession(ids[0], 'Testtitel', fixtureEvents)
await writeSession(ids[1], 'Zweite Session', [
  { type: 'session/title', seq: 0, time: 1796246276603, data: { title: 'Zweite Session', source: { kind: 'user' } } },
  {
    type: 'user/message',
    seq: 1,
    time: 1796246276603,
    data: { role: 'user', content: [{ type: 'text', text: 'Anderer Inhalt' }], source: { kind: 'user' } },
  },
])

const fixtureId = ids[0]

const events = [
  { type: 'session/title', seq: 0, time: 1796246276603, data: { title: 'Testtitel', messageSeqs: [], source: { kind: 'user' } } },
  { type: 'turn/start', seq: 1, time: 1796246276603, data: { turn: 1 } },
  { type: 'user/message', seq: 2, time: 1796246276603, data: { role: 'user', content: [{ type: 'text', text: 'Hallo Welt' }], source: { kind: 'user' } } },
  {
    type: 'assistant/message',
    seq: 3,
    time: 1796246276603,
    data: {
      turn: 1,
      step: 1,
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Antwort' },
          { type: 'tool-call', id: 'call_1', name: 'bash' },
        ],
      },
    },
  },
  { type: 'tool/result', seq: 4, time: 1796246276603, data: { turn: 1, step: 1, toolCallId: 'call_1', isError: false, content: [{ type: 'text', text: 'ok' }] } },
]

const appended = []
const pinned = []
const archived = []
const ctx = {
  get(name) {
    if (name === 'sessionQuery') {
      return {
        listSessions: async () =>
          ids.map((id) => ({ header: { id, cwd: workspace, createdAt: 1796246276603 }, live: false, persisted: true })),
        readSession: async () => ({ session: { id: ids[0], cwd: workspace }, inheritedEventCount: 0, events }),
        filterEvents: async (id, filters) => {
          assert.ok(Array.isArray(filters), 'filterEvents erwartet ein Filter-Array')
          assert.equal(filters[0].kind, 'text')
          assert.equal(typeof filters[0].text, 'string')
          return [{ seq: 3, type: 'assistant/message', time: 1796246276603, text: `Treffer für ${filters[0].text}` }]
        },
      }
    }
    if (name === 'workspaceRegistry') {
      return {
        list: () => [{ id: 'w1', title: 'test-workspace', path: workspace, sessionIds: [...ids] }],
        pinnedSessionIds: [],
        archivedSessionIds: [],
        pinSession: async (id) => void pinned.push(id),
        unpinSession: async (id) => void pinned.push(`-${id}`),
        archiveSession: async (id) => void archived.push(id),
        unarchiveSession: async (id) => void archived.push(`-${id}`),
      }
    }
    if (name === 'sessionPersistence') {
      return {
        open: async () => ({
          read: async () => ({ events }),
          append: async (batch) => void appended.push(...batch),
          flush: async () => {},
          close: async () => {},
        }),
        stat: async () => ({ eventCount: events.length }),
      }
    }
    return undefined
  },
}

const deps = createDeps(temp)
const server = http.createServer((req, res) => void handleRequest(ctx, deps, req, res))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/api/session-manager`

const get = async (path, init) => {
  const response = await fetch(`${base}${path}`, init)
  return { status: response.status, type: response.headers.get('content-type') ?? '', body: await response.text() }
}

try {
  const health = await get('/health')
  assert.equal(health.status, 200)
  assert.match(health.body, /"ok":true/)

  const app = await get('/app')
  assert.equal(app.status, 200)
  assert.match(app.body, /<title>Sitzungen<\/title>/)

  const css = await get('/app.css')
  assert.equal(css.status, 200)

  const langFile = await get('/i18n.js')
  assert.equal(langFile.status, 200)
  assert.match(langFile.type, /javascript/)
  assert.match(langFile.body, /export function t/)
  const langJson = await get('/i18n.json')
  assert.equal(langJson.status, 200)
  const translations = JSON.parse(langJson.body)
  assert.ok(Object.keys(translations).length > 100, 'Wörterbuch muss gefüllt sein')
  assert.equal(translations['Sitzungen'], 'Sessions')
  assert.match(app.body, /data-i18n="Sitzungen"/, 'statische Texte brauchen ein Merkmal')
  assert.match(app.body, /id="lang-btn"/, 'Umschalter DE · EN fehlt')

  const state = await get('/state')
  assert.equal(state.status, 200)
  const parsed = JSON.parse(state.body)
  assert.equal(parsed.sessions.length, ids.length)
  assert.ok(parsed.sessions.every((session) => typeof session.title === 'string' && session.title.length > 0))
  assert.ok(parsed.sessions.every((session) => typeof session.tokens.total === 'number'))
  assert.equal(parsed.workspaces[0].title, 'test-workspace')

  const detail = await get(`/session?id=${encodeURIComponent(ids[0])}`)
  const detailBody = JSON.parse(detail.body)
  assert.equal(detailBody.turns, 1)
  assert.equal(detailBody.title, 'Testtitel')
  assert.equal(detailBody.messages.length, 3)
  assert.equal(detailBody.tools[0].name, 'bash')

  const tags = await get('/tags', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: ids[0], tags: ['prüfung', 'wichtig', 'prüfung'] }),
  })
  assert.equal(tags.status, 200)
  assert.deepEqual(JSON.parse(tags.body).tags, ['prüfung', 'wichtig'])
  const sidecar = JSON.parse(await fs.readFile(path.join(temp, 'storages', 'session-manager.json'), 'utf8'))
  assert.deepEqual(sidecar.tags[ids[0]], ['prüfung', 'wichtig'])

  const note = await get('/note', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: ids[0], note: 'Erinnerung' }),
  })
  assert.equal(note.status, 200)

  const rename = await get('/rename', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: ids[0], title: '  Neuer   Titel  ' }),
  })
  assert.equal(rename.status, 200)
  assert.equal(appended.length, 1)
  assert.equal(appended[0].type, 'session/title')
  assert.equal(appended[0].seq, events.length)
  assert.deepEqual(appended[0].data, { title: 'Neuer Titel', messageSeqs: [], source: { kind: 'user' } })

  const pin = await get('/pin', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: [ids[0]], value: true }),
  })
  assert.equal(pin.status, 200)
  assert.deepEqual(pinned, [ids[0]])

  const archive = await get('/archive', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: [ids[0]], value: true }),
  })
  assert.equal(archive.status, 200)
  assert.deepEqual(archived, [ids[0]])

  const search = await get('/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query: 'Hallo', ids: [fixtureId] }),
  })
  assert.equal(search.status, 200)
  const searchBody = JSON.parse(search.body)
  assert.equal(searchBody.hits.length, 1)
  assert.equal(searchBody.counts[fixtureId], 1, 'Trefferzahl pro Session muss gemeldet werden')
  assert.equal(searchBody.hits[0].turn, 1, 'Treffer muss die Runde kennen')
  assert.equal(searchBody.hits[0].origin, 'user', 'Treffer muss die Herkunft kennen')

  // Der Verlauf wird seitenweise geladen — ein fehlender Import in dieser Route
  // fiel zuvor nur zur Laufzeit auf, im Panel als „nicht definiert".
  const page = await get(`/transcript?id=${encodeURIComponent(fixtureId)}&limit=2`)
  assert.equal(page.status, 200)
  const pageBody = JSON.parse(page.body)
  assert.ok(Array.isArray(pageBody.messages), 'Verlauf muss Nachrichten liefern')
  assert.equal(pageBody.total, 3, 'Gesamtzahl der Nachrichten')
  // Ohne Parameter muss die letzte Seite kommen. Mit dem alten Fehler
  // (`Number(null) === 0`) war sie leer — und das fiel nur im Panel auf.
  const noParams = await get(`/transcript?id=${encodeURIComponent(fixtureId)}`)
  assert.equal(noParams.status, 200)
  assert.equal(JSON.parse(noParams.body).messages.length, 3, 'ohne Parameter muss die letzte Seite kommen')

  const aroundPage = await get(`/transcript?id=${encodeURIComponent(fixtureId)}&around=3`)
  assert.equal(aroundPage.status, 200)
  assert.ok(JSON.parse(aroundPage.body).messages.some((m) => m.seq === 3), 'Fenster muss die Stelle enthalten')

  const md = await get(`/export?id=${encodeURIComponent(ids[0])}&format=md`)
  assert.equal(md.status, 200)
  assert.match(md.body, /^# Testtitel/m)
  assert.match(md.body, /## Nutzer/)

  const jsonl = await get(`/export?id=${encodeURIComponent(ids[0])}&format=jsonl`)
  assert.equal(JSON.parse(jsonl.body.trim().split('\n')[0]).type, 'session/title')

  const forbidden = await get('/state', { headers: { origin: 'http://evil.example' } })
  assert.equal(forbidden.status, 403)

  const missing = await get('/does-not-exist')
  assert.equal(missing.status, 404)

  // Degradierter Host: keine Dienste — die Liste muss trotzdem antworten.
  const bare = http.createServer((req, res) =>
    void handleRequest({ get: () => undefined }, createDeps(temp), req, res),
  )
  await new Promise((resolve) => bare.listen(0, '127.0.0.1', resolve))
  try {
    const response = await fetch(`http://127.0.0.1:${bare.address().port}/api/session-manager/state`)
    const body = await response.json()
    assert.equal(response.status, 200)
    assert.ok(Array.isArray(body.sessions))
    assert.ok(body.sessions.length > 0, 'Artefakte sollten auch ohne sessionQuery erscheinen')
    assert.equal(body.host.hasSessionQuery, false)
  } finally {
    bare.close()
  }

  // Sprachdatei: jeder benutzte Schlüssel muss existieren, Platzhalter müssen
  // in beiden Sprachen gleich heißen — sonst bleibt eine Stelle deutsch oder
  // verliert ihren Wert.
  const { DE: dictionary, t: translate, setLang } = await import('../lib/app/i18n.js')
  const sources = await Promise.all([
    fs.readFile(new URL('../lib/app/app.js', import.meta.url), 'utf8'),
    fs.readFile(new URL('../lib/client.js', import.meta.url), 'utf8'),
    fs.readFile(new URL('../lib/app/index.html', import.meta.url), 'utf8'),
  ])
  const used = new Set()
  for (const match of sources[0].matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1])
  for (const match of sources[1].matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1])
  for (const match of sources[2].matchAll(/data-i18n(?:-placeholder|-title|-aria-label)?="([^"]+)"/g)) used.add(match[1])
  for (const key of used) assert.ok(key in dictionary, `kein Eintrag für: ${key}`)
  const placeholders = (value) => [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',')
  for (const [de, en] of Object.entries(dictionary)) {
    assert.equal(placeholders(en), placeholders(de), `Platzhalter weichen ab: ${de}`)
  }
  globalThis.localStorage = { getItem: () => 'en', setItem: () => {} }
  setLang('en')
  assert.equal(translate('Sitzungen'), 'Sessions')
  assert.equal(translate('{n} Treffer', { n: 3 }), '3 hits')
  setLang('de')
  assert.equal(translate('Sitzungen'), 'Sitzungen')
  assert.equal(translate('{n} Treffer', { n: 3 }), '3 Treffer')

  console.log('SMOKE OK —', parsed.sessions.length, 'Sessions,', detailBody.messages.length, 'Nachrichten im Detail,', used.size, 'Sprachschlüssel geprüft')
} finally {
  server.close()
  await fs.rm(temp, { recursive: true, force: true })
}
