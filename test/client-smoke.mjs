// Prüft das Client-Bundle ohne Browser: Struktur, Exporte, Slot-Anmeldung.
import assert from 'node:assert/strict'
import fs from 'node:fs'

const url = new URL('../lib/client.js', import.meta.url)
const code = fs.readFileSync(url, 'utf8')
assert.match(code, /dsh\.sessionManager\.lang/u, 'Tab muss denselben Sprachschlüssel lesen')
assert.match(code, /\/api\/session-manager\/i18n\.json/u, 'Tab muss die Übersetzungstabelle holen')

let entry
globalThis.fetch = () => Promise.reject(new Error('kein Netz im Test'))
const listeners = new Map()
globalThis.window = {
  __ModuleLoader__: { load: (value) => { entry = value } },
  addEventListener: (type, handler) => { listeners.set(type, handler) },
}

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useRef: (initial) => ({ current: initial ?? null }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
}
const requireStub = (name) => {
  if (name === 'react') return { default: React }
  throw new Error(`unerwartetes Modul: ${name}`)
}

const previous = globalThis.window
try {
  new Function('window', code)(globalThis.window)
} finally {
  // window bleibt für den Rest des Tests gesetzt
}

assert.ok(entry !== undefined, 'Bundle hat sich nicht registriert')
assert.equal(entry.id, 'dsh-session-manager')
const mod = entry.factory(requireStub)
assert.equal(mod.name, 'dsh-session-manager')
assert.deepEqual(mod.inject, ['slots'])
assert.equal(typeof mod.apply, 'function')

const registrations = []
const opened = []
const ctx = {
  get: (name) => (name === 'uiWorkspace' ? { openSession: (id) => { opened.push(id) } } : undefined),
  slots: {
    inject: (name, fn) => {
      assert.ok(
      [
        'main',
        'sidebar.panellist',
        'sidebar.right.pane.tab',
        'sidebar.right.tab.guide.entry',
      ].includes(name),
      `unbekannter Slot: ${name}`,
    )
      return fn()
    },
    register: (spec, component) => {
      registrations.push({ spec, component })
      return () => {}
    },
  },
}
mod.apply(ctx)

assert.equal(typeof listeners.get('message'), 'function', 'kein message-Listener registriert')
const OPEN_ID = 'session-abc12345-dead-beef-1111-222233334444'
listeners.get('message')({ data: { type: 'dsh-session-manager:open', id: OPEN_ID } })
assert.deepEqual(opened, [OPEN_ID], 'openSession wurde nicht aufgerufen')
listeners.get('message')({ data: { type: 'dsh-session-manager:open', id: 'nicht-erlaubt' } })
assert.equal(opened.length, 1, 'ungültige ID wurde durchgereicht')

assert.equal(registrations.length, 4)
assert.deepEqual(registrations[0].spec, { name: 'main', key: 'session-manager' })
assert.equal(registrations[1].spec.name, 'sidebar.panellist')
assert.equal(registrations[1].spec.id, 'session-manager')
assert.equal(registrations[1].spec.label(), 'Sessions')

const panelElement = registrations[0].component()
assert.equal(typeof panelElement.type, 'function')
const panel = panelElement.type(panelElement.props)
assert.equal(panel.type, 'div')
assert.equal(panel.children[0].type, 'iframe')
assert.match(panel.children[0].props.src, /^\/api\/session-manager\/app/)

const iconElement = registrations[1].component({ size: 18 })
const icon = iconElement.type(iconElement.props)
assert.equal(icon.type, 'svg')
assert.equal(icon.props.width, 18)

assert.equal(previous, globalThis.window)
console.log('CLIENT OK — Panel und Sidebar-Icon registriert')
