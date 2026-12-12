// Prüft, dass apply() ohne Dienste sauber durchläuft und genau eine Route anmeldet.
import assert from 'node:assert/strict'
import { apply } from '../lib/index.js'

const registered = []
const ctx = {
  effect: (fn) => {
    const disposer = fn()
    assert.equal(typeof disposer, 'function', 'effect-Callback muss einen Disposer liefern')
    return disposer
  },
  webServer: {
    register: (spec) => {
      registered.push(spec)
      return () => {}
    },
  },
  get: () => undefined,
}

apply(ctx)

assert.equal(registered.length, 1)
assert.equal(registered[0].kind, 'prefix')
assert.equal(registered[0].path, '/api/session-manager')
assert.equal(typeof registered[0].handler, 'function')
console.log('APPLY OK — Route /api/session-manager registriert')
