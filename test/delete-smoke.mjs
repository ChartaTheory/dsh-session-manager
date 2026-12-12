// Löschtest: arbeitet ausschließlich auf einer Kopie einer echten Session in
// einem Temp-Home. Das echte ~/.dsh wird nicht angefasst.
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { handleRequest, createDeps } from '../lib/index.js'

// Fixture statt echter Daten: der Test legt seine Session selbst an, damit er
// ohne jeden Bestand in ~/.dsh läuft.
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsm-delete-'))
const fixtureId = 'session-cccc0000-1111-2222-3333-444455556666'
const fixtureEvents = [
  { type: 'session/title', seq: 0, time: 1796246276603, data: { title: 'Löschtest', source: { kind: 'user' } } },
  { type: 'turn/start', seq: 1, time: 1796246276603, data: { turn: 1 } },
  {
    type: 'user/message',
    seq: 2,
    time: 1796246276603,
    data: { role: 'user', content: [{ type: 'text', text: 'Zum Löschen' }], source: { kind: 'user' } },
  },
]
const best = { bucket: '--fixture--', id: fixtureId }
const targetDir = path.join(temp, 'sessions', best.bucket, best.id)
const cacheDir = path.join(temp, 'storages', 'session_projcache', 'sessions')
const targetCache = path.join(cacheDir, `${best.id}.json`)

/** Legt Log und Projektion neu an (der Test löscht sie absichtlich). */
async function materialize() {
  await fs.mkdir(targetDir, { recursive: true })
  await fs.writeFile(
    path.join(targetDir, 'session.v4.jsonl'),
    `${fixtureEvents.map((event) => JSON.stringify(event)).join('\n')}\n`,
    'utf8',
  )
  await fs.mkdir(cacheDir, { recursive: true })
  await fs.writeFile(
    targetCache,
    JSON.stringify({
      version: 4,
      record: {
        identity: { formatVersion: 4, createdAt: 1796246276603, cwd: '/tmp', isSeeded: false, inheritedEventCount: 0 },
        rows: { title: { ver: 1, seq: 0, val: 'Löschtest' } },
      },
    }),
    'utf8',
  )
}

await materialize()

const ctx = {
  get(name) {
    if (name === 'workspaceRegistry') {
      const entity = {
        id: 'w1',
        title: 'test',
        path: '/tmp',
        sessionIds: [best.id],
        detachSession: async (id) => {
          entity.sessionIds = entity.sessionIds.filter((entry) => entry !== id)
        },
      }
      return { list: () => [entity], pinnedSessionIds: [], archivedSessionIds: [] }
    }
    return undefined
  },
}

const deps = createDeps(temp)
const server = http.createServer((req, res) => void handleRequest(ctx, deps, req, res))
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/api/session-manager`
const post = async (path, body) => {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}
const exists = async (file) => {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}
const state = async () => (await fetch(`${base}/state`)).json()

try {
  const before = await state()
  assert.equal(before.sessions.length, 1)
  assert.equal(before.trash.length, 0)

  // 1. Weich löschen und wiederherstellen.
  const removed = await post('/delete', { ids: [best.id], titles: { [best.id]: 'Weg damit' } })
  assert.equal(removed.body.results[0].ok, true)
  const firstTrash = removed.body.results[0].trashId
  assert.equal(await exists(targetDir), false, 'Session-Ordner muss verschwunden sein')

  const trashed = await state()
  assert.equal(trashed.sessions.length, 0)
  assert.equal(trashed.trash.length, 1)
  assert.equal(trashed.trash[0].title, 'Weg damit')
  assert.equal(trashed.trash[0].trashId, firstTrash)

  const restored = await post('/restore', { trashId: firstTrash })
  assert.equal(restored.status, 200)
  assert.equal(await exists(path.join(targetDir, 'session.v4.jsonl')), true, 'Session muss zurück sein')
  assert.equal(await exists(targetCache), true, 'Projektions-Cache muss zurück sein')

  // 2. Löschen und endgültig aus dem Papierkorb entfernen.
  const again = await post('/delete', { ids: [best.id] })
  const secondTrash = again.body.results[0].trashId
  const purged = await post('/purge', { trashId: secondTrash })
  assert.equal(purged.status, 200)
  assert.ok(purged.body.freedBytes > 0, 'purge muss freigegebene Bytes melden')
  assert.equal(await exists(path.join(temp, 'session-trash', secondTrash)), false, 'Papierkorb-Eintrag muss weg sein')
  assert.equal(await exists(targetDir), false, 'Session darf nicht zurückkehren')

  // 3. Ultimate Kill: direkt und verifiziert löschen.
  await materialize()
  assert.equal(await exists(targetDir), true)
  const destroyed = await post('/destroy', { ids: [best.id] })
  assert.equal(destroyed.body.results[0].ok, true)
  assert.ok(destroyed.body.results[0].freedBytes > 0, 'destroy muss freigegebene Bytes melden')
  assert.equal(await exists(targetDir), false, 'Session-Ordner muss vernichtet sein')
  assert.equal(await exists(targetCache), false, 'Projektions-Cache muss vernichtet sein')
  assert.equal((await state()).trash.length, 0)

  // 4. Eine geöffnete Session darf weder gelöscht noch vernichtet werden.
  await materialize()
  const openCtx = {
    get(name) {
      if (name === 'sessions') return { get: (id) => (id === best.id ? { id } : undefined) }
      return ctx.get(name)
    },
  }
  const openServer = http.createServer((req, res) => void handleRequest(openCtx, createDeps(temp), req, res))
  await new Promise((resolve) => openServer.listen(0, '127.0.0.1', resolve))
  const openBase = `http://127.0.0.1:${openServer.address().port}/api/session-manager`
  try {
    for (const route of ['/delete', '/destroy']) {
      const response = await fetch(`${openBase}${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [best.id] }),
      })
      const body = await response.json()
      assert.equal(body.results[0].ok, false, `${route} muss offene Sessions verweigern`)
      assert.match(body.results[0].error, /im Speicher geladen/)
    }
    assert.equal(await exists(targetDir), true, 'offene Session darf nicht angefasst werden')
  } finally {
    openServer.close()
  }

  console.log('DELETE OK — Papierkorb, Wiederherstellen, Purge, Ultimate Kill (verifiziert), Schutz offener Sessions')
} finally {
  server.close()
  await fs.rm(temp, { recursive: true, force: true })
}
