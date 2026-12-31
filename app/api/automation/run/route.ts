import { withTenantScope } from '@/lib/i18n/tenant-scope'
import { NextResponse } from 'next/server'
import { automationRunBodySchema } from '@/lib/api-body-schemas'
import { runAutomationForClient } from '@/lib/automation/engine'
import { automationError, automationWrite } from '@/lib/automation/route'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-run', automationRunBodySchema)
  if (!auth.ok) return auth.response
  try {
    const result = await withTenantScope(auth.ctx.admin, auth.ctx.clientId, () => runAutomationForClient(auth.ctx.admin, auth.ctx.clientId))
    return NextResponse.json({ ok: true, result })
  } catch {
    return automationError('הרצת האוטומציה נכשלה', 500)
  }
}
