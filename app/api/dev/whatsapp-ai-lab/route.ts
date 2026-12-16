/**
 * WhatsApp AI Agent Testing Lab API — developer / superadmin only.
 * Disabled in production unless WHATSAPP_AI_LAB_ENABLED=true.
 */
import { NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/superadmin/superadmin-auth'
import { WhatsAppAiLabSimulator } from '@/lib/whatsapp-ai-lab/simulator'
import { WHATSAPP_AI_LAB_SCENARIOS } from '@/lib/whatsapp-ai-lab/scenarios'
import { runAllLabScenarios, runLabScenario } from '@/lib/whatsapp-ai-lab/run-scenario'
import type { LabResidentMode } from '@/lib/whatsapp-ai-lab/types'
import type { ResidentLang } from '@/lib/whatsapp/whatsapp-bilingual-template'
import type { AiChatDecision } from '@/lib/whatsapp-ai-chat/decision'

export const runtime = 'nodejs'

function labAllowed(): boolean {
  if (process.env.WHATSAPP_AI_LAB_ENABLED === 'true') return true
  if (process.env.NODE_ENV === 'production') return false
  return true
}

export async function GET() {
  if (!labAllowed()) {
    return NextResponse.json({ error: 'WhatsApp AI lab disabled' }, { status: 404 })
  }
  const auth = await requireSuperAdmin()
  if (!auth.ok) return auth.response

  return NextResponse.json({
    ok: true,
    scenarios: WHATSAPP_AI_LAB_SCENARIOS.map((s) => ({
      id: s.id,
      title: s.title,
      language: s.language,
      residentMode: s.residentMode,
      turns: s.turns.length,
    })),
  })
}

export async function POST(req: Request) {
  if (!labAllowed()) {
    return NextResponse.json({ error: 'WhatsApp AI lab disabled' }, { status: 404 })
  }
  const auth = await requireSuperAdmin()
  if (!auth.ok) return auth.response

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const action = String(body.action || '')

  if (action === 'list_scenarios') {
    return NextResponse.json({ scenarios: WHATSAPP_AI_LAB_SCENARIOS })
  }

  if (action === 'run_scenario') {
    const id = String(body.scenarioId || '')
    const result = await runLabScenario(id)
    return NextResponse.json(result)
  }

  if (action === 'run_all_scenarios') {
    const results = await runAllLabScenarios()
    return NextResponse.json({
      results,
      passed: results.filter((r) => r.ok).length,
      total: results.length,
    })
  }

  if (action === 'turn') {
    const text = String(body.text || '').trim()
    if (!text) return NextResponse.json({ error: 'text required' }, { status: 400 })

    const sim = new WhatsAppAiLabSimulator({
      residentMode: (body.residentMode as LabResidentMode) || 'known',
      language: (body.language as ResidentLang) || 'he',
      projectKnown: body.projectKnown !== false,
      simulateModelFailure: body.simulateModelFailure === true,
      simulateMetaFailure: body.simulateMetaFailure === true,
      useRealModel: body.useRealModel === true && process.env.WHATSAPP_AI_LAB_REAL_MODEL === 'true',
      cannedDecisions: Array.isArray(body.cannedDecisions)
        ? (body.cannedDecisions as AiChatDecision[])
        : undefined,
      residentName:
        body.residentMode === 'known' ? String(body.residentName || 'Lab Resident') : undefined,
    })
    if (Array.isArray(body.historyOverride)) {
      sim.seedHistory(
        body.historyOverride as Array<{ role: 'user' | 'assistant'; text: string }>
      )
    }
    if (typeof body.registerState === 'string' || body.registerState === null) {
      sim.seedRegisterState(
        (body.registerState as string | null) ?? null,
        typeof body.pendingDescription === 'string' ? body.pendingDescription : undefined
      )
    }

    const trace = await sim.sendUserMessage(text)
    return NextResponse.json({
      trace,
      session: sim.snapshot(),
      export: sim.exportJson(typeof body.scenarioId === 'string' ? body.scenarioId : null),
    })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
