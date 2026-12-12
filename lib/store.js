/**
 * Sidecar-Speicher für Tags und Notizen.
 *
 * Bewusst getrennt von den Session-Logs: Hier landen nur Metadaten, die DSH
 * selbst nicht kennt. Die Datei liegt unter $DSH_HOME/storages/session-manager.json
 * und wird atomar (tmp + rename) geschrieben, damit ein Absturz mitten im
 * Schreiben keine halbe Datei hinterlässt.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const MAX_TAGS = 24
const MAX_TAG_LEN = 40
const MAX_NOTE_LEN = 4000
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/

export function isSessionId(value) {
  return typeof value === 'string' && ID_RE.test(value)
}

/** Ein Tag: getrimmt, Whitespace zusammengefasst, Länge begrenzt. */
export function normalizeTag(value) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  return text.slice(0, MAX_TAG_LEN)
}

export function normalizeTags(values) {
  const out = []
  const seen = new Set()
  for (const value of Array.isArray(values) ? values : []) {
    const tag = normalizeTag(value)
    if (tag === '') continue
    const key = tag.toLocaleLowerCase('de')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

export function normalizeNote(value) {
  return String(value ?? '').slice(0, MAX_NOTE_LEN)
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function writeAtomic(file, text) {
  const dir = path.dirname(file)
  await fs.mkdir(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`)
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, file)
}

export function createSidecar(dshHome) {
  const file = path.join(dshHome, 'storages', 'session-manager.json')
  let state = { version: 1, tags: {}, notes: {}, updatedAt: 0 }
  let loading = null
  let queue = Promise.resolve()

  async function load() {
    try {
      const raw = await fs.readFile(file, 'utf8')
      const parsed = JSON.parse(raw.replace(/^\uFEFF/u, ''))
      if (!isRecord(parsed)) return
      const tags = {}
      const notes = {}
      if (isRecord(parsed.tags)) {
        for (const [id, value] of Object.entries(parsed.tags)) {
          if (!isSessionId(id)) continue
          const list = normalizeTags(value)
          if (list.length > 0) tags[id] = list
        }
      }
      if (isRecord(parsed.notes)) {
        for (const [id, value] of Object.entries(parsed.notes)) {
          if (!isSessionId(id)) continue
          const note = normalizeNote(value)
          if (note.trim() !== '') notes[id] = note
        }
      }
      state = { version: 1, tags, notes, updatedAt: Number(parsed.updatedAt) || 0 }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn('[session-manager] sidecar unreadable, starting empty:', error.message)
      }
    }
  }

  function ready() {
    if (loading === null) loading = load()
    return loading
  }

  function persist() {
    const text = JSON.stringify(
      { version: 1, tags: state.tags, notes: state.notes, updatedAt: state.updatedAt },
      null,
      2,
    )
    return writeAtomic(file, `${text}\n`)
  }

  /** Jede Mutation läuft serialisiert, damit parallele Requests nicht überholen. */
  function mutate(operation) {
    const run = queue.then(async () => {
      await ready()
      const result = await operation()
      state.updatedAt = Date.now()
      await persist()
      return result
    })
    queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  return {
    ready,
    snapshot() {
      return { tags: { ...state.tags }, notes: { ...state.notes }, updatedAt: state.updatedAt }
    },
    tagsOf(id) {
      return [...(state.tags[id] ?? [])]
    },
    setTags(id, values) {
      return mutate(() => {
        const tags = normalizeTags(values)
        if (tags.length === 0) delete state.tags[id]
        else state.tags[id] = tags
        return tags
      })
    },
    addTags(ids, values) {
      return mutate(() => {
        const additions = normalizeTags(values)
        for (const id of ids) {
          if (additions.length === 0) continue
          const merged = normalizeTags([...(state.tags[id] ?? []), ...additions])
          state.tags[id] = merged
        }
        return { ids, tags: additions }
      })
    },
    removeTags(ids, values) {
      return mutate(() => {
        const removals = new Set(normalizeTags(values).map((tag) => tag.toLocaleLowerCase('de')))
        for (const id of ids) {
          const next = (state.tags[id] ?? []).filter((tag) => !removals.has(tag.toLocaleLowerCase('de')))
          if (next.length === 0) delete state.tags[id]
          else state.tags[id] = next
        }
        return { ids, removed: [...removals] }
      })
    },
    setNote(id, value) {
      return mutate(() => {
        const note = normalizeNote(value)
        if (note.trim() === '') delete state.notes[id]
        else state.notes[id] = note
        return note
      })
    },
  }
}
