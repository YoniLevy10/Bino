import type { SupabaseClient } from '@supabase/supabase-js'
import { PAID_ADDON_KEYS, clientHasPaidAddon } from '@/lib/addons/paid-addons'
import { syncBuildingExpense, voidBuildingExpense } from '@/lib/automation/accounting'
import { pushNewExceptions } from '@/lib/automation/alerts'
import { syncClientBank } from '@/lib/automation/bank-sync'
import { handleChargeOpened } from '@/lib/automation/collections'
import { runAutomationForClient } from '@/lib/automation/engine'
import { enqueueJob, type AutomationJob, type JobHandler } from '@/lib/automation/jobs'
import { sendAutomationMessage, type AutomationMessageInput } from '@/lib/automation/messaging'
import { issueReceiptsForCharge } from '@/lib/automation/receipts'
import { isMessagingWindow, nextMessagingWindow } from '@/lib/automation/schedule'
import { loadActivePolicies, loadSettings } from '@/lib/automation/store'
import { dispatchTicket, expireDispatch, handleTicketClosed, remindVisit } from '@/lib/automation/tickets'

const str = (job: AutomationJob, k: string) => String(job.payload[k] ?? '')

/** Hold work while the tenant is paused instead of dropping it. */
function active(fn: JobHandler): JobHandler {
  return async (admin, job) => {
    if ((await loadSettings(admin, job.client_id)).paused) return { retryAt: new Date(Date.now() + 60 * 60_000) }
    return fn(admin, job)
  }
}

async function stillRelevant(admin: SupabaseClient, m: AutomationMessageInput): Promise<boolean> {
  if (m.entityType === 'ticket' && m.entityId) {
    const { data } = await admin.from('tickets').select('status, deleted_at').eq('id', m.entityId).eq('client_id', m.clientId).maybeSingle()
    if (!data || data.deleted_at) return false
    if (m.template === 'fix_verify') return data.status === 'CLOSED'
    if (m.template === 'worker_offer') {
      const id = m.reply?.payload?.dispatch_id as string | undefined
      if (!id) return true
      const { data: d } = await admin.from('ticket_dispatches').select('status').eq('id', id).maybeSingle()
      return d?.status === 'offered'
    }
    return m.template === 'quote_decision' || data.status !== 'CLOSED'
  }
  if (m.entityType === 'collection_charge' && m.entityId && (m.template === 'charge_new' || m.template === 'charge_reminder')) {
    const { data } = await admin.from('collection_charges').select('status').eq('id', m.entityId).eq('client_id', m.clientId).maybeSingle()
    return data?.status === 'sent'
  }
  return true
}

export const JOB_HANDLERS: Record<string, JobHandler> = {
  client_sweep: async (admin, job) => {
    await runAutomationForClient(admin, job.client_id)
  },
  bank_sync: async (admin, job) => {
    const res = await syncClientBank(admin, job.client_id)
    if (res && res.transactionsUpserted > 0) {
      const { policies } = await loadActivePolicies(admin, job.client_id)
      if (policies.bank_match.mode !== 'off' || policies.expense_reconcile.mode !== 'off') {
        await enqueueJob(admin, { clientId: job.client_id, kind: 'client_sweep', dedupeKey: `after:${job.dedupe_key}` })
      }
    }
  },
  send_message: active(async (admin, job) => {
    if (!isMessagingWindow()) return { retryAt: nextMessagingWindow() }
    const m = { ...(job.payload as unknown as AutomationMessageInput), clientId: job.client_id }
    if (!(await stillRelevant(admin, m))) return
    const res = await sendAutomationMessage(admin, m)
    if (!res.ok && res.status === 'failed') throw new Error(res.error)
  }),
  ticket_opened: active(async (admin, job) => {
    await dispatchTicket(admin, job.client_id, str(job, 'ticket_id'))
    await pushNewExceptions(admin, job.client_id).catch(() => 0)
  }),
  ticket_closed: active(async (admin, job) => {
    await handleTicketClosed(admin, job.client_id, str(job, 'ticket_id'))
  }),
  dispatch_timeout: active(async (admin, job) => {
    await expireDispatch(admin, job.client_id, str(job, 'dispatch_id'))
  }),
  visit_reminder: async (admin, job) => {
    if ((await loadSettings(admin, job.client_id)).paused) return
    await remindVisit(admin, job.client_id, str(job, 'visit_id'))
  },
  charge_opened: active(async (admin, job) => {
    if (!(await clientHasPaidAddon(admin, job.client_id, PAID_ADDON_KEYS.collections))) return
    await handleChargeOpened(admin, job.client_id, str(job, 'charge_id'))
  }),
  charge_paid: active(async (admin, job) => {
    if (!(await clientHasPaidAddon(admin, job.client_id, PAID_ADDON_KEYS.collections))) return
    const { policies } = await loadActivePolicies(admin, job.client_id)
    await issueReceiptsForCharge(admin, job.client_id, str(job, 'charge_id'), policies.payment_receipts)
  }),
  expense_sync: active(async (admin, job) => {
    const { policies } = await loadActivePolicies(admin, job.client_id)
    await syncBuildingExpense(admin, job.client_id, str(job, 'expense_id'), policies.accounting_sync)
  }),
  expense_void: active(async (admin, job) => {
    await voidBuildingExpense(admin, job.client_id, str(job, 'expense_id'))
  }),
}
