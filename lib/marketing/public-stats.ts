import type { SupabaseClient } from '@supabase/supabase-js'

export type MarketingPublicStatsPayload = {
  computed_at: string
  tickets_closed: number | null
  projects_active: number | null
  whatsapp_messages_12m: number | null
  residents_connected: number | null
}

const PROD_CLIENT_FILTER = `
  is_active = true
  AND COALESCE(name, '') NOT ILIKE '%sandbox%'
  AND COALESCE(slug, '') NOT LIKE 'bino-sandbox-%'
`

async function countExact(
  admin: SupabaseClient,
  table: string,
  apply: (q: ReturnType<SupabaseClient['from']>) => unknown
): Promise<number | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- dynamic table
  let q = (admin as any).from(table).select('id', { count: 'exact', head: true })
  q = apply(q) as typeof q
  const { count, error } = await q
  if (error) return null
  return typeof count === 'number' ? count : 0
}

/** READ aggregates for marketing social proof — exclude sandbox tenants. */
export async function computeMarketingPublicStats(
  admin: SupabaseClient
): Promise<MarketingPublicStatsPayload> {
  const { data: clients, error: clientsErr } = await admin
    .from('clients')
    .select('id')
    .eq('is_active', true)
    .not('name', 'ilike', '%sandbox%')
    .not('slug', 'like', 'bino-sandbox-%')

  if (clientsErr || !clients?.length) {
    return {
      computed_at: new Date().toISOString(),
      tickets_closed: null,
      projects_active: null,
      whatsapp_messages_12m: null,
      residents_connected: null,
    }
  }

  const clientIds = clients.map((c) => (c as { id: string }).id)
  const since = new Date()
  since.setFullYear(since.getFullYear() - 1)
  const sinceIso = since.toISOString()

  const [tickets_closed, projects_active, whatsapp_messages_12m, residents_connected] =
    await Promise.all([
      countExact(admin, 'tickets', (q) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (q as any)
          .in('client_id', clientIds)
          .is('deleted_at', null)
          .not('closed_at', 'is', null)
          .or('is_merged.is.null,is_merged.eq.false')
      ),
      countExact(admin, 'projects', (q) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (q as any).in('client_id', clientIds).eq('is_active', true)
      ),
      countExact(admin, 'whatsapp_messages', (q) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (q as any).in('client_id', clientIds).gte('created_at', sinceIso)
      ),
      countExact(admin, 'residents', (q) =>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (q as any).in('client_id', clientIds)
      ),
    ])

  return {
    computed_at: new Date().toISOString(),
    tickets_closed,
    projects_active,
    whatsapp_messages_12m,
    residents_connected,
  }
}

export async function upsertMarketingPublicStats(
  admin: SupabaseClient,
  stats: MarketingPublicStatsPayload
): Promise<void> {
  const { error } = await admin.from('marketing_public_stats').upsert(
    {
      id: 'latest',
      computed_at: stats.computed_at,
      tickets_closed: stats.tickets_closed,
      projects_active: stats.projects_active,
      whatsapp_messages_12m: stats.whatsapp_messages_12m,
      residents_connected: stats.residents_connected,
      meta: { source: 'cron', filter: PROD_CLIENT_FILTER.trim() },
    },
    { onConflict: 'id' }
  )
  if (error) throw new Error(error.message)
}

export async function readMarketingPublicStats(
  admin: SupabaseClient
): Promise<MarketingPublicStatsPayload | null> {
  const { data, error } = await admin
    .from('marketing_public_stats')
    .select(
      'computed_at, tickets_closed, projects_active, whatsapp_messages_12m, residents_connected'
    )
    .eq('id', 'latest')
    .maybeSingle()
  if (error || !data) return null
  const row = data as MarketingPublicStatsPayload
  return {
    computed_at: row.computed_at,
    tickets_closed: row.tickets_closed ?? null,
    projects_active: row.projects_active ?? null,
    whatsapp_messages_12m: row.whatsapp_messages_12m ?? null,
    residents_connected: row.residents_connected ?? null,
  }
}

/** Hide metric if null/zero — landing should not show unverified numbers. */
export function publicStatsForApi(stats: MarketingPublicStatsPayload | null): {
  computed_at: string | null
  metrics: { label: string; value: string; note: string }[]
} {
  if (!stats) return { computed_at: null, metrics: [] }
  const candidates: { label: string; raw: number | null; note: string }[] = [
    { label: 'תקלות שטופלו', raw: stats.tickets_closed, note: 'ספירה מצטברת בפלטפורמה' },
    { label: 'בניינים ופרויקטים פעילים', raw: stats.projects_active, note: 'פרויקטים פעילים' },
    {
      label: 'הודעות וואטסאפ תפעוליות',
      raw: stats.whatsapp_messages_12m,
      note: '12 חודשים אחרונים — הודעות, לא תקלות',
    },
    { label: 'דיירים מחוברים', raw: stats.residents_connected, note: 'רשומות דיירים פעילות' },
  ]
  return {
    computed_at: stats.computed_at,
    metrics: candidates
      .filter((c): c is { label: string; raw: number; note: string } => typeof c.raw === 'number' && c.raw > 0)
      .map((c) => ({
        label: c.label,
        value: `${c.raw.toLocaleString('he-IL')}+`,
        note: c.note,
      })),
  }
}
