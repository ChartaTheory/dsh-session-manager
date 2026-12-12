/* dsh-session-manager — Browser-Hälfte.
 * Meldet ein Icon in der Seitenleiste an, öffnet im Hauptbereich ein Panel mit
 * der Oberfläche unter /api/session-manager/app und stellt einen Such-Tab für
 * die rechte Seitenleiste bereit.
 *
 * Wichtig: Cordis verbietet den Eigenschaftszugriff auf nicht deklarierte
 * Dienste ("cannot get property ... without inject"). Alle optionalen Dienste
 * werden deshalb ausschließlich über ctx.get() gelesen — und jeder Schritt ist
 * einzeln gekapselt, damit ein Fehler den Web-Boot nicht kippt.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-manager',
  factory: (require) => {
    const reactModule = require('react')
    const React = reactModule?.default ?? reactModule
    const h = React.createElement

    // ---------------------------------------------------------------- Sprache
    // Der Tab läuft im Hauptfenster, das Panel in einem iframe. Beide lesen
    // denselben localStorage-Schlüssel; die Übersetzungen liefert der Host als JSON.
    const LANG_KEY = 'dsh.sessionManager.lang'
    let langCache = null
    let translations = {}
    const langListeners = new Set()

    function readLang() {
      try {
        const stored = localStorage.getItem(LANG_KEY)
        if (stored === 'de' || stored === 'en') return stored
      } catch {
        /* Speichern ist Komfort */
      }
      const system = String(
        typeof navigator === 'undefined' ? 'de' : (navigator.language ?? 'de'),
      ).toLowerCase()
      return system.startsWith('de') ? 'de' : 'en'
    }

    function currentLang() {
      if (langCache === null) langCache = readLang()
      return langCache
    }

    function t(text, params) {
      let out = currentLang() === 'de' ? text : (translations[text] ?? text)
      if (params !== undefined) {
        out = out.replace(/\{(\w+)\}/g, (match, key) => (key in params ? String(params[key]) : match))
      }
      return out
    }

    function subscribeLang(listener) {
      langListeners.add(listener)
      return () => langListeners.delete(listener)
    }

    function notifyLang() {
      for (const listener of langListeners) {
        try {
          listener()
        } catch {
          /* Ein Zuhörer darf die anderen nicht blockieren. */
        }
      }
    }

    function loadTranslations() {
      try {
        void fetch('/api/session-manager/i18n.json')
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (data === null || typeof data !== 'object') return
            translations = data
            notifyLang()
          })
          .catch(() => {})
      } catch {
        /* Übersetzungen sind Beiwerk. */
      }
    }

    function onStorage(event) {
      if (event?.key !== undefined && event.key !== null && event.key !== LANG_KEY) return
      langCache = null
      notifyLang()
    }

    const PANEL_ID = 'session-manager'
    const APP_URL = '/api/session-manager/app?embed=1'
    const SEARCH_TAB_ID = 'session-manager-search'
    const SEARCH_TAB_KIND = 'session-manager-search'

    /** Meldet einen Schritt an den Host-Log; darf selbst nie werfen. */
    function report(stage, detail) {
      try {
        void fetch('/api/session-manager/probe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: `${stage}: ${String(detail).slice(0, 4000)}` }),
        }).catch(() => {})
      } catch {
        /* Melden ist Beiwerk. */
      }
    }

    function App() {
      const hostRef = React.useRef(null)
      const [height, setHeight] = React.useState(0)

      React.useEffect(() => {
        const node = hostRef.current
        if (node === null) return undefined
        const measure = () => {
          const rect = node.getBoundingClientRect()
          const fallback = typeof window === 'undefined' ? 640 : Math.max(320, window.innerHeight - 96)
          setHeight(rect.height > 40 ? Math.round(rect.height) : fallback)
        }
        measure()
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
        observer?.observe(node)
        window.addEventListener('resize', measure)
        return () => {
          observer?.disconnect()
          window.removeEventListener('resize', measure)
        }
      }, [])

      return h(
        'div',
        { ref: hostRef, style: { position: 'relative', width: '100%', height: '100%', minHeight: '320px' } },
        h('iframe', {
          src: APP_URL,
          title: t('Sitzungen'),
          style: {
            position: 'absolute',
            inset: '0',
            width: '100%',
            height: height > 0 ? `${height}px` : '100%',
            border: '0',
            display: 'block',
            background: 'transparent',
            colorScheme: 'light dark',
          },
        }),
      )
    }

    function Icon(props) {
      const size = props?.size ?? 18
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('rect', { x: 3, y: 4, width: 18, height: 5, rx: 1.5 }),
        h('rect', { x: 3, y: 12, width: 11, height: 5, rx: 1.5 }),
        h('rect', { x: 3, y: 20, width: 18, height: 0.01, opacity: 0 }),
        h('path', { d: 'M16.5 14.5h4.5' }),
      )
    }

    /**
     * Öffnet eine Session im Hauptfenster. Nur über ctx.get, nie über Eigenschaft.
     *
     * Achtung: Aus einem Klick-Handler innerhalb der Session-Ansicht heraus läuft
     * der Aufruf fehlerfrei durch, bewirkt aber nichts — belegt im Probelog
     * (open-session-ok mit result=undefined, keine sichtbare Wirkung).
     * Mit einem Tick Verzögerung (`setTimeout(..., 0)` beim Aufrufer) wirkt er.
     * Aus dem Panel heraus funktioniert er auch ohne Verzögerung.
     */
    function openSessionInHarness(ctx, id) {
      try {
        const workspace = ctx.get('uiWorkspace')
        if (workspace !== undefined && typeof workspace.openSession === 'function') {
          workspace.openSession(id)
          return true
        }
        report('open-session', 'uiWorkspace.openSession fehlt')
      } catch (error) {
        report('open-session', error?.stack ?? error)
      }
      return false
    }

    /** Öffnet den Such-Tab in der rechten Seitenleiste. */
    function openSearchTab(ctx) {
      try {
        const bar = ctx.get('sidebarRight')
        if (bar === undefined) {
          report('open-tab', 'sidebarRight fehlt')
          return false
        }
        report('open-tab-api', Object.keys(bar).join(','))
        if (typeof bar.openTab === 'function') {
          bar.openTab(SEARCH_TAB_KIND, { params: {} })
          report('open-tab', 'ok')
          // Nachfassen: welche Session ist gemountet, welche Tabs liegen danach vor?
          setTimeout(() => {
            try {
              const sessionId = bar.mounted?.getSnapshot?.()
              const tabs = sessionId !== undefined ? bar.tabsIn?.(sessionId) : undefined
              const list = Array.isArray(tabs) ? tabs.map((tab) => `${tab.id}:${tab.kind}`).join(',') : String(tabs)
              report('tabs-after', `session=${String(sessionId)} tabs=${list}`)
            } catch (error) {
              report('tabs-after', error?.stack ?? error)
            }
          }, 500)
          return true
        }
        report('open-tab', 'openTab fehlt')
      } catch (error) {
        report('open-tab', error?.stack ?? error)
      }
      return false
    }

    function listenForOpenRequests(ctx) {
      if (typeof window.addEventListener !== 'function') return
      window.addEventListener('message', (event) => {
        const data = event?.data
        if (data === null || typeof data !== 'object') return
        if (data.type === 'dsh-session-manager:search') {
          openSearchTab(ctx)
          return
        }
        if (data.type !== 'dsh-session-manager:open') return
        const id = typeof data.id === 'string' ? data.id : ''
        if (!/^session-[0-9a-f-]{8,}$/u.test(id)) return
        openSessionInHarness(ctx, id)
      })
    }

    /** Treffer-Ausschnitt mit hervorgehobener Fundstelle. */
    function renderSnippet(hit) {
      const text = String(hit?.snippet ?? '')
      if (text === '') return t('(kein Text)')
      const span = Array.isArray(hit?.match) ? hit.match : null
      if (span === null || span[0] < 0 || span[1] <= span[0]) return text
      return [
        text.slice(0, span[0]),
        h(
          'mark',
          {
            key: 'match',
            style: {
              background: 'var(--dsw-alias-bg-accent, rgba(120,170,255,.35))',
              color: 'inherit',
              borderRadius: '3px',
              padding: '0 1px',
            },
          },
          text.slice(span[0], span[1]),
        ),
        text.slice(span[1]),
      ]
    }

    // Suchzustand überlebt das Neuaufhängen der Leiste (Sessionwechsel, Tab-Dispatch).
    const searchCache = { query: '', hits: [], titles: {}, note: '', ids: [] }

    /** Kleiner Knopfstil für das Lesefenster im Tab. */
    const navStyle = {
      padding: '2px 8px',
      borderRadius: '6px',
      border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      fontSize: '11.5px',
    }

    /** Suchfeld für die rechte Seitenleiste: findet Stellen in allen Sessions. */
    function makeSessionSearchTab(ctx) {
      return function SessionSearchTab(props) {
        const sessionId = typeof props?.sessionId === 'string' ? props.sessionId : ''
        const [scope, setScope] = React.useState('session')
        const [query, setQuery] = React.useState(searchCache.query)
        const [hits, setHits] = React.useState(searchCache.hits)
        const [titles, setTitles] = React.useState(searchCache.titles)
        const [busy, setBusy] = React.useState(false)
        const [note, setNote] = React.useState(searchCache.note)
        const [expanded, setExpanded] = React.useState(null)
        const [onlyConversation, setOnlyConversation] = React.useState(() => {
          try {
            return localStorage.getItem('dsh.sessionManager.conversationOnly') === '1'
          } catch {
            return false
          }
        })
        const idsRef = React.useRef(searchCache.ids)
        const [, setLangTick] = React.useState(0)

        React.useEffect(() => subscribeLang(() => setLangTick((value) => value + 1)), [])

        React.useEffect(() => {
          report('body-render', 'Sitzungssuche gerendert')
        }, [])

        React.useEffect(() => {
          let alive = true
          fetch('/api/session-manager/state')
            .then((response) => response.json())
            .then((data) => {
              if (!alive) return
              const map = {}
              const ids = []
              for (const session of data?.sessions ?? []) {
                map[session.id] = session.title
                ids.push(session.id)
              }
              idsRef.current = ids
              searchCache.ids = ids
              searchCache.titles = map
              setTitles(map)
            })
            .catch(() => {})
          return () => {
            alive = false
          }
        }, [])

        React.useEffect(() => {
          const text = query.trim()
          if (text.length < 2) {
            setHits([])
            setNote('')
            return undefined
          }
          let alive = true
          const timer = setTimeout(async () => {
            setBusy(true)
            try {
              const ids =
                scope === 'session' && sessionId !== ''
                  ? [sessionId]
                  : idsRef.current.slice(0, 60)
              const response = await fetch('/api/session-manager/search', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ query: text, ids }),
              })
              const data = await response.json()
              if (!alive) return
              const list = Array.isArray(data?.hits) ? data.hits : []
              setHits(list)
              report(
                'search',
                `q=${text} scope=${scope} ids=${ids.length} hits=${list.length} first=${String(list[0]?.snippet ?? '').slice(0, 160)}`,
              )
              const skipped = Array.isArray(data?.skipped) ? data.skipped.length : 0
              const source = data?.source ?? {}
              const parts = []
              if (source.local) parts.push(t('{n} von Platte', { n: source.local }))
              if (source.cacheHit) parts.push(t('{n} aus dem Cache', { n: source.cacheHit }))
              if (source.api) parts.push(t('{n} über die App', { n: source.api }))
              const where =
                source.api === undefined ? '' : ` · ${parts.length > 0 ? parts.join(', ') : t('kein Zugriff')} · ${Number(data?.ms) || 0} ms`
              const message = `${skipped > 0 ? t('{n} Sessions übersprungen (zu groß oder gesperrt)', { n: skipped }) : ''}${where}`.trim()
              setNote(message)
              searchCache.hits = Array.isArray(data?.hits) ? data.hits : []
              searchCache.note = message
            } catch (error) {
              if (alive) setNote(error instanceof Error ? error.message : String(error))
            } finally {
              if (alive) setBusy(false)
            }
          }, 350)
          return () => {
            alive = false
            clearTimeout(timer)
          }
        }, [query, scope, sessionId])

        React.useEffect(() => {
          searchCache.query = query
        }, [query])

        /** Kontext um einen Treffer aus dem Verlauf derselben Session holen. */
        /** Lädt ein Fenster um eine Stelle: 40 Nachrichten davor und danach. */
        const loadWindow = async (id, around, needle) => {
          setExpanded({ id, around, needle, loading: true, messages: [] })
          try {
            const response = await fetch(
              `/api/session-manager/transcript?id=${encodeURIComponent(id)}&around=${around}&span=40`,
            )
            const data = await response.json()
            setExpanded({
              id,
              around,
              needle,
              loading: false,
              messages: Array.isArray(data?.messages) ? data.messages : [],
              total: Number(data?.total) || 0,
            })
          } catch (error) {
            setExpanded({ id, around, needle, loading: false, messages: [], error: String(error?.message ?? error) })
          }
        }

        const openHit = (hit) => {
          if (expanded !== null && expanded.id === hit.id && expanded.around === hit.seq) {
            setExpanded(null)
            return
          }
          void loadWindow(hit.id, hit.seq, query)
        }

        /** Hebt das Suchwort im Text hervor. */
        const markText = (text, needle) => {
          const value = String(text ?? '')
          const search = String(needle ?? '').trim()
          if (search === '' || value === '') return value
          const lower = value.toLowerCase()
          const needleLower = search.toLowerCase()
          const parts = []
          let cursor = 0
          let at = lower.indexOf(needleLower)
          if (at < 0) return value
          while (at >= 0) {
            if (at > cursor) parts.push(value.slice(cursor, at))
            parts.push(
              h(
                'mark',
                {
                  key: `m${at}`,
                  style: { background: 'rgba(255,214,0,.35)', color: 'inherit', borderRadius: '3px', padding: '0 1px' },
                },
                value.slice(at, at + search.length),
              ),
            )
            cursor = at + search.length
            at = lower.indexOf(needleLower, cursor)
          }
          if (cursor < value.length) parts.push(value.slice(cursor))
          return parts
        }

        // „Nur Unterhaltung": Werkzeugausgaben und injizierte Blöcke ausblenden —
        // in der Trefferliste und im Lesefenster gleich.
        const conversationHit = (hit) =>
          hit.kind !== 'tool' && (hit.kind !== 'user' || hit.origin === undefined || hit.origin === 'user')
        const shownHits = onlyConversation ? hits.filter(conversationHit) : hits

        const rows = shownHits.map((hit, index) =>
          h(
            'div',
            {
              key: `${hit.id}:${hit.seq}:${index}`,
              onClick: () => void openHit(hit),
              style: {
                padding: '8px 10px',
                borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.22))',
                cursor: 'pointer',
                fontSize: '12.5px',
                lineHeight: 1.45,
              },
            },
            h(
              'div',
              { style: { fontWeight: 600, marginBottom: '2px' } },
              titles[hit.id] ?? hit.id.slice(0, 16),
              h('span', { style: { opacity: 0.55, fontWeight: 400 } }, ` · seq ${hit.seq ?? '?'}`),
            ),
            h('div', { style: { opacity: 0.85 } }, renderSnippet(hit)),
            expanded !== null && expanded.id === hit.id && expanded.around === hit.seq
              ? h(
                  'div',
                  {
                    style: {
                      marginTop: '6px',
                      paddingLeft: '8px',
                      borderLeft: '2px solid var(--dsw-alias-border-l3, rgba(128,128,128,.4))',
                    },
                    onClick: (event) => event.stopPropagation(),
                  },
                  h(
                    'div',
                    { style: { display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '6px' } },
                    h(
                      'button',
                      {
                        type: 'button',
                        disabled: expanded.loading || (expanded.messages ?? []).length === 0,
                        onClick: () => {
                          const first = expanded.messages?.[0]?.seq
                          if (first !== undefined) void loadWindow(expanded.id, Math.max(0, first - 1), expanded.needle)
                        },
                        style: navStyle,
                      },
                      t('‹ zurück'),
                    ),
                    h('span', { style: { opacity: 0.6, fontSize: '11px' } }, expanded.loading ? t('lade …') : t('im Verlauf')),
                    h(
                      'button',
                      {
                        type: 'button',
                        disabled: expanded.loading || (expanded.messages ?? []).length === 0,
                        onClick: () => {
                          const list = expanded.messages ?? []
                          const last = list[list.length - 1]?.seq
                          if (last !== undefined) void loadWindow(expanded.id, last + 1, expanded.needle)
                        },
                        style: navStyle,
                      },
                      t('vor ›'),
                    ),
                  ),
                  expanded.loading
                    ? h('div', { style: { opacity: 0.6 } }, t('lade Fenster …'))
                    : null,
                  expanded.error !== undefined
                    ? h('div', { style: { opacity: 0.6 } }, expanded.error)
                    : null,
                  ...(expanded.messages ?? [])
                    .filter(
                      (message) =>
                        !onlyConversation ||
                        (message.kind === 'assistant' && String(message.text ?? '').trim() !== '') ||
                        (message.kind === 'user' && (message.origin === undefined || message.origin === 'user')),
                    )
                    .map((message) => {
                    const focus = message.seq === hit.seq
                    const text = String(message.text ?? '')
                    const body = text.length > 700 ? `${text.slice(0, 700)} …` : text
                    return h(
                      'div',
                      {
                        key: `w${message.seq}`,
                        style: {
                          marginTop: '5px',
                          opacity: focus ? 1 : 0.68,
                          fontWeight: focus ? 600 : 400,
                          borderLeft: focus ? '2px solid var(--dsw-alias-label-primary, currentColor)' : 'none',
                          paddingLeft: focus ? '6px' : '0',
                          marginLeft: focus ? '-8px' : '0',
                          whiteSpace: 'pre-wrap',
                        },
                      },
                      h(
                        'div',
                        { style: { fontSize: '10.5px', opacity: 0.6, textTransform: 'uppercase', letterSpacing: '.04em' } },
                        message.originLabel ??
                          (message.kind === 'user' ? t('Du') : message.kind === 'assistant' ? t('Assistent') : t('Werkzeug')),
                      ),
                      h('div', {}, ...(() => {
                        const marked = markText(body, expanded.needle)
                        return Array.isArray(marked) ? marked : [marked]
                      })()),
                    )
                  }),
                  // Versuch: aus dem Klick-Handler heraus verschluckt die App den
                  // Wechsel (open-session-ok, aber keine Wirkung). Ein Tick später
                  // läuft der Aufruf außerhalb des Renderns.
                  hit.id === sessionId
                    ? h(
                        'div',
                        { style: { marginTop: '8px', fontSize: '11px', opacity: 0.55 } },
                        t('Diese Session ist bereits geöffnet.'),
                      )
                    : h(
                        'button',
                        {
                          type: 'button',
                          onClick: () => setTimeout(() => openSessionInHarness(ctx, hit.id), 0),
                          style: { ...navStyle, marginTop: '8px' },
                        },
                        t('Session öffnen'),
                      ),
                )
              : null,
          ),
        )

        return h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 } },
          h(
            'div',
            { style: { padding: '10px 12px', borderBottom: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.22))' } },
            h(
              'div',
              { style: { display: 'flex', gap: '6px', marginBottom: '6px' } },
              ...[
                ['session', sessionId === '' ? t('diese Session (unbekannt)') : t('diese Session')],
                ['all', t('alle Sessions')],
              ].map(([key, label]) =>
                h(
                  'button',
                  {
                    key,
                    type: 'button',
                    onClick: () => setScope(key),
                    style: {
                      flex: 1,
                      padding: '3px 8px',
                      borderRadius: '6px',
                      fontSize: '11.5px',
                      cursor: 'pointer',
                      border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))',
                      background: scope === key ? 'var(--dsw-alias-bg-accent, rgba(120,170,255,.25))' : 'transparent',
                      color: 'inherit',
                      opacity: scope === key ? 1 : 0.7,
                    },
                  },
                  label,
                ),
              ),
            ),
            h('input', {
              type: 'search',
              value: query,
              placeholder: t('Im Inhalt aller Sessions suchen …'),
              onChange: (event) => setQuery(event.target.value),
              style: {
                width: '100%',
                boxSizing: 'border-box',
                padding: '7px 9px',
                borderRadius: '7px',
                border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))',
                background: 'transparent',
                color: 'inherit',
                fontSize: '13px',
              },
            }),
            h(
              'label',
              {
                style: {
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  marginTop: '6px',
                  fontSize: '11.5px',
                  opacity: 0.8,
                  cursor: 'pointer',
                },
                title: t('Nur deine Anfragen und die Antworten zeigen — ohne Systemkontext und Werkzeugausgaben'),
              },
              h('input', {
                type: 'checkbox',
                checked: onlyConversation,
                onChange: (event) => {
                  setOnlyConversation(event.target.checked)
                  try {
                    localStorage.setItem('dsh.sessionManager.conversationOnly', event.target.checked ? '1' : '0')
                  } catch {
                    /* Merken ist Komfort. */
                  }
                },
              }),
              h('span', {}, t('Nur Unterhaltung')),
            ),
            note !== '' ? h('div', { style: { marginTop: '6px', fontSize: '11.5px', opacity: 0.65 } }, note) : null,
            busy ? h('div', { style: { marginTop: '6px', fontSize: '11.5px', opacity: 0.65 } }, t('suche …')) : null,
          ),
          h(
            'div',
            { style: { flex: 1, overflowY: 'auto', minHeight: 0 } },
            rows.length > 0
              ? rows
              : h(
                  'div',
                  { style: { padding: '16px 12px', fontSize: '12.5px', opacity: 0.6 } },
                  query.trim().length < 2 ? t('Mindestens zwei Zeichen eingeben.') : t('Keine Treffer.'),
                ),
          ),
        )
      }
    }

    function apply(ctx) {
      loadTranslations()
      try {
        window.addEventListener('storage', onStorage)
      } catch (error) {
        report('storage', error?.stack ?? error)
      }

      try {
        listenForOpenRequests(ctx)
      } catch (error) {
        report('listen', error?.stack ?? error)
      }

      try {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(App)))
      } catch (error) {
        report('main-slot', error?.stack ?? error)
      }

      try {
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 0, label: () => 'Sessions' },
            (owner = {}) => h(Icon, { size: owner.size ?? 18 }),
          ),
        )
      } catch (error) {
        report('panellist-slot', error?.stack ?? error)
      }

      const tabDefinition = {
        id: SEARCH_TAB_ID,
        kind: SEARCH_TAB_KIND,
        priority: 'builtin',
        title: () => t('Sitzungssuche'),
        guide: [
          {
            id: 'search',
            order: 30,
            title: () => t('Sitzungssuche'),
            description: () => t('Im Inhalt aller Sessions suchen und Treffer öffnen'),
          },
        ],
      }

      // Der Dienst existiert beim Aktivieren oft noch nicht. ctx.inject wartet auf
      // ihn, statt einmal zu greifen und leer auszusteigen.
      const registerType = (tabs) => {
        try {
          tabs.register(tabDefinition)
          report('tabs-register', 'ok (inject)')
        } catch (error) {
          const message = String(error?.message ?? error)
          if (!message.includes('already registered')) report('tabs-register', error?.stack ?? error)
        }
      }

      if (typeof ctx.inject === 'function') {
        const start = () =>
          ctx.inject(['sidebarRightTabs'], (child) => registerType(child.sidebarRightTabs))?.dispose
        if (typeof ctx.effect === 'function') ctx.effect(start, 'dsh-session-manager: search tab type')
        else start()
      } else {
        const legacy = ctx.get('sidebarRightTabs')
        if (legacy !== undefined && typeof legacy.register === 'function') registerType(legacy)
        else report('tabs-register', 'kein ctx.inject und kein Dienst')
      }

      // Guide-Karte: der Einstieg, wenn die rechte Leiste noch leer ist.
      try {
        ctx.slots.inject('sidebar.right.tab.guide.entry', () =>
          ctx.slots.register({ name: 'sidebar.right.tab.guide.entry', key: SEARCH_TAB_ID }, () =>
            h(
              'button',
              {
                type: 'button',
                onClick: () => openSearchTab(ctx),
                style: {
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  padding: '10px 12px',
                  marginBottom: '8px',
                  borderRadius: '8px',
                  border: '1px solid var(--dsw-alias-border-l3, rgba(128,128,128,.35))',
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                  fontSize: '12.5px',
                  lineHeight: 1.45,
                },
              },
              h('div', { style: { fontWeight: 600 } }, t('Sitzungssuche')),
              h('div', { style: { opacity: 0.7, marginTop: '2px' } }, t('Suchbegriffe im Inhalt aller Sessions finden')),
            ),
          ),
        )
      } catch (error) {
        report('guide-slot', error?.stack ?? error)
      }

      try {
        ctx.slots.inject('sidebar.right.pane.tab', () =>
          ctx.slots.register(
            {
              name: 'sidebar.right.pane.tab',
              key: SEARCH_TAB_ID,
              inject: (sessionId) => ({ sessionId }),
            },
            makeSessionSearchTab(ctx),
          ),
        )
      } catch (error) {
        report('pane-slot', error?.stack ?? error)
      }
    }

    return { name: 'dsh-session-manager', inject: ['slots'], apply }
  },
})
