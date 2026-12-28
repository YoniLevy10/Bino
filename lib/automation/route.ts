import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { requireSessionClientId, requireSessionWriteAccess, type SessionClientContext } from '@/lib/auth-api/api-auth'
import { formatZodError } from '@/lib/errors/format-zod-error'
import { checkAuthenticatedPostRouteLimit } from '@/lib/shared/rate-limit'
import { isAutomationEnabled } from '@/lib/automation/flags'

type Guarded<T> = ({ ok: true; ctx: SessionClientContext } & T) | { ok: false; response: NextResponse }

export function automationError(error: string, status = 400) {
  return NextResponse.json({ error }, { status })
}

function disabled() {
  return NextResponse.json({ error: 'מנוע האוטומציה כבוי', code: 'AUTOMATION_DISABLED' }, { status: 503 })
}

export async function automationRead(): Promise<Guarded<object>> {
  if (!isAutomationEnabled()) return { ok: false, response: disabled() }
  return requireSessionClientId()
}

export async function automationWrite<S extends z.ZodType>(
  req: Request,
  slug: string,
  schema: S
): Promise<Guarded<{ body: z.output<S> }>> {
  if (!isAutomationEnabled()) return { ok: false, response: disabled() }
  const auth = await requireSessionWriteAccess()
  if (!auth.ok) return auth
  const rl = await checkAuthenticatedPostRouteLimit(auth.ctx.admin, auth.ctx.userId, slug)
  if (rl.isLimited) return { ok: false, response: automationError('יותר מדי בקשות', 429) }
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return { ok: false, response: automationError('JSON לא תקין') }
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) return { ok: false, response: automationError(formatZodError(parsed.error)) }
  return { ok: true, ctx: auth.ctx, body: parsed.data }
}

export function projectIdParam(req: Request): string | null {
  const id = new URL(req.url).searchParams.get('project_id') ?? ''
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null
}
