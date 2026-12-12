/**
 * Papierkorb für Sessions.
 *
 * Löschen ist ein Verschieben, kein Entfernen: Die Session wandert samt
 * Projektions-Cache in `$DSH_HOME/session-trash/<eintrag>/`. Wiederherstellen
 * legt sie an ihren alten Platz zurück, endgültiges Löschen entfernt nur
 * diesen Papierkorb-Eintrag.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/

function failure(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function entryName(trashId) {
  if (typeof trashId !== 'string' || !ID_RE.test(trashId)) {
    throw failure(400, 'Ungültige Papierkorb-ID.')
  }
  return trashId
}

async function readMeta(dir) {
  const raw = await fs.readFile(path.join(dir, 'meta.json'), 'utf8')
  const meta = JSON.parse(raw)
  if (typeof meta?.id !== 'string' || typeof meta?.sourceDir !== 'string') {
    throw failure(422, 'Papierkorb-Eintrag ist unvollständig.')
  }
  return meta
}

/** Summiert die Dateigrößen unterhalb eines Verzeichnisses (rekursiv, fehlertolerant). */
export async function dirSize(dir) {
  let total = 0
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += await dirSize(full)
    else {
      try {
        total += (await fs.stat(full)).size
      } catch {
        /* Datei verschwunden */
      }
    }
  }
  return total
}

/** Entfernt leere Elternordner bis zur angegebenen Grenze (nicht die Grenze selbst). */
async function pruneEmptyParents(dir, stopAt) {
  let current = dir
  while (current !== stopAt && current.startsWith(`${stopAt}${path.sep}`)) {
    try {
      await fs.rmdir(current)
    } catch {
      return
    }
    current = path.dirname(current)
  }
}

export function createTrash(dshHome) {
  const root = path.join(dshHome, 'session-trash')

  async function list() {
    let names
    try {
      names = await fs.readdir(root)
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
    const entries = []
    for (const name of names) {
      if (!ID_RE.test(name)) continue
      try {
        const meta = await readMeta(path.join(root, name))
        entries.push({
          trashId: name,
          id: meta.id,
          title: typeof meta.title === 'string' ? meta.title : null,
          deletedAt: Number(meta.deletedAt) || null,
          sizeBytes: Number(meta.sizeBytes) || null,
        })
      } catch {
        /* defekter Eintrag wird ausgelassen, nicht gelöscht */
      }
    }
    return entries.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0))
  }

  async function move({ id, title, sourceDir, cacheFile, sizeBytes }) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw failure(400, 'Ungültige Session-ID.')
    const stamp = new Date().toISOString().replace(/[-:T]/gu, '').slice(0, 14)
    const trashId = `${stamp}-${id.replace(/^session-/u, '').slice(0, 8)}`
    const dir = path.join(root, trashId)
    await fs.mkdir(path.join(dir, 'payload'), { recursive: true })
    await fs.rename(sourceDir, path.join(dir, 'payload', id))
    let movedCache = false
    if (typeof cacheFile === 'string') {
      try {
        await fs.rename(cacheFile, path.join(dir, 'projcache.json'))
        movedCache = true
      } catch (error) {
        if (error.code !== 'ENOENT') {
          // Session ist schon verschoben: Eintrag bleibt nutzbar, Cache egal.
          movedCache = false
        }
      }
    }
    const meta = {
      trashId,
      id,
      title: typeof title === 'string' ? title : null,
      deletedAt: Date.now(),
      sourceDir,
      cacheFile: movedCache ? cacheFile : null,
      sizeBytes: Number(sizeBytes) || null,
    }
    await fs.writeFile(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
    return meta
  }

  async function restore(trashId) {
    const dir = path.join(root, entryName(trashId))
    const meta = await readMeta(dir)
    const payload = path.join(dir, 'payload', meta.id)
    try {
      await fs.access(meta.sourceDir)
      throw failure(409, 'Am alten Platz liegt bereits eine Session. Nichts wurde geändert.')
    } catch (error) {
      if (error.status !== undefined) throw error
      if (error.code !== 'ENOENT') throw error
    }
    await fs.mkdir(path.dirname(meta.sourceDir), { recursive: true })
    await fs.rename(payload, meta.sourceDir)
    if (typeof meta.cacheFile === 'string') {
      try {
        await fs.mkdir(path.dirname(meta.cacheFile), { recursive: true })
        await fs.rename(path.join(dir, 'projcache.json'), meta.cacheFile)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
    await fs.rm(dir, { recursive: true, force: true })
    return meta
  }

  async function purge(trashId) {
    const dir = path.join(root, entryName(trashId))
    const meta = await readMeta(dir)
    const freedBytes = await dirSize(dir)
    await fs.rm(dir, { recursive: true, force: true })
    try {
      await fs.access(dir)
      throw failure(500, 'Papierkorb-Eintrag ließ sich nicht vollständig entfernen.')
    } catch (error) {
      if (error.status !== undefined) throw error
      // ENOENT ist das gewünschte Ergebnis.
    }
    await pruneEmptyParents(path.dirname(meta.sourceDir), path.join(dshHome, 'sessions'))
    return { ...meta, freedBytes }
  }

  return { list, move, restore, purge, dirSize }
}
