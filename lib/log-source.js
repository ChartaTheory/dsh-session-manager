/**
 * Lokale Quelle für Session-Logs.
 *
 * Harness schreibt append-only, also viele aneinandergehängte zstd-Frames.
 * Nodes eingebautes zstd entpackt nur den ersten Frame (getestet: 1 Zeile statt
 * 14.867), deshalb läuft das Entpacken über die `zstd`-Kommandozeile. Fehlt sie,
 * meldet das Modul `undefined` und der Aufrufer fällt auf `sessionQuery` zurück.
 *
 * Zwischenspeicher: je Session ein Eintrag, entwertet über mtime und Größe.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** sessionId -> { mtimeMs, sizeBytes, events, plain } */
const cache = new Map()
const MAX_PLAIN_BYTES = 128 * 1024 * 1024

let zstdAvailable
async function hasZstd() {
  if (zstdAvailable !== undefined) return zstdAvailable
  try {
    await run('zstd', ['--version'], { timeout: 5000 })
    zstdAvailable = true
  } catch {
    zstdAvailable = false
  }
  return zstdAvailable
}

/** Pfad des Log-Artefakts einer Session, oder undefined. */
export async function findArtifact(dshHome, id) {
  const root = path.join(dshHome, 'sessions')
  let buckets
  try {
    buckets = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return undefined
  }
  for (const bucket of buckets) {
    if (!bucket.isDirectory()) continue
    const base = path.join(root, bucket.name, id)
    for (const name of ['session.v4.jsonl.zstd', 'session.v4.jsonl']) {
      const file = path.join(base, name)
      try {
        const stat = await fs.stat(file)
        return { file, mtimeMs: stat.mtimeMs, sizeBytes: stat.size, compressed: name.endsWith('.zstd') }
      } catch {
        /* nächste Endung */
      }
    }
  }
  return undefined
}

/**
 * Liest die Events einer Session von der Platte.
 * @returns {{ events: object[], plain: string, cached: boolean } | undefined}
 */
export async function readLocalSession(dshHome, id) {
  const artifact = await findArtifact(dshHome, id)
  if (artifact === undefined) return undefined

  const hit = cache.get(id)
  if (hit !== undefined && hit.mtimeMs === artifact.mtimeMs && hit.sizeBytes === artifact.sizeBytes) {
    return { events: hit.events, plain: hit.plain, cached: true }
  }

  if (artifact.compressed && !(await hasZstd())) return undefined

  let plain
  try {
    if (artifact.compressed) {
      const { stdout } = await run('zstd', ['-dc', artifact.file], {
        maxBuffer: MAX_PLAIN_BYTES,
        timeout: 30000,
      })
      plain = stdout
    } else {
      plain = await fs.readFile(artifact.file, 'utf8')
    }
  } catch {
    return undefined
  }

  const events = []
  for (const line of plain.split('\n')) {
    if (line === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      /* unvollständige letzte Zeile beim laufenden Schreiben */
    }
  }

  cache.set(id, { mtimeMs: artifact.mtimeMs, sizeBytes: artifact.sizeBytes, events, plain })
  return { events, plain, cached: false }
}

/** Zwischenspeicher leeren (z. B. nach Löschvorgängen). */
export function clearLocalCache(id) {
  if (id === undefined) cache.clear()
  else cache.delete(id)
}

/** Nur für Tests: Größe und Schlüssel des Zwischenspeichers. */
export function localCacheInfo() {
  return { size: cache.size, ids: [...cache.keys()] }
}
