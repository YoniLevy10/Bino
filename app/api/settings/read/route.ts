import { NextResponse } from 'next/server'
import { requireSessionClientId } from '@/lib/auth-api/api-auth'
import { CLIENT_SETTINGS_READ_SELECT } from '@/lib/client/client-settings-select'

const SETTINGS_READ_SELECT_PRE_MANAGER_WA_FLAG = CLIENT_SETTINGS_READ_SELECT.replace(
  ', wa_notify_manager_on_ticket_open',
  ''
)

/** Tenant settings for dashboard UI — secrets never leave the server. */
export async function GET() {
  const auth = await requireSessionClientId()
  if (!auth.ok) return auth.response

  let { data, error } = await auth.ctx.admin
    .from('clients')
    .select(CLIENT_SETTINGS_READ_SELECT)
    .eq('id', auth.ctx.clientId)
    .maybeSingle()

  if (
    error?.message &&
    /country|currency|timezone|preferred_language/.test(error.message)
  ) {
    const fallbackSelect = CLIENT_SETTINGS_READ_SELECT.replace(
      ', country, currency, timezone',
      ''
    )
    const retryLocale = await auth.ctx.admin
      .from('clients')
      .select(fallbackSelect)
      .eq('id', auth.ctx.clientId)
      .maybeSingle()
    data = retryLocale.data
    error = retryLocale.error
  }

  // Soft fallback until migration 162 is applied on the project.
  if (error?.message?.includes('wa_notify_manager_on_ticket_open')) {
    const retry = await auth.ctx.admin
      .from('clients')
      .select(SETTINGS_READ_SELECT_PRE_MANAGER_WA_FLAG)
      .eq('id', auth.ctx.clientId)
      .maybeSingle()
    data = retry.data
    error = retry.error
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data) {
    return NextResponse.json({ error: 'Client not found' }, { status: 404 })
  }

  const row = data as unknown as Record<string, unknown>
  const whatsapp_access_token_set = Boolean(
    typeof row.whatsapp_access_token === 'string' && row.whatsapp_access_token.trim()
  )
  const icount_api_token_set = Boolean(
    typeof row.icount_api_token === 'string' && row.icount_api_token.trim()
  )

  delete row.whatsapp_access_token
  delete row.icount_api_token

  if (row.wa_notify_manager_on_ticket_open === undefined) {
    row.wa_notify_manager_on_ticket_open = false
  }

  return NextResponse.json({
    ...row,
    whatsapp_access_token_set,
    icount_api_token_set,
  })
}
