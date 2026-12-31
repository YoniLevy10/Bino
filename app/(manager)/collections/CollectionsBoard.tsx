'use client'
import { uiIntlLocale } from '@/lib/i18n/runtime'

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { withClientId } from '@/lib/supabase/with-client-id'
import { toast, asyncHandler, errorMessageFromResponseJson } from '@/lib/errors/error-handler'
import {
  toastCollectionsBulkSendOutcome,
  toastCollectionsSmsOutcome,
} from '@/lib/collections/collections-notify-toast'
import {
  fetchWithTimeout,
  DEFAULT_FETCH_TIMEOUT_MS,
  MUTATION_FETCH_TIMEOUT_MS,
  LONG_RUNNING_FETCH_TIMEOUT_MS,
} from '@/lib/shared/fetch-with-timeout'
import { getIsMobileViewport } from '@/lib/shared/mobile-viewport'
import { getClientPublicOrigin } from '@/lib/shared/public-origin'
import { useTenantProjectsList } from '@/lib/hooks/use-projects-list'
import {
  COLLECTION_CHARGE_STATUS_COLORS,
  COLLECTION_CHARGE_STATUS_LABELS,
  formatChargeAmountIls,
  type CollectionChargeListItem,
  type CollectionChargeStatus,
} from '@/lib/collections/collection-charges'
import { residentMatchesQuery } from '@/lib/collections/collection-resident-search'
import {
  Button,
  Drawer,
  EmptyState,
  ErrorState,
  FilterTabs,
  SearchInput,
  Select,
  theme,
} from '@/app/components/ui'
import { PageTransitionLoader } from '@/app/components/page-skeleton'
import {
  GROW_STATUS_TONE_COLOR,
  growProjectStatusView,
} from '@/lib/payments/grow-project-status'
import { UnitLedgerDrawer } from '@/app/(manager)/collections/UnitLedgerDrawer'

type GrowProjectSummary = {
  id: string
  name: string | null
  grow_enabled?: boolean | null
  grow_user_id?: string | null
  grow_onboarding_status?: string | null
  ready?: boolean
}

/** Board reads — fail faster than mutations so the UI can retry instead of hanging. */
const BOARD_READ_TIMEOUT_MS = Math.max(DEFAULT_FETCH_TIMEOUT_MS, 15_000)

type ProjectOption = { id: string; name: string }
type ResidentOption = {
  id: string
  full_name: string
  apartment_number: string | null
  phone: string | null
  normalized_phone: string | null
  project_id?: string | null
}

type SummaryChips = {
  sent: number
  paid: number
  pending: number
  failed: number
}

type MoneySummary = {
  collected: number
  outstanding: number
  billed: number
  collection_rate: number
  open_count: number
  paid_count: number
}

type BulkPreviewRow = ResidentOption & { amount: string; selected: boolean }

function formatDateHe(iso: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString(uiIntlLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    })
  } catch {
    return '—'
  }
}

function residentPhone(r: { phone: string | null; normalized_phone?: string | null }): string {
  return (r.normalized_phone || r.phone || '').trim()
}

export function CollectionsBoard() {
  const [isMobile, setIsMobile] = useState(false)
  const [boardLoading, setBoardLoading] = useState(true)
  const [hasBoardData, setHasBoardData] = useState(false)
  const [boardError, setBoardError] = useState<string | null>(null)
  const hasBoardDataRef = useRef(false)
  const {
    clientId,
    projects: projectRows,
    error: projectsError,
  } = useTenantProjectsList()
  const projects: ProjectOption[] = useMemo(
    () => projectRows.map((p) => ({ id: p.id, name: p.name })),
    [projectRows]
  )
  const [items, setItems] = useState<CollectionChargeListItem[]>([])
  const [chips, setChips] = useState<SummaryChips>({ sent: 0, paid: 0, pending: 0, failed: 0 })
  const [money, setMoney] = useState<MoneySummary>({
    collected: 0,
    outstanding: 0,
    billed: 0,
    collection_rate: 0,
    open_count: 0,
    paid_count: 0,
  })

  const searchParams = useSearchParams()
  const [projectFilter, setProjectFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [periodFilter, setPeriodFilter] = useState('')

  const openBulkRequested = searchParams.get('open')?.trim() === 'bulk'

  useEffect(() => {
    const status = searchParams.get('status')?.trim()
    const projectId = searchParams.get('project_id')?.trim()
    if (status && ['draft', 'sent', 'paid', 'failed', 'cancelled', 'all'].includes(status)) {
      setStatusFilter(status)
    }
    if (projectId) setProjectFilter(projectId)
  }, [searchParams])

  const [bulkOpen, setBulkOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [ledgerCharge, setLedgerCharge] = useState<CollectionChargeListItem | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Bulk form
  const [bulkProjectId, setBulkProjectId] = useState('')
  const [bulkTitle, setBulkTitle] = useState('ועד בית')
  const [bulkPeriod, setBulkPeriod] = useState('')
  const [bulkMode, setBulkMode] = useState<'fixed' | 'per'>('fixed')
  const [bulkFixedAmount, setBulkFixedAmount] = useState('')
  const [bulkSkipNoPhone, setBulkSkipNoPhone] = useState(true)
  const [bulkRows, setBulkRows] = useState<BulkPreviewRow[]>([])
  const [bulkSending, setBulkSending] = useState(false)
  const [bulkResult, setBulkResult] = useState<string | null>(null)

  // Single create form
  const [cProjectId, setCProjectId] = useState('')
  const [cResidents, setCResidents] = useState<ResidentOption[]>([])
  const [cResidentId, setCResidentId] = useState('')
  const [cResidentQuery, setCResidentQuery] = useState('')
  const deferredResidentQuery = useDeferredValue(cResidentQuery)
  const [cResidentsLoading, setCResidentsLoading] = useState(false)
  const [cTitle, setCTitle] = useState('ועד בית')
  const [cAmount, setCAmount] = useState('')
  const [cDescription, setCDescription] = useState('')
  const [cPeriod, setCPeriod] = useState('')
  const [cSaving, setCSaving] = useState(false)
  const [accountReady, setAccountReady] = useState<boolean | null>(null)
  const [directCollections, setDirectCollections] = useState(false)
  const [accountMessage, setAccountMessage] = useState('')
  const [growLegalReady, setGrowLegalReady] = useState<boolean | null>(null)
  const [growProjects, setGrowProjects] = useState<GrowProjectSummary[]>([])
  const [growPanelProjectId, setGrowPanelProjectId] = useState('')

  useEffect(() => {
    const check = () => setIsMobile(getIsMobileViewport())
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  const loadAccountStatus = useCallback(async () => {
    try {
      const qs = projectFilter
        ? `?${new URLSearchParams({ project_id: projectFilter }).toString()}`
        : ''
      const res = await fetchWithTimeout(
        `/api/collections/account-status${qs}`,
        {},
        MUTATION_FETCH_TIMEOUT_MS
      )
      const body = (await res.json().catch(() => ({}))) as {
        ready?: boolean
        direct_collections?: boolean
        message?: string
        error?: string
        grow_legal_ready?: boolean
        projects?: GrowProjectSummary[]
      }
      if (!res.ok) {
        setAccountReady(false)
        setGrowLegalReady(null)
        setGrowProjects([])
        setAccountMessage(
          typeof body.error === 'string'
            ? body.error
            : 'לא ניתן לבדוק את חשבון Grow. היכנסו להגדרות.'
        )
        return
      }
      setAccountReady(body.ready === true)
      setDirectCollections(body.direct_collections === true)
      setGrowLegalReady(body.grow_legal_ready === true)
      const nextProjects = Array.isArray(body.projects) ? body.projects : []
      setGrowProjects(nextProjects)
      setGrowPanelProjectId((prev) => {
        if (projectFilter && nextProjects.some((p) => p.id === projectFilter)) {
          return projectFilter
        }
        if (prev && nextProjects.some((p) => p.id === prev)) return prev
        return nextProjects[0]?.id || ''
      })
      setAccountMessage(
        body.message ||
          (body.ready
            ? 'החשבון מוכן לגבייה.'
            : 'חסר חיבור Grow לבניין. היכנסו להגדרות → Grow וחברו userId לבניין.')
      )
    } catch {
      // Soft-fail: board can still show charges; avoid timeout toast spam.
      setAccountReady(null)
      setGrowLegalReady(null)
      setGrowProjects([])
      setGrowPanelProjectId('')
      setAccountMessage('')
    }
  }, [projectFilter])

  const loadCharges = useCallback(async () => {
    const params = new URLSearchParams()
    if (projectFilter) params.set('project_id', projectFilter)
    if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter)
    if (searchTerm.trim()) params.set('q', searchTerm.trim())
    if (periodFilter.trim()) params.set('period_label', periodFilter.trim())
    params.set('page_size', '100')

    // Independent fetches — one slow/failed summary must not discard a good charges list.
    const [listSettled, sumSettled] = await Promise.allSettled([
      fetchWithTimeout(`/api/collections/charges?${params.toString()}`, {}, BOARD_READ_TIMEOUT_MS),
      fetchWithTimeout(
        `/api/collections/summary?${new URLSearchParams({
          ...(projectFilter ? { project_id: projectFilter } : {}),
          ...(periodFilter.trim() ? { period_label: periodFilter.trim() } : {}),
        }).toString()}`,
        {},
        BOARD_READ_TIMEOUT_MS
      ),
    ])

    if (listSettled.status === 'rejected') {
      throw listSettled.reason instanceof Error
        ? listSettled.reason
        : new Error('טעינת חיובים נכשלה')
    }

    const listRes = listSettled.value
    const listJson = (await listRes.json().catch(() => ({}))) as {
      items?: CollectionChargeListItem[]
      error?: string
    }
    if (!listRes.ok) throw new Error(listJson.error || 'טעינת חיובים נכשלה')
    setItems(listJson.items || [])

    if (sumSettled.status === 'fulfilled') {
      const sumRes = sumSettled.value
      const sumJson = (await sumRes.json().catch(() => ({}))) as {
        chips?: SummaryChips
        money?: MoneySummary
        error?: string
      }
      if (sumRes.ok && sumJson.chips) setChips(sumJson.chips)
      if (sumRes.ok && sumJson.money) setMoney(sumJson.money)
    }
  }, [periodFilter, projectFilter, searchTerm, statusFilter])

  // Charges first (paint board); Grow account check in background (don't block / toast on slow Grow).
  useEffect(() => {
    if (!clientId) return
    void (async () => {
      if (!hasBoardDataRef.current) setBoardLoading(true)
      setBoardError(null)
      const ok = await asyncHandler(
        async () => {
          await loadCharges()
          hasBoardDataRef.current = true
          setHasBoardData(true)
          return true
        },
        { context: 'טעינת גביית ועד', showErrorToast: !hasBoardDataRef.current }
      )
      if (!ok && !hasBoardDataRef.current) {
        setBoardError('לא הצלחנו לטעון את הגבייה. בדקו את החיבור ונסו שוב.')
      }
      setBoardLoading(false)
      void loadAccountStatus()
    })()
  }, [clientId, loadAccountStatus, loadCharges])

  // Paint the board as soon as charges are ready — don't wait on projects list.
  const loading = (boardLoading && !hasBoardData && !boardError) || (!clientId && !projectsError)

  async function refresh() {
    setBoardError(null)
    await asyncHandler(
      async () => {
        await Promise.all([loadCharges(), loadAccountStatus()])
        hasBoardDataRef.current = true
        setHasBoardData(true)
        return true
      },
      { context: 'רענון חיובים', showErrorToast: true }
    )
  }

  async function loadResidentsForProject(projectId: string): Promise<ResidentOption[]> {
    if (!clientId || !projectId) return []
    const { data, error } = await withClientId(
      supabase
        .from('residents')
        .select('id, full_name, apartment_number, phone, normalized_phone, project_id')
        .eq('project_id', projectId)
        .is('deleted_at', null),
      clientId
    ).order('apartment_number', { ascending: true })
    if (error) throw error
    return (data as ResidentOption[]) || []
  }

  async function loadResidentsForClient(): Promise<ResidentOption[]> {
    if (!clientId) return []
    const { data, error } = await withClientId(
      supabase
        .from('residents')
        .select('id, full_name, apartment_number, phone, normalized_phone, project_id')
        .is('deleted_at', null),
      clientId
    )
      .order('full_name', { ascending: true })
      .limit(1000)
    if (error) throw error
    return (data as ResidentOption[]) || []
  }

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of projects) map.set(p.id, p.name)
    return map
  }, [projects])

  const cSelectedResident = useMemo(
    () => cResidents.find((r) => r.id === cResidentId) || null,
    [cResidents, cResidentId]
  )

  const cResidentMatches = useMemo(() => {
    if (cResidentId) return []
    const q = deferredResidentQuery.trim()
    if (q.length < 2) return []
    return cResidents.filter((r) => residentMatchesQuery(r, q)).slice(0, 25)
  }, [cResidents, cResidentId, deferredResidentQuery])

  function selectCreateResident(r: ResidentOption) {
    setCResidentId(r.id)
    setCProjectId(r.project_id || '')
    setCResidentQuery('')
  }

  function clearCreateResident() {
    setCResidentId('')
    setCProjectId('')
    setCResidentQuery('')
  }

  function projectGrowReady(projectId: string): boolean {
    if (!projectId) return false
    if (directCollections) return true
    const row = growProjects.find((p) => p.id === projectId)
    if (row) return growProjectStatusView(row).ready
    // No per-building row yet — fall back to tenant-level readiness.
    return accountReady === true
  }

  function growConnectHref(projectId: string): string {
    return `/settings?tab=grow&project_id=${encodeURIComponent(projectId)}`
  }

  async function openBulk(preferredProjectId?: string) {
    if (growProjects.length > 0 && growConnectedCount === 0 && accountReady === false) {
      toast.error(accountMessage || 'חברו Grow לבניין בהגדרות לפני שליחה.')
      return
    }
    setCreateOpen(false)
    setBulkResult(null)
    setBulkOpen(true)
    const pid =
      preferredProjectId ||
      bulkProjectId ||
      projectFilter ||
      growProjects.find((p) => growProjectStatusView(p).ready)?.id ||
      projects[0]?.id ||
      ''
    setBulkProjectId(pid)
    if (pid) {
      await asyncHandler(
        async () => {
          const rows = await loadResidentsForProject(pid)
          setBulkRows(
            rows.map((r) => ({
              ...r,
              amount: bulkFixedAmount,
              selected: bulkSkipNoPhone ? Boolean(residentPhone(r)) : true,
            }))
          )
          return true
        },
        { context: 'טעינת דיירים', showErrorToast: true }
      )
    }
  }

  async function onBulkProjectChange(pid: string) {
    setBulkProjectId(pid)
    setBulkResult(null)
    await asyncHandler(
      async () => {
        const rows = await loadResidentsForProject(pid)
        setBulkRows(
          rows.map((r) => ({
            ...r,
            amount: bulkMode === 'fixed' ? bulkFixedAmount : '',
            selected: bulkSkipNoPhone ? Boolean(residentPhone(r)) : true,
          }))
        )
        return true
      },
      { context: 'טעינת דיירים', showErrorToast: true }
    )
  }

  function onBulkFixedAmountChange(value: string) {
    setBulkFixedAmount(value)
    if (bulkMode === 'fixed') {
      setBulkRows((prev) => prev.map((r) => ({ ...r, amount: value })))
    }
  }

  function onBulkModeChange(mode: 'fixed' | 'per') {
    setBulkMode(mode)
    if (mode === 'fixed') {
      setBulkRows((prev) => prev.map((r) => ({ ...r, amount: bulkFixedAmount })))
    }
  }

  function onBulkSkipNoPhoneChange(checked: boolean) {
    setBulkSkipNoPhone(checked)
    setBulkRows((prev) =>
      prev.map((r) => ({
        ...r,
        selected: checked ? Boolean(residentPhone(r)) : true,
      }))
    )
  }

  async function submitBulk() {
    const selected = bulkRows.filter((r) => r.selected)
    if (!bulkProjectId) {
      toast.error('בחרו בניין')
      return
    }
    if (!projectGrowReady(bulkProjectId)) {
      const name =
        growProjects.find((p) => p.id === bulkProjectId)?.name ||
        projects.find((p) => p.id === bulkProjectId)?.name ||
        'הבניין'
      toast.error(`אי אפשר לשלוח — ל${name} אין חיבור Grow. חברו userId בהגדרות.`)
      return
    }
    if (!bulkTitle.trim()) {
      toast.error('הזינו כותרת')
      return
    }
    if (selected.length === 0) {
      toast.error('בחרו לפחות דייר אחד')
      return
    }
    const items: { resident_id: string; amount: number }[] = []
    for (const r of selected) {
      const amount = Number(r.amount)
      if (!Number.isFinite(amount) || amount <= 0) {
        toast.error(`סכום לא תקין עבור ${r.full_name}`)
        return
      }
      if (bulkSkipNoPhone && !residentPhone(r)) continue
      items.push({ resident_id: r.id, amount })
    }
    if (items.length === 0) {
      toast.error('אין דיירים לשליחה')
      return
    }

    setBulkSending(true)
    await asyncHandler(
      async () => {
        const res = await fetchWithTimeout(
          '/api/collections/charges/bulk-send',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              project_id: bulkProjectId,
              title_template: bulkTitle.trim(),
              period_label: bulkPeriod.trim() || null,
              items,
              send_sms: true,
            }),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = (await res.json().catch(() => ({}))) as {
          error?: string
          created?: number
          sent?: number
          failed?: number
          batch_id?: string
          run_id?: string
          status?: string
          items_total?: number
        }
        if (!res.ok) throw new Error(errorMessageFromResponseJson(json, 'שליחה מרוכזת נכשלה'))

        let outcome = {
          created: json.created ?? 0,
          sent: json.sent ?? 0,
          failed: json.failed ?? 0,
        }
        if (json.run_id && (res.status === 202 || json.status === 'queued' || json.status === 'running')) {
          setBulkResult('שולח ברקע…')
          let final = {
            status: json.status || 'queued',
            created: json.created ?? 0,
            sent: json.sent ?? 0,
            failed: json.failed ?? 0,
            items_total: json.items_total ?? items.length,
          }
          for (let i = 0; i < 120; i++) {
            await new Promise((r) => setTimeout(r, 2000))
            const pollRes = await fetchWithTimeout(
              `/api/collections/charges/bulk-send?run_id=${encodeURIComponent(json.run_id!)}`,
              {},
              LONG_RUNNING_FETCH_TIMEOUT_MS
            )
            const snap = (await pollRes.json().catch(() => ({}))) as {
              status?: string
              created?: number
              sent?: number
              failed?: number
              items_total?: number
              error?: string
              error_message?: string
            }
            if (!pollRes.ok) throw new Error(snap.error || snap.error_message || 'מעקב שליחה נכשל')
            final = {
              status: snap.status || 'running',
              created: snap.created ?? 0,
              sent: snap.sent ?? 0,
              failed: snap.failed ?? 0,
              items_total: snap.items_total ?? items.length,
            }
            setBulkResult(
              `שולח… ${final.sent + final.failed}/${final.items_total} (נשלחו ${final.sent}, נכשלו ${final.failed})`
            )
            if (final.status === 'completed' || final.status === 'failed') break
          }
          if (final.status === 'failed' && final.sent === 0) {
            throw new Error('השליחה המרוכזת נכשלה — נסו שוב')
          }
          outcome = {
            created: final.created,
            sent: final.sent,
            failed: final.failed,
          }
          setBulkResult(
            `נוצרו ${final.created} · נשלחו ${final.sent} · נכשלו ${final.failed}`
          )
        } else {
          setBulkResult(
            `נוצרו ${outcome.created} · נשלחו ${outcome.sent} · נכשלו ${outcome.failed}`
          )
        }
        toastCollectionsBulkSendOutcome(outcome)
        await loadCharges()
        return true
      },
      { context: 'שליחה מרוכזת', showErrorToast: true }
    )
    setBulkSending(false)
  }

  async function openCreate() {
    if (growProjects.length > 0 && growConnectedCount === 0 && accountReady === false) {
      toast.error(accountMessage || 'חברו Grow לבניין בהגדרות לפני יצירת חיוב.')
      return
    }
    setBulkOpen(false)
    setCreateOpen(true)
    setCResidentId('')
    setCProjectId('')
    setCResidentQuery('')
    setCResidentsLoading(true)
    await asyncHandler(
      async () => {
        setCResidents(await loadResidentsForClient())
        return true
      },
      { context: 'טעינת דיירים', showErrorToast: true }
    )
    setCResidentsLoading(false)
  }

  async function submitCreate(send: boolean) {
    const amount = Number(cAmount)
    if (!cProjectId || !cResidentId || !cTitle.trim() || !Number.isFinite(amount) || amount <= 0) {
      toast.error('בחרו דייר, מלאו כותרת וסכום')
      return
    }
    if (send && !projectGrowReady(cProjectId)) {
      const name =
        growProjects.find((p) => p.id === cProjectId)?.name ||
        projects.find((p) => p.id === cProjectId)?.name ||
        'הבניין'
      toast.error(`אי אפשר לשלוח — ל${name} אין חיבור Grow.`)
      return
    }
    setCSaving(true)
    await asyncHandler(
      async () => {
        const res = await fetchWithTimeout(
          '/api/collections/charges',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              project_id: cProjectId,
              resident_id: cResidentId,
              title: cTitle.trim(),
              amount,
              description: cDescription.trim() || null,
              period_label: cPeriod.trim() || null,
              send,
              send_sms: true,
            }),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = (await res.json().catch(() => ({}))) as {
          error?: string
          sms_sent?: boolean
        }
        if (!res.ok) throw new Error(errorMessageFromResponseJson(json, 'יצירת חיוב נכשלה'))
        if (send) {
          toastCollectionsSmsOutcome({
            smsSent: json.sms_sent,
            successMessage: 'החיוב נוצר ונשלח',
            smsFailedMessage: 'החיוב נוצר, אך SMS לא נשלח',
          })
        } else {
          toast.success('החיוב נשמר כטיוטה')
        }
        setCreateOpen(false)
        setCAmount('')
        setCDescription('')
        await loadCharges()
        return true
      },
      { context: 'יצירת חיוב', showErrorToast: true }
    )
    setCSaving(false)
  }

  async function postChargeAction(
    path: string,
    chargeId: string,
    successMsg: string,
    smsOpts?: { smsFailedMessage: string }
  ) {
    setBusyId(chargeId)
    await asyncHandler(
      async () => {
        const res = await fetchWithTimeout(
          path,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ charge_id: chargeId }),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = (await res.json().catch(() => ({}))) as {
          error?: string
          pay_url?: string
          sms_sent?: boolean
        }
        if (!res.ok) throw new Error(errorMessageFromResponseJson(json, 'הפעולה נכשלה'))
        if (smsOpts) {
          toastCollectionsSmsOutcome({
            smsSent: json.sms_sent,
            successMessage: successMsg,
            smsFailedMessage: smsOpts.smsFailedMessage,
          })
        } else {
          toast.success(successMsg)
        }
        await loadCharges()
        return true
      },
      { context: 'פעולה על חיוב', showErrorToast: true }
    )
    setBusyId(null)
  }

  async function copyPayLink(row: CollectionChargeListItem) {
    const url = `${getClientPublicOrigin()}/pay/${row.public_token}`
    try {
      await navigator.clipboard.writeText(url)
      toast.success('הקישור הועתק')
    } catch {
      toast.error('העתקה נכשלה')
    }
  }

  const projectOptions = useMemo(
    () => [
      { label: 'כל הבניינים', value: '' },
      ...projects.map((p) => ({ label: p.name, value: p.id })),
    ],
    [projects]
  )

  const growPanelProject = useMemo(
    () => growProjects.find((p) => p.id === growPanelProjectId) || growProjects[0] || null,
    [growProjects, growPanelProjectId]
  )
  const growPanelStatus = growPanelProject ? growProjectStatusView(growPanelProject) : null

  const growConnectedCount = useMemo(
    () => growProjects.filter((p) => growProjectStatusView(p).ready).length,
    [growProjects]
  )

  const missingGrowProjects = useMemo(
    () => growProjects.filter((p) => !growProjectStatusView(p).ready),
    [growProjects]
  )

  const growSelectOptions = useMemo(
    () =>
      growProjects.map((p) => {
        const st = growProjectStatusView(p)
        const suffix = st.userIdShort ? `${st.label} · ${st.userIdShort}` : st.label
        return { label: `${p.name || 'בניין'} — ${suffix}`, value: p.id }
      }),
    [growProjects]
  )

  const bulkGrowStatus = bulkProjectId
    ? growProjectStatusView(
        growProjects.find((p) => p.id === bulkProjectId) || {
          id: bulkProjectId,
          name: null,
          ready: accountReady === true,
        }
      )
    : null

  const canCollectAnything = !(accountReady === false && growConnectedCount === 0)

  const openedBulkFromQuery = useRef(false)
  // Deep-link from Settings after connect: /collections?project_id=…&open=bulk
  useEffect(() => {
    if (!openBulkRequested || boardLoading || !projects.length || openedBulkFromQuery.current) {
      return
    }
    openedBulkFromQuery.current = true
    const pid = searchParams.get('project_id')?.trim() || projectFilter || ''
    void openBulk(pid || undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openBulkRequested, boardLoading, projects.length])

  if (loading) {
    return <PageTransitionLoader />
  }

  if (boardError && !hasBoardData) {
    return (
      <ErrorState
        title="לא הצלחנו לטעון את הגבייה"
        message={boardError}
        onRetry={() => void refresh()}
      />
    )
  }

  const statusTabs: { label: string; value: string }[] = [
    { label: 'הכל', value: 'all' },
    { label: `ממתינים (${chips.pending})`, value: 'sent' },
    { label: `שולם (${chips.paid})`, value: 'paid' },
    { label: 'טיוטה', value: 'draft' },
    { label: `נכשל (${chips.failed})`, value: 'failed' },
  ]

  return (
    <div style={styles.page}>
      {directCollections && growConnectedCount === 0 ? (
        <div style={styles.alertSoft}>
          <span style={{ flex: 1, fontSize: 13, lineHeight: 1.45 }}>
            החיובים נשלחים עם קישור לתשלום בהעברה בנקאית או באשראי.
          </span>
          <Link href="/automation" style={styles.settingsLink}>
            הגדרות גבייה
          </Link>
        </div>
      ) : null}

      {missingGrowProjects.length > 0 && !directCollections ? (
        <div style={styles.alertBox}>
          <div style={styles.alertTitle}>
            חסר Grow ב-{missingGrowProjects.length} בניינים
          </div>
          <p style={styles.alertText}>
            בלי userId אי אפשר לשלוח חיובים לבניין. בחרו בניין לחיבור:
          </p>
          <Select
            value={
              missingGrowProjects.some((p) => p.id === growPanelProjectId)
                ? growPanelProjectId
                : missingGrowProjects[0]?.id || ''
            }
            onChange={setGrowPanelProjectId}
            options={missingGrowProjects.map((p) => ({
              label: p.name || 'בניין',
              value: p.id,
            }))}
            style={{ width: '100%', marginBottom: 10 }}
          />
          <Link
            href={growConnectHref(
              missingGrowProjects.some((p) => p.id === growPanelProjectId)
                ? growPanelProjectId
                : missingGrowProjects[0]?.id || ''
            )}
          >
            <Button>לחיבור הבניין</Button>
          </Link>
        </div>
      ) : null}

      {growProjects.length > 0 && growPanelProject && growPanelStatus && (!directCollections || growConnectedCount > 0) ? (
        <section style={styles.growPanel} aria-label="חשבון Grow לבניין">
          <div style={styles.growPanelHead}>
            <div>
              <div style={styles.growPanelTitle}>סטטוס Grow</div>
              <div style={styles.growPanelSub}>
                {growConnectedCount}/{growProjects.length} מחוברים
              </div>
            </div>
            <Link href={growConnectHref(growPanelProject.id)} style={styles.settingsLink}>
              {growPanelStatus.ready ? 'עריכה' : 'חיבור'}
            </Link>
          </div>
          <Select
            value={growPanelProject.id}
            onChange={setGrowPanelProjectId}
            options={growSelectOptions}
            placeholder="בחרו בניין"
            style={{ width: '100%' }}
          />
          <div
            style={{
              ...styles.growRowStatus,
              color: GROW_STATUS_TONE_COLOR[growPanelStatus.tone],
            }}
          >
            {growPanelStatus.label}
            {growPanelStatus.userId ? (
              <span dir="ltr" style={styles.growUserId}>
                {growPanelStatus.userId}
              </span>
            ) : null}
          </div>
        </section>
      ) : accountReady === false && growProjects.length === 0 ? (
        <div style={styles.alertBox}>
          <div style={styles.alertTitle}>חסר חשבון Grow</div>
          <p style={styles.alertText}>
            {accountMessage ||
              'חברו userId לכל בניין בהגדרות → Grow. הכסף נכנס לחשבון של הבניין.'}
          </p>
          <Link href="/settings?tab=grow">
            <Button>לחיבור בניינים</Button>
          </Link>
        </div>
      ) : null}

      {accountReady === true && growLegalReady === false && (!directCollections || growConnectedCount > 0) ? (
        <div style={styles.alertSoft}>
          <span style={{ flex: 1, fontSize: 13, lineHeight: 1.45 }}>
            פרטי עסק חלקיים — מלאו שם/טלפון/כתובת בהגדרות.
          </span>
          <Link href="/settings?tab=grow" style={styles.settingsLink}>
            להשלמה
          </Link>
        </div>
      ) : null}

      <section style={styles.hero}>
        <div style={styles.heroTop}>
          <div>
            <div style={styles.heroEyebrow}>נגבה עד כה</div>
            <div style={styles.heroAmount}>{formatChargeAmountIls(money.collected)}</div>
            <div style={styles.heroSub}>
              מתוך {formatChargeAmountIls(money.billed)} · {money.collection_rate}% גבייה
            </div>
          </div>
          <button type="button" style={styles.refreshBtn} onClick={() => void refresh()}>
            רענון
          </button>
        </div>
        <div style={styles.kpiRow}>
          <div style={styles.kpi}>
            <div style={styles.kpiLabel}>
              <span style={styles.kpiDotPending} aria-hidden />
              ממתין לתשלום
            </div>
            <div style={styles.kpiValue}>
              {formatChargeAmountIls(money.outstanding)}
            </div>
            <div style={styles.kpiHint}>{money.open_count} חיובים פתוחים</div>
          </div>
          <div style={styles.kpi}>
            <div style={styles.kpiLabel}>
              <span style={styles.kpiDotPaid} aria-hidden />
              שולמו
            </div>
            <div style={styles.kpiValue}>{money.paid_count}</div>
            <div style={styles.kpiHint}>אישורי תשלום</div>
          </div>
        </div>
      </section>

      <div style={styles.primaryActions}>
        <Button
          onClick={() => void openBulk()}
          disabled={!canCollectAnything}
          style={{ flex: 1, minHeight: 48 }}
        >
          שליחה לבניין
        </Button>
        <Button
          variant="secondary"
          onClick={() => void openCreate()}
          disabled={!canCollectAnything}
          style={{ flex: 1, minHeight: 48 }}
        >
          חיוב בודד
        </Button>
      </div>

      <div style={{ marginBottom: 16 }}>
        <FilterTabs
          options={statusTabs}
          value={statusFilter}
          onChange={setStatusFilter}
        />
      </div>

      <div style={{ ...styles.filters, flexDirection: isMobile ? 'column' : 'row' }}>
        <Select
          value={projectFilter}
          onChange={setProjectFilter}
          options={projectOptions}
          style={{ minWidth: isMobile ? '100%' : 180 }}
        />
        <SearchInput
          value={searchTerm}
          onChange={setSearchTerm}
          placeholder="חיפוש שם / דירה / טלפון"
          style={{ flex: 1, width: '100%' }}
        />
        <input
          value={periodFilter}
          onChange={(e) => setPeriodFilter(e.target.value)}
          placeholder="תקופה (למשל 2026-07)"
          style={{ ...styles.textInput, maxWidth: isMobile ? '100%' : 180 }}
        />
      </div>

      {items.length === 0 ? (
        <EmptyState
          title="אין חיובים להצגה"
          description="התחילו בשליחה לבניין — או צרו חיוב בודד."
        />
      ) : (
        <div style={styles.list}>
          {items.map((row) => {
            const status = row.status as CollectionChargeStatus
            const color = COLLECTION_CHARGE_STATUS_COLORS[status] || theme.colors.textMuted
            const busy = busyId === row.id
            const primarySend = status === 'draft' || status === 'failed'
            const canResend = status === 'sent' || status === 'draft'
            return (
              <article key={row.id} style={styles.row}>
                <div style={styles.rowMain}>
                  <div style={styles.rowText}>
                    <div style={styles.cardName}>
                      {row.residents?.full_name || 'דייר'}
                      {row.residents?.apartment_number
                        ? ` · דירה ${row.residents.apartment_number}`
                        : ''}
                    </div>
                    <div style={styles.cardMeta}>
                      {row.projects?.name || '—'}
                      {row.period_label ? ` · ${row.period_label}` : ''}
                      {' · '}
                      {row.title}
                    </div>
                    <div style={styles.cardDates}>
                      {status === 'paid'
                        ? `שולם ${formatDateHe(row.paid_at)}`
                        : `נשלח ${formatDateHe(row.sent_at)}`}
                      {status === 'paid' && row.grow_approve_status === 'ok'
                        ? ' · אושר ב-Grow'
                        : ''}
                      {status === 'paid' && row.grow_approve_status === 'failed'
                        ? ' · ממתין לאישור Grow'
                        : ''}
                      {status === 'paid' && row.receipt_email_sent_at
                        ? ' · אישור מייל נשלח'
                        : ''}
                      {status === 'paid' &&
                      row.receipt_email &&
                      !row.receipt_email_sent_at
                        ? ' · אישור מייל ממתין'
                        : ''}
                    </div>
                  </div>
                  <div style={styles.rowMoney}>
                    <div style={styles.amount}>{formatChargeAmountIls(Number(row.amount))}</div>
                    <span style={{ ...styles.badge, background: `${color}18`, color }}>
                      {COLLECTION_CHARGE_STATUS_LABELS[status] || status}
                    </span>
                  </div>
                </div>

                <div style={styles.actions}>
                  {primarySend ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void postChargeAction(
                          '/api/collections/charges/send',
                          row.id,
                          'נשלח לתשלום',
                          { smsFailedMessage: 'החיוב מוכן לתשלום, אך SMS לא נשלח' }
                        )
                      }
                    >
                      שלח לתשלום
                    </Button>
                  ) : null}
                  {status === 'sent' ? (
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void copyPayLink(row)}
                    >
                      העתק קישור
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void copyPayLink(row)}
                    >
                      קישור
                    </Button>
                  )}
                  {canResend && status === 'sent' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void postChargeAction(
                          '/api/collections/charges/resend',
                          row.id,
                          'SMS נשלח מחדש',
                          { smsFailedMessage: 'לא הצלחנו לשלוח SMS מחדש' }
                        )
                      }
                    >
                      SMS
                    </Button>
                  ) : null}
                  {status === 'paid' && row.grow_approve_status === 'failed' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void postChargeAction(
                          '/api/collections/charges/retry-approve',
                          row.id,
                          'אישור העסקה ב-Grow הצליח'
                        )
                      }
                    >
                      אשר שוב
                    </Button>
                  ) : null}
                  {status === 'paid' && row.receipt_email ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void postChargeAction(
                          '/api/collections/charges/resend-receipt',
                          row.id,
                          row.receipt_email_sent_at
                            ? 'אישור מייל נשלח שוב'
                            : 'אישור מייל נשלח'
                        )
                      }
                    >
                      {row.receipt_email_sent_at ? 'שלח אישור שוב' : 'שלח אישור מייל'}
                    </Button>
                  ) : null}
                  {status !== 'paid' && status !== 'cancelled' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void postChargeAction(
                          '/api/collections/charges/cancel',
                          row.id,
                          'החיוב בוטל וקישור Bino בוטל'
                        )
                      }
                    >
                      בטל
                    </Button>
                  ) : null}
                  {status !== 'paid' && status !== 'cancelled' && status !== 'draft' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        if (
                          !window.confirm(
                            'לסמן כשולם ידנית? רק אם הדייר שילם והסטטוס לא התעדכן.'
                          )
                        ) {
                          return
                        }
                        void postChargeAction(
                          '/api/collections/charges/mark-paid',
                          row.id,
                          'סומן כשולם'
                        )
                      }}
                    >
                      ידני
                    </Button>
                  ) : null}
                  {row.resident_id || row.unit_id ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => setLedgerCharge(row)}
                    >
                      כרטסת
                    </Button>
                  ) : null}
                  {row.grow_invoice_url ? (
                    <a
                      href={row.grow_invoice_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={styles.docId}
                      title={row.grow_invoice_document_type || undefined}
                    >
                      {row.grow_invoice_document_type
                        ? row.grow_invoice_document_type
                        : row.grow_invoice_email_sent_at
                          ? 'מסמך Grow נשלח'
                          : 'מסמך Grow'}
                    </a>
                  ) : status === 'paid' && !row.grow_invoice_received_at ? (
                    <span style={styles.docId}>ממתין למסמך Grow</span>
                  ) : null}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <p style={styles.footerNote}>
        כל בניין = חשבון Grow נפרד.{' '}
        <Link href="/settings?tab=grow" style={styles.settingsLink}>
          ניהול חיבורים
        </Link>
      </p>

      <UnitLedgerDrawer
        open={Boolean(ledgerCharge)}
        onClose={() => setLedgerCharge(null)}
        isMobile={isMobile}
        charge={ledgerCharge}
        onChanged={async () => {
          await loadCharges()
        }}
      />

      <Drawer
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="שליחה מרוכזת לבניין"
        isMobile={isMobile}
        footer={
          <div style={styles.drawerActions}>
            <Button variant="secondary" onClick={() => setBulkOpen(false)}>
              סגור
            </Button>
            <Button
              disabled={
                bulkSending || (Boolean(bulkProjectId) && !projectGrowReady(bulkProjectId))
              }
              onClick={() => void submitBulk()}
            >
              {bulkSending ? 'שולח...' : 'צור ושלח'}
            </Button>
          </div>
        }
      >
        <div style={styles.form}>
          <label style={styles.label}>בניין</label>
          <Select
            value={bulkProjectId}
            onChange={(v) => void onBulkProjectChange(v)}
            options={projects.map((p) => {
              const st = growProjects.find((g) => g.id === p.id)
              const ready = directCollections || (st ? growProjectStatusView(st).ready : accountReady === true)
              return {
                label: ready ? p.name : `${p.name} — חסר Grow`,
                value: p.id,
              }
            })}
            placeholder="בחרו בניין"
            style={{ width: '100%' }}
          />
          {bulkProjectId && bulkGrowStatus && (!directCollections || bulkGrowStatus.ready) ? (
            bulkGrowStatus.ready ? (
              <div
                style={{
                  ...styles.growRowStatus,
                  color: GROW_STATUS_TONE_COLOR.ok,
                }}
              >
                Grow מחובר
                {bulkGrowStatus.userIdShort ? (
                  <span dir="ltr" style={styles.growUserId}>
                    {bulkGrowStatus.userIdShort}
                  </span>
                ) : null}
              </div>
            ) : (
              <div style={{ ...styles.alertSoft, marginBottom: 4 }}>
                <span style={{ flex: 1, fontSize: 13, lineHeight: 1.45 }}>
                  אי אפשר לשלוח — לבניין הזה אין חיבור Grow.
                </span>
                <Link href={growConnectHref(bulkProjectId)} style={styles.settingsLink}>
                  לחיבור
                </Link>
              </div>
            )
          ) : null}
          <label style={styles.label}>כותרת</label>
          <input
            value={bulkTitle}
            onChange={(e) => setBulkTitle(e.target.value)}
            style={styles.textInput}
          />
          <label style={styles.label}>תקופה (אופציונלי)</label>
          <input
            value={bulkPeriod}
            onChange={(e) => setBulkPeriod(e.target.value)}
            placeholder="2026-07"
            style={styles.textInput}
          />
          <label style={styles.label}>מצב סכום</label>
          <Select
            value={bulkMode}
            onChange={(v) => onBulkModeChange(v as 'fixed' | 'per')}
            options={[
              { label: 'סכום אחיד לכולם', value: 'fixed' },
              { label: 'סכום לכל דייר', value: 'per' },
            ]}
            style={{ width: '100%' }}
          />
          {bulkMode === 'fixed' && (
            <>
              <label style={styles.label}>סכום (₪)</label>
              <input
                value={bulkFixedAmount}
                onChange={(e) => onBulkFixedAmountChange(e.target.value)}
                inputMode="decimal"
                style={styles.textInput}
              />
            </>
          )}
          <label style={styles.checkRow}>
            <input
              type="checkbox"
              checked={bulkSkipNoPhone}
              onChange={(e) => onBulkSkipNoPhoneChange(e.target.checked)}
            />
            דלג על דיירים בלי טלפון
          </label>

          <div style={styles.previewList}>
            {bulkRows.map((r) => (
              <div key={r.id} style={styles.previewRow}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1 }}>
                  <input
                    type="checkbox"
                    checked={r.selected}
                    disabled={bulkSkipNoPhone && !residentPhone(r)}
                    onChange={(e) =>
                      setBulkRows((prev) =>
                        prev.map((x) =>
                          x.id === r.id ? { ...x, selected: e.target.checked } : x
                        )
                      )
                    }
                  />
                  <span>
                    {r.full_name}
                    {r.apartment_number ? ` · ${r.apartment_number}` : ''}
                    <span style={{ color: theme.colors.textMuted, display: 'block', fontSize: 12 }}>
                      {residentPhone(r) || 'אין טלפון'}
                    </span>
                  </span>
                </label>
                <input
                  value={r.amount}
                  disabled={bulkMode === 'fixed'}
                  onChange={(e) =>
                    setBulkRows((prev) =>
                      prev.map((x) => (x.id === r.id ? { ...x, amount: e.target.value } : x))
                    )
                  }
                  inputMode="decimal"
                  placeholder="₪"
                  style={{ ...styles.textInput, width: 90, margin: 0 }}
                />
              </div>
            ))}
          </div>

          {bulkResult && <p style={styles.result}>{bulkResult}</p>}
        </div>
      </Drawer>

      <Drawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="חיוב בודד"
        isMobile={isMobile}
        footer={
          <div style={styles.drawerActions}>
            <Button variant="secondary" disabled={cSaving} onClick={() => void submitCreate(false)}>
              שמור טיוטה
            </Button>
            <Button disabled={cSaving} onClick={() => void submitCreate(true)}>
              צור ושלח
            </Button>
          </div>
        }
      >
        <div style={styles.form}>
          <label style={styles.label}>חיפוש דייר</label>
          {cSelectedResident ? (
            <div style={styles.selectedResident}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={styles.selectedResidentName}>{cSelectedResident.full_name}</div>
                <div style={styles.selectedResidentMeta}>
                  {[
                    cSelectedResident.project_id
                      ? projectNameById.get(cSelectedResident.project_id) || null
                      : null,
                    cSelectedResident.apartment_number
                      ? `דירה ${cSelectedResident.apartment_number}`
                      : null,
                    residentPhone(cSelectedResident) || null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <button type="button" style={styles.clearResidentBtn} onClick={clearCreateResident}>
                החלף
              </button>
            </div>
          ) : (
            <>
              <SearchInput
                value={cResidentQuery}
                onChange={setCResidentQuery}
                placeholder="שם דייר או מספר טלפון"
                style={{ maxWidth: '100%' }}
              />
              {cResidentsLoading ? (
                <p style={styles.hint}>טוען דיירים…</p>
              ) : cResidentQuery.trim().length > 0 && cResidentQuery.trim().length < 2 ? (
                <p style={styles.hint}>הקלידו לפחות 2 תווים</p>
              ) : cResidentQuery.trim().length >= 2 && cResidentMatches.length === 0 ? (
                <p style={styles.hint}>לא נמצאו דיירים מתאימים</p>
              ) : (
                <div style={styles.residentResults}>
                  {cResidentMatches.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      style={styles.residentResultBtn}
                      onClick={() => selectCreateResident(r)}
                    >
                      <span style={styles.selectedResidentName}>{r.full_name}</span>
                      <span style={styles.selectedResidentMeta}>
                        {[
                          r.project_id ? projectNameById.get(r.project_id) || null : null,
                          r.apartment_number ? `דירה ${r.apartment_number}` : null,
                          residentPhone(r) || null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          <label style={styles.label}>כותרת</label>
          <input value={cTitle} onChange={(e) => setCTitle(e.target.value)} style={styles.textInput} />
          <label style={styles.label}>סכום (₪)</label>
          <input
            value={cAmount}
            onChange={(e) => setCAmount(e.target.value)}
            inputMode="decimal"
            style={styles.textInput}
          />
          <label style={styles.label}>תיאור (אופציונלי)</label>
          <textarea
            value={cDescription}
            onChange={(e) => setCDescription(e.target.value)}
            rows={3}
            style={{ ...styles.textInput, resize: 'vertical' }}
          />
          <label style={styles.label}>תקופה (אופציונלי)</label>
          <input
            value={cPeriod}
            onChange={(e) => setCPeriod(e.target.value)}
            placeholder="2026-07"
            style={styles.textInput}
          />
        </div>
      </Drawer>
    </div>
  )
}

const styles: Record<string, CSSProperties> = {
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    paddingBottom: 28,
  },
  hero: {
    borderRadius: theme.radius.xl,
    padding: '23px',
    background: theme.colors.navy,
    color: theme.colors.textInverse,
    border: `1px solid ${theme.colors.navySoft}`,
    boxShadow: theme.shadows.sm,
  },
  heroTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 14,
  },
  heroEyebrow: {
    fontSize: 13,
    fontWeight: 500,
    color: theme.colors.navText,
    marginBottom: 4,
  },
  heroAmount: {
    fontSize: 34,
    fontWeight: 800,
    letterSpacing: '-0.02em',
    lineHeight: 1.1,
    color: theme.colors.textInverse,
  },
  heroSub: {
    marginTop: 6,
    fontSize: 13,
    color: theme.colors.navText,
  },
  refreshBtn: {
    border: '1px solid rgba(180, 199, 219, 0.35)',
    background: theme.colors.navySoft,
    color: theme.colors.textInverse,
    borderRadius: theme.radius.md,
    padding: '8px 12px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  kpiRow: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 10,
  },
  kpi: {
    background: 'rgba(255,255,255,0.08)',
    border: '1px solid rgba(180, 199, 219, 0.25)',
    borderRadius: theme.radius.lg,
    padding: '12px 12px 10px',
  },
  kpiLabel: {
    fontSize: 12,
    color: theme.colors.navText,
    marginBottom: 4,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
  },
  kpiDotPending: {
    width: 7,
    height: 7,
    borderRadius: 999,
    background: theme.colors.warning,
    flexShrink: 0,
  },
  kpiDotPaid: {
    width: 7,
    height: 7,
    borderRadius: 999,
    background: theme.colors.success,
    flexShrink: 0,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: 800,
    color: theme.colors.textInverse,
  },
  kpiHint: {
    marginTop: 4,
    fontSize: 11,
    color: theme.colors.navText,
  },
  primaryActions: {
    display: 'flex',
    gap: 10,
  },
  statusTabs: {
    display: 'flex',
    gap: 6,
    overflowX: 'auto',
    WebkitOverflowScrolling: 'touch',
    paddingBottom: 2,
  },
  statusTab: {
    flex: '0 0 auto',
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    color: theme.colors.textSecondary,
    borderRadius: 999,
    padding: '8px 12px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
  },
  statusTabActive: {
    background: theme.colors.primary,
    borderColor: theme.colors.primary,
    color: theme.colors.textInverse,
  },
  statusCount: {
    fontSize: 11,
    fontWeight: 700,
    opacity: 0.85,
  },
  settingsLink: {
    color: theme.colors.primary,
    fontSize: 13,
    fontWeight: 700,
    textDecoration: 'none',
  },
  growPanel: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: 14,
    borderRadius: 16,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
  },
  growPanelHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  growPanelTitle: {
    fontSize: 15,
    fontWeight: 800,
    color: theme.colors.textPrimary,
  },
  growPanelSub: {
    marginTop: 2,
    fontSize: 12,
    color: theme.colors.textMuted,
    lineHeight: 1.4,
  },
  growRowStatus: {
    fontSize: 12,
    fontWeight: 600,
  },
  growUserId: {
    marginInlineStart: 8,
    color: theme.colors.textMuted,
    fontWeight: 500,
  },
  alertBox: {
    padding: 16,
    borderRadius: theme.radius.lg,
    border: `1px solid ${theme.colors.warning}`,
    background: theme.colors.warningMuted,
  },
  alertTitle: {
    fontWeight: 700,
    marginBottom: 6,
    color: theme.colors.warning,
  },
  alertText: {
    margin: '0 0 12px',
    fontSize: 14,
    color: theme.colors.warning,
    lineHeight: 1.55,
  },
  alertSoft: {
    display: 'flex',
    gap: 10,
    alignItems: 'center',
    padding: '12px 14px',
    borderRadius: theme.radius.md,
    background: theme.colors.mutedSurface,
    border: `1px solid ${theme.colors.border}`,
    color: theme.colors.textSecondary,
  },
  filters: {
    display: 'flex',
    gap: 10,
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  textInput: {
    padding: '12px 14px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    fontSize: 15,
    color: theme.colors.textPrimary,
    width: '100%',
    boxSizing: 'border-box',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  row: {
    padding: '20px 23px',
    borderRadius: theme.radius.xl,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    boxShadow: theme.shadows.xs,
  },
  rowMain: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowText: {
    minWidth: 0,
    flex: 1,
  },
  rowMoney: {
    textAlign: 'left',
    flexShrink: 0,
  },
  cardName: {
    fontSize: 16,
    fontWeight: 700,
    color: theme.colors.textPrimary,
  },
  cardMeta: {
    fontSize: 13,
    color: theme.colors.textSecondary,
    marginTop: 4,
    lineHeight: 1.4,
  },
  amount: {
    fontSize: 18,
    fontWeight: 800,
    color: theme.colors.textPrimary,
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    padding: '6px 12px',
    borderRadius: theme.radius.sm,
    fontSize: 12,
    fontWeight: 600,
    lineHeight: 1.45,
  },
  cardDates: {
    fontSize: 12,
    color: theme.colors.textMuted,
    marginTop: 6,
  },
  actions: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  docId: {
    fontSize: 12,
    color: theme.colors.primary,
    fontWeight: 600,
  },
  footerNote: {
    margin: '4px 0 0',
    fontSize: 12,
    color: theme.colors.textMuted,
    textAlign: 'center',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  label: {
    fontSize: 13,
    fontWeight: 600,
    color: theme.colors.textSecondary,
  },
  checkRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
    fontSize: 14,
    color: theme.colors.textPrimary,
  },
  previewList: {
    maxHeight: 320,
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.radius.xl,
    background: theme.colors.mutedSurface,
    padding: 12,
  },
  previewRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },
  drawerActions: {
    display: 'flex',
    gap: 10,
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
  },
  result: {
    margin: 0,
    padding: 12,
    borderRadius: theme.radius.md,
    background: theme.colors.blueSoft,
    color: theme.colors.primary,
    fontWeight: 600,
    fontSize: 14,
  },
  hint: {
    margin: 0,
    fontSize: 13,
    color: theme.colors.textMuted,
  },
  residentResults: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    maxHeight: 240,
    overflowY: 'auto',
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.radius.lg,
    padding: 8,
    background: theme.colors.mutedSurface,
  },
  residentResultBtn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 2,
    width: '100%',
    textAlign: 'right',
    padding: '10px 12px',
    borderRadius: 12,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    cursor: 'pointer',
  },
  selectedResident: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '12px 14px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.mutedSurface,
  },
  selectedResidentName: {
    fontSize: 15,
    fontWeight: 700,
    color: theme.colors.textPrimary,
  },
  selectedResidentMeta: {
    fontSize: 12,
    color: theme.colors.textSecondary,
    lineHeight: 1.4,
    marginTop: 2,
  },
  clearResidentBtn: {
    flexShrink: 0,
    border: 'none',
    background: 'transparent',
    color: theme.colors.primary,
    fontWeight: 700,
    fontSize: 13,
    cursor: 'pointer',
    padding: '4px 6px',
  },
}
