import { NextResponse } from 'next/server'
import { automationExceptionBodySchema } from '@/lib/api-body-schemas'
import { decideException } from '@/lib/automation/engine'
import { automationError, automationWrite } from '@/lib/automation/route'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-exception', automationExceptionBodySchema)
  if (!auth.ok) return auth.response
  const res = await decideException(auth.ctx.admin, {
    clientId: auth.ctx.clientId,
    userId: auth.ctx.userId,
    exceptionId: auth.body.exception_id,
    approve: auth.body.decision === 'approve',
    overrides: auth.body.overrides,
  })
  return res.ok ? NextResponse.json({ ok: true }) : automationError(res.error ?? 'הפעולה נכשלה')
}
