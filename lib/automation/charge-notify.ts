import type { SupabaseClient } from '@supabase/supabase-js'
import { getPublicPayUrl } from '@/lib/shared/public-app-url'
import { sendAutomationMessage, type SendResult } from '@/lib/automation/messaging'

export function money(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

export async function buildingAccountLine(admin: SupabaseClient, clientId: string, projectId: string | null) {
  if (!projectId) return null
  const { data: bank } = await admin
    .from('building_bank_accounts')
    .select('bank_code, branch_number, account_number, iban')
    .eq('client_id', clientId)
    .eq('project_id', projectId)
    .eq('is_active', true)
    .maybeSingle()
  if (!bank) return null
  return [bank.bank_code, bank.branch_number, bank.account_number].filter(Boolean).join('-') || (bank.iban as string | null) || null
}

export async function notifyNewCharge(
  admin: SupabaseClient,
  input: {
    clientId: string
    charge: { id: string; project_id: string | null; title: string; amount: number; public_token: string; payment_reference?: string | null }
    name: string | null
    phone: string
    manual?: boolean
  }
): Promise<SendResult> {
  const { charge } = input
  const url = getPublicPayUrl(charge.public_token)
  const name = input.name?.trim() || 'דייר/ת'
  const account = await buildingAccountLine(admin, input.clientId, charge.project_id)
  const amount = money(Number(charge.amount))
  return sendAutomationMessage(admin, {
    clientId: input.clientId,
    dedupeKey: input.manual ? `charge_new:${charge.id}:${Math.floor(Date.now() / 60_000)}` : `charge_new:${charge.id}`,
    phone: input.phone,
    audience: 'resident',
    template: 'charge_new',
    params: [name, charge.title, amount, url],
    smsBody: [
      `שלום ${name}, ${charge.title} בסך ${amount} ש"ח.`,
      account ? `להעברה: ${account}` : null,
      charge.payment_reference ? `אסמכתה: ${charge.payment_reference}` : null,
      url,
    ]
      .filter(Boolean)
      .join('\n'),
    entityType: 'collection_charge',
    entityId: charge.id,
    manual: input.manual,
  })
}
