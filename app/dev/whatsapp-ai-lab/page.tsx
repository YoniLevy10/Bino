'use client'

/**
 * WhatsApp AI Agent Testing Lab — developer UI.
 * Uses production orchestration via /api/dev/whatsapp-ai-lab (superadmin + non-prod / flag).
 */
import { useCallback, useEffect, useState, type CSSProperties } from 'react'

type HistoryItem = { role: 'user' | 'assistant'; text: string }

type Trace = {
  userText: string
  botReplies: string[]
  serverResult: { kind: string; description?: string; language?: string }
  modelDecision: unknown
  latencyMs: number
  sessionState: {
    tickets: Array<{ description: string }>
    handoffs: number
    registerState: string | null
    history: HistoryItem[]
  }
}

type ScenarioMeta = { id: string; title: string; language: string; residentMode: string; turns: number }

export default function WhatsAppAiLabPage() {
  const [scenarios, setScenarios] = useState<ScenarioMeta[]>([])
  const [error, setError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [traces, setTraces] = useState<Trace[]>([])
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [residentMode, setResidentMode] = useState<'known' | 'unknown'>('known')
  const [language, setLanguage] = useState<'he' | 'en' | 'fr'>('he')
  const [projectKnown, setProjectKnown] = useState(true)
  const [simulateModelFailure, setSimulateModelFailure] = useState(false)
  const [simulateMetaFailure, setSimulateMetaFailure] = useState(false)
  const [registerState, setRegisterState] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [scenarioReport, setScenarioReport] = useState<string | null>(null)
  const [lastExport, setLastExport] = useState<string | null>(null)

  const loadScenarios = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/dev/whatsapp-ai-lab', { credentials: 'same-origin' })
      const json = (await res.json()) as { scenarios?: ScenarioMeta[]; error?: string }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      setScenarios(json.scenarios || [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load lab')
    }
  }, [])

  useEffect(() => {
    void loadScenarios()
  }, [loadScenarios])

  function resetChat() {
    setTraces([])
    setHistory([])
    setRegisterState(null)
    setScenarioReport(null)
    setLastExport(null)
  }

  async function sendTurn(text: string) {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/dev/whatsapp-ai-lab', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'turn',
          text: trimmed,
          residentMode,
          language,
          projectKnown,
          simulateModelFailure,
          simulateMetaFailure,
          historyOverride: history,
          registerState,
        }),
      })
      const json = (await res.json()) as {
        error?: string
        trace?: Trace
        session?: { history: HistoryItem[]; registerState: string | null }
        export?: unknown
      }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      if (json.trace) setTraces((prev) => [...prev, json.trace!])
      if (json.session?.history) setHistory(json.session.history)
      if (json.session) setRegisterState(json.session.registerState)
      if (json.export) setLastExport(JSON.stringify(json.export, null, 2))
      setInput('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Turn failed')
    } finally {
      setBusy(false)
    }
  }

  async function runAllScenarios() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/dev/whatsapp-ai-lab', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_all_scenarios' }),
      })
      const json = (await res.json()) as {
        error?: string
        passed?: number
        total?: number
        results?: Array<{ scenarioId: string; ok: boolean; failures: string[] }>
      }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      const lines = (json.results || []).map(
        (r) => `${r.ok ? 'PASS' : 'FAIL'} ${r.scenarioId}${r.failures.length ? ` — ${r.failures.join('; ')}` : ''}`
      )
      setScenarioReport(`Passed ${json.passed}/${json.total}\n${lines.join('\n')}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Scenario run failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      dir="ltr"
      style={{
        minHeight: '100vh',
        background: 'linear-gradient(160deg, #0f172a 0%, #1e293b 45%, #0f766e 100%)',
        color: '#e2e8f0',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        padding: '24px 16px 48px',
      }}
    >
      <div style={{ maxWidth: 1100, margin: '0 auto' }}>
        <header style={{ marginBottom: 20 }}>
          <p style={{ margin: 0, opacity: 0.7, fontSize: 12, letterSpacing: '0.08em' }}>BINO DEV</p>
          <h1 style={{ margin: '4px 0 8px', fontSize: 28, fontWeight: 700 }}>WhatsApp AI Agent Lab</h1>
          <p style={{ margin: 0, opacity: 0.85, maxWidth: 640, lineHeight: 1.45 }}>
            Simulated residents against production <code>runClientWhatsAppAiChat</code> (DI). No Meta
            sends. Superadmin only; disabled in production unless <code>WHATSAPP_AI_LAB_ENABLED=true</code>.
          </p>
        </header>

        {error && (
          <div
            style={{
              background: '#7f1d1d',
              border: '1px solid #f87171',
              padding: 12,
              borderRadius: 8,
              marginBottom: 16,
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) minmax(280px, 340px)',
            gap: 16,
          }}
        >
          <section
            style={{
              background: 'rgba(15,23,42,0.72)',
              border: '1px solid rgba(148,163,184,0.35)',
              borderRadius: 12,
              display: 'flex',
              flexDirection: 'column',
              minHeight: 520,
            }}
          >
            <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
              {traces.length === 0 && (
                <p style={{ opacity: 0.6 }}>Send a message to start a multi-turn simulation.</p>
              )}
              {traces.map((t, i) => (
                <div key={i} style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      background: '#134e4a',
                      padding: '8px 12px',
                      borderRadius: 10,
                      marginLeft: 40,
                      marginBottom: 6,
                    }}
                  >
                    <strong>Resident</strong>
                    <div>{t.userText}</div>
                  </div>
                  {t.botReplies.map((r, j) => (
                    <div
                      key={j}
                      style={{
                        background: '#1e293b',
                        padding: '8px 12px',
                        borderRadius: 10,
                        marginRight: 40,
                        marginBottom: 6,
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      <strong>Bot</strong>
                      <div>{r}</div>
                    </div>
                  ))}
                  <div style={{ fontSize: 11, opacity: 0.65, marginTop: 4 }}>
                    result={t.serverResult.kind}
                    {t.serverResult.description ? ` · ${t.serverResult.description}` : ''} ·{' '}
                    {t.latencyMs}ms
                  </div>
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void sendTurn(input)
              }}
              style={{
                display: 'flex',
                gap: 8,
                padding: 12,
                borderTop: '1px solid rgba(148,163,184,0.25)',
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type like a WhatsApp resident…"
                style={{
                  flex: 1,
                  background: '#0f172a',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  color: '#f8fafc',
                  padding: '10px 12px',
                }}
              />
              <button
                type="submit"
                disabled={busy}
                style={{
                  background: '#14b8a6',
                  color: '#042f2e',
                  border: 0,
                  borderRadius: 8,
                  padding: '0 16px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Send
              </button>
            </form>
          </section>

          <aside style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                background: 'rgba(15,23,42,0.72)',
                border: '1px solid rgba(148,163,184,0.35)',
                borderRadius: 12,
                padding: 14,
              }}
            >
              <h2 style={{ margin: '0 0 10px', fontSize: 14 }}>Config</h2>
              <label style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
                Resident
                <select
                  value={residentMode}
                  onChange={(e) => setResidentMode(e.target.value as 'known' | 'unknown')}
                  style={selectStyle}
                >
                  <option value="known">known</option>
                  <option value="unknown">unknown</option>
                </select>
              </label>
              <label style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>
                Language
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'he' | 'en' | 'fr')}
                  style={selectStyle}
                >
                  <option value="he">he</option>
                  <option value="en">en</option>
                  <option value="fr">fr</option>
                </select>
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, marginBottom: 6 }}>
                <input
                  type="checkbox"
                  checked={projectKnown}
                  onChange={(e) => setProjectKnown(e.target.checked)}
                />
                Building known
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, marginBottom: 6 }}>
                <input
                  type="checkbox"
                  checked={simulateModelFailure}
                  onChange={(e) => setSimulateModelFailure(e.target.checked)}
                />
                Simulate AI failure
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, marginBottom: 10 }}>
                <input
                  type="checkbox"
                  checked={simulateMetaFailure}
                  onChange={(e) => setSimulateMetaFailure(e.target.checked)}
                />
                Simulate Meta failure
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={resetChat} style={btnSecondary}>
                  Reset
                </button>
                <button type="button" onClick={() => void runAllScenarios()} style={btnSecondary} disabled={busy}>
                  Run scenarios
                </button>
              </div>
            </div>

            <div
              style={{
                background: 'rgba(15,23,42,0.72)',
                border: '1px solid rgba(148,163,184,0.35)',
                borderRadius: 12,
                padding: 14,
                fontSize: 12,
              }}
            >
              <h2 style={{ margin: '0 0 8px', fontSize: 14 }}>Inspect</h2>
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', opacity: 0.9 }}>
                {JSON.stringify(
                  {
                    registerState,
                    tickets: traces.at(-1)?.sessionState.tickets ?? [],
                    handoffs: traces.at(-1)?.sessionState.handoffs ?? 0,
                    lastDecision: traces.at(-1)?.modelDecision ?? null,
                    lastResult: traces.at(-1)?.serverResult ?? null,
                  },
                  null,
                  2
                )}
              </pre>
            </div>

            {scenarioReport && (
              <pre
                style={{
                  background: 'rgba(15,23,42,0.72)',
                  border: '1px solid rgba(148,163,184,0.35)',
                  borderRadius: 12,
                  padding: 14,
                  fontSize: 11,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {scenarioReport}
              </pre>
            )}

            {lastExport && (
              <button
                type="button"
                style={btnSecondary}
                onClick={() => {
                  void navigator.clipboard.writeText(lastExport)
                }}
              >
                Copy export JSON
              </button>
            )}

            <div style={{ fontSize: 11, opacity: 0.65 }}>
              Scenarios loaded: {scenarios.length}
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}

const selectStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  marginTop: 4,
  background: '#0f172a',
  border: '1px solid #334155',
  borderRadius: 6,
  color: '#f8fafc',
  padding: 8,
}

const btnSecondary: CSSProperties = {
  background: '#334155',
  color: '#f8fafc',
  border: 0,
  borderRadius: 8,
  padding: '8px 12px',
  cursor: 'pointer',
  fontSize: 12,
}
