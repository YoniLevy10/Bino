'use client'
import { PageLanguageBar } from '@/app/components/LanguageSwitcher'
import { uiIntlLocale } from '@/lib/i18n/runtime'

import dynamic from 'next/dynamic'
import { Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { toast } from '@/lib/errors/error-handler'
import { fetchWithTimeout, WORKER_PHOTO_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { TM } from '@/lib/toast-messages'
import { toastReporterClosedNotifySummary } from '@/lib/reporter/reporter-closed-notify-toast'
import { resolveBinoClientIdForBrowser } from '@/lib/bamakor-client'
import { getIsMobileViewport } from '@/lib/shared/mobile-viewport'
import { writeWorkerPortalBranding, tryReadWorkerPortalBranding } from '@/lib/worker/worker-branding'
import {
  AppShell,
  MobileHeader,
  PageHeader,
  Button,
  Card,
  LoadingSpinner,
  StatusBadge,
  theme,
} from '../components/ui'
import { PageListSkeleton } from '../components/page-skeleton'
import { WorkerPortalBootstrapShell } from '../components/worker/WorkerPortalBootstrapShell'
import { WorkerInstallPrompt } from '../components/WorkerInstallPrompt'
import type { WorkerAttachment } from '../components/worker/WorkerTicketCard'
import { WorkerAutomationPanel } from '../components/worker/WorkerAutomationPanel'
import { WorkerTicketsScreen } from '../components/worker/WorkerTicketsScreen'
import { WorkerPortalToolbar, type WorkerPortalTab } from '../components/worker/WorkerPortalToolbar'
import { LanguageSwitcher } from '../components/LanguageSwitcher'
import { ActionConfirmSheet } from '../components/ui/ActionConfirmSheet'

const WorkerTicketCard = dynamic(
  () => import('../components/worker/WorkerTicketCard').then((m) => ({ default: m.WorkerTicketCard })),
  { loading: () => null }
)
const WorkerToursPanel = dynamic(
  () => import('../components/worker/WorkerToursPanel').then((m) => ({ default: m.WorkerToursPanel })),
  { loading: () => null }
)
const TicketWhatsAppThread = dynamic(
  () => import('../components/tickets/TicketWhatsAppThread').then((m) => ({ default: m.TicketWhatsAppThread })),
  { loading: () => <LoadingSpinner size="sm" /> }
)
const WorkerWhatsAppPanel = dynamic(
  () => import('../components/worker/WorkerWhatsAppPanel').then((m) => ({ default: m.WorkerWhatsAppPanel })),
  { loading: () => null }
)
import { WorkerPushOnboarding, WorkerPushSync } from '../components/worker/WorkerPushOnboarding'
const WorkerTicketHistoryPanel = dynamic(
  () =>
    import('../components/worker/WorkerTicketHistoryPanel').then((m) => ({
      default: m.WorkerTicketHistoryPanel,
    })),
  { loading: () => null }
)
const WorkerMaintenancePanel = dynamic(
  () =>
    import('../components/worker/WorkerMaintenancePanel').then((m) => ({
      default: m.WorkerMaintenancePanel,
    })),
  { loading: () => null }
)
import { clearWorkerAppBadge, isWorkerPushFullyEnabled, subscribeWorkerPush } from '@/lib/worker/worker-push-client'
import {
  clearWorkerToken,
  normalizeWorkerToken,
  readLastWorkerId,
  readWorkerToken,
  writeLastWorkerId,
  writeWorkerToken,
} from '@/lib/worker/worker-portal-storage'
import { readWorkerTicketsCache, writeWorkerTicketsCache, filterOpenWorkerTickets } from '@/lib/worker/worker-offline-cache'
import { WORKER_STATUS_SELECT_OPTIONS, type TicketStatus } from '@/lib/tickets/ticket-status'
import {
  applyWorkerThemeColor,
  readWorkerDarkMode,
  workerDarkColors,
  writeWorkerDarkMode,
} from '@/lib/worker/worker-theme'

type Worker = { id: string; full_name: string }
type Ticket = {
  id: string
  ticket_number: number
  description: string | null
  status: string
  created_at: string
  priority?: string | null
  reporter_phone?: string | null
  reporter_name?: string | null
  building_number?: string | null
  project_name?: string | null
  project_address?: string | null
}
type ApiTicketRow = Ticket & {
  projects?: { name?: string | null; address?: string | null; address_en?: string | null } | Array<{
    name?: string | null
    address?: string | null
    address_en?: string | null
  }> | null
}
type ChatMessage = { id: string; sender_name: string; body: string; created_at: string }
type TokenSession = {
  token: string
  workerId: string
  clientId: string
  fullName: string
  workerStampEnabled: boolean
  canMarkProfessionalEscort: boolean
}

function normalizeApiTickets(raw: ApiTicketRow[]): Ticket[] {
  return filterOpenWorkerTickets(
    raw.map((t) => {
      const proj = Array.isArray(t.projects) ? t.projects[0] : t.projects
      return {
        id: t.id,
        ticket_number: t.ticket_number,
        description: t.description,
        status: t.status,
        created_at: t.created_at,
        priority: t.priority ?? null,
        reporter_phone: t.reporter_phone ?? null,
        reporter_name: t.reporter_name ?? null,
        building_number: t.building_number ?? null,
        project_name: proj?.name || null,
        project_address: proj?.address || null,
      }
    })
  )
}

function WorkerPageInner() {
  const searchParams = useSearchParams()
  const [tokenSession, setTokenSession] = useState<TokenSession | null>(null)
  const [tokenChecked, setTokenChecked] = useState(false)
  const [sessionResolved, setSessionResolved] = useState(false)
  const [clientId, setClientId] = useState<string | null>(null)
  const [workers, setWorkers] = useState<Worker[]>([])
  const [workerId, setWorkerId] = useState('')
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [loadingTickets, setLoadingTickets] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [isMobile, setIsMobile] = useState(false)
  const [expandedChatId, setExpandedChatId] = useState<string | null>(null)
  const [expandedWaId, setExpandedWaId] = useState<string | null>(null)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const [chatBody, setChatBody] = useState('')
  const [chatSending, setChatSending] = useState(false)
  const [translations, setTranslations] = useState<Record<string, string>>({})
  const [translatingId, setTranslatingId] = useState<string | null>(null)
  const [portalTab, setPortalTab] = useState<WorkerPortalTab>('TICKETS')
  const [visitedTabs, setVisitedTabs] = useState<Record<WorkerPortalTab, boolean>>({
    TICKETS: true,
    WHATSAPP: false,
    TOURS: false,
    MAINTENANCE: false,
    HISTORY: false,
  })
  const [toursRefreshKey, setToursRefreshKey] = useState(0)
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [usingCache, setUsingCache] = useState(false)
  const [darkMode, setDarkMode] = useState(false)
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null)
  const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null)
  const [attachmentsByTicket, setAttachmentsByTicket] = useState<Record<string, WorkerAttachment[]>>({})
  const [attachmentsLoadingId, setAttachmentsLoadingId] = useState<string | null>(null)
  const [uploadingPhotoId, setUploadingPhotoId] = useState<string | null>(null)
  const [closePhotoFile, setClosePhotoFile] = useState<File | null>(null)
  const [closePhotoPreview, setClosePhotoPreview] = useState<string | null>(null)
  const [closePhotoUploading, setClosePhotoUploading] = useState(false)
  const [pushEnabling, setPushEnabling] = useState(false)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [clientLogoUrl, setClientLogoUrl] = useState<string | null>(null)

  const palette = darkMode ? workerDarkColors : theme.colors

  useEffect(() => {
    setDarkMode(readWorkerDarkMode())
    setClientLogoUrl(tryReadWorkerPortalBranding()?.logoUrl ?? null)
  }, [])

  useEffect(() => {
    applyWorkerThemeColor(darkMode)
  }, [darkMode])

  useEffect(() => {
    if (!tokenSession) {
      setPushEnabled(false)
      return
    }
    void isWorkerPushFullyEnabled().then(setPushEnabled)
  }, [tokenSession])

  useEffect(() => {
    const check = () => setIsMobile(getIsMobileViewport())
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    void (async () => {
      const fromUrl = searchParams.get('token')?.trim()
      const fromStore = readWorkerToken()
      const token = normalizeWorkerToken(fromUrl) ?? fromStore

      if (fromUrl && token) {
        writeWorkerToken(token)
        window.history.replaceState(null, '', '/worker')
      }

      if (!token) {
        setTokenSession(null)
        setTokenChecked(true)
        return
      }

      // Token path never waits on manager client-id resolve.
      setSessionResolved(true)

      // Paint last worker's cached tickets immediately (SWR) before network.
      const lastWorkerId = readLastWorkerId()
      if (lastWorkerId) {
        const cached = readWorkerTicketsCache(lastWorkerId)
        if (cached?.tickets?.length) {
          setTickets(normalizeApiTickets(cached.tickets as ApiTicketRow[]))
          setUsingCache(true)
          setLoadingTickets(false)
        }
      }

      try {
        const res = await fetchWithTimeout(`/api/worker/bootstrap?token=${encodeURIComponent(token)}`)
        if (!res.ok) {
          clearWorkerToken()
          setTokenSession(null)
          setTickets([])
          setTokenChecked(true)
          return
        }
        const data = (await res.json()) as {
          worker_id?: string
          client_id?: string
          full_name?: string
          client_name?: string | null
          logo_url?: string | null
          worker_stamp_enabled?: boolean
          can_mark_professional_escort?: boolean
          tickets?: ApiTicketRow[]
        }
        if (!data.worker_id || !data.client_id) {
          clearWorkerToken()
          setTokenSession(null)
          setTickets([])
          setTokenChecked(true)
          return
        }
        writeWorkerToken(token)
        writeLastWorkerId(data.worker_id)
        writeWorkerPortalBranding({
          clientId: data.client_id,
          displayName: data.client_name?.trim() || 'Bino',
          logoUrl: data.logo_url?.trim() || null,
        })
        setClientLogoUrl(data.logo_url?.trim() || null)
        setTokenSession({
          token,
          workerId: data.worker_id,
          clientId: data.client_id,
          fullName: data.full_name || '',
          workerStampEnabled: !!data.worker_stamp_enabled,
          canMarkProfessionalEscort: !!data.can_mark_professional_escort,
        })
        const normalized = normalizeApiTickets(data.tickets || [])
        setTickets(normalized)
        writeWorkerTicketsCache(data.worker_id, normalized)
        setUsingCache(false)
        setLoadingTickets(false)
      } catch {
        // Keep SWR paint if present; only wipe session when we have nothing to show.
        const lastId = readLastWorkerId()
        const cached = lastId ? readWorkerTicketsCache(lastId) : null
        if (cached?.tickets?.length && lastId) {
          setTokenSession({
            token,
            workerId: lastId,
            clientId: '',
            fullName: '',
            workerStampEnabled: false,
            canMarkProfessionalEscort: false,
          })
          setUsingCache(true)
        } else {
          clearWorkerToken()
          setTokenSession(null)
          setTickets([])
        }
      } finally {
        setTokenChecked(true)
        setLoadingTickets(false)
      }
    })()
  }, [searchParams])

  useEffect(() => {
    if (tokenSession) { setSessionResolved(true); return }
    // Still validating a stored/URL token — do not kick off manager bootstrap.
    const pendingToken =
      normalizeWorkerToken(searchParams.get('token')) ?? readWorkerToken()
    if (pendingToken) {
      setSessionResolved(true)
      return
    }
    void (async () => {
      try { setClientId(await resolveBinoClientIdForBrowser()) }
      catch { setClientId(null) }
      finally { setSessionResolved(true) }
    })()
  }, [tokenSession, searchParams])

  const loadWorkers = useCallback(async () => {
    if (!clientId) { setWorkers([]); setLoadingList(false); return }
    setLoadingList(true)
    try {
      const { data, error } = await supabase
        .from('workers').select('id, full_name')
        .eq('client_id', clientId).eq('is_active', true).is('deleted_at', null).order('full_name')
      if (error) throw error
      setWorkers((data as Worker[]) || [])
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'טעינת עובדים נכשלה')
    } finally { setLoadingList(false) }
  }, [clientId])

  const loadTicketsDashboard = useCallback(async (wid: string) => {
    if (!wid || !clientId) { setTickets([]); return }
    setLoadingTickets(true)
    try {
      const { data, error } = await supabase
        .from('tickets').select('id, ticket_number, description, status, created_at')
        .eq('client_id', clientId).eq('assigned_worker_id', wid)
        .is('deleted_at', null).neq('status', 'CLOSED').order('created_at', { ascending: false })
      if (error) throw error
      setTickets(filterOpenWorkerTickets((data as Ticket[]) || []))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'טעינת תקלות נכשלה')
    } finally { setLoadingTickets(false) }
  }, [clientId])

  const loadTicketsToken = useCallback(async (token: string, workerId: string, opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoadingTickets(true)
    else setRefreshing(true)
    try {
      const res = await fetchWithTimeout(`/api/worker/tickets?token=${encodeURIComponent(token)}`)
      if (!res.ok) {
        const cached = workerId ? readWorkerTicketsCache(workerId) : null
        if (cached?.tickets?.length) {
          setTickets(normalizeApiTickets(cached.tickets as ApiTicketRow[]))
          setUsingCache(true)
        } else if (!opts?.silent) {
          setTickets([])
        }
        return
      }
      const data = (await res.json()) as { tickets?: ApiTicketRow[] }
      const normalized = normalizeApiTickets(data.tickets || [])
      setTickets(normalized)
      if (workerId) writeWorkerTicketsCache(workerId, normalized)
      setUsingCache(false)
    } catch {
      const cached = workerId ? readWorkerTicketsCache(workerId) : null
      if (cached?.tickets?.length) {
        setTickets(normalizeApiTickets(cached.tickets as ApiTicketRow[]))
        setUsingCache(true)
      } else if (!opts?.silent) {
        setTickets([])
      }
    } finally {
      if (!opts?.silent) setLoadingTickets(false)
      else setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    const onOnline = () => {
      if (tokenSession) void loadTicketsToken(tokenSession.token, tokenSession.workerId, { silent: true })
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [tokenSession, loadTicketsToken])

  const loadAttachments = useCallback(async (token: string, ticketId: string) => {
    setAttachmentsLoadingId(ticketId)
    try {
      const res = await fetchWithTimeout(
        `/api/worker/attachments?token=${encodeURIComponent(token)}&ticket_id=${encodeURIComponent(ticketId)}`
      )
      if (!res.ok) return
      const data = (await res.json()) as { attachments?: WorkerAttachment[] }
      setAttachmentsByTicket((prev) => ({ ...prev, [ticketId]: data.attachments || [] }))
    } catch {
      /* ignore */
    } finally {
      setAttachmentsLoadingId(null)
    }
  }, [])

  useEffect(() => {
    if (!tokenSession || !activeTicketId) return
    if (attachmentsByTicket[activeTicketId]) return
    void loadAttachments(tokenSession.token, activeTicketId)
  }, [tokenSession, activeTicketId, attachmentsByTicket, loadAttachments])

  useEffect(() => {
    if (tokenSession) {
      setLoadingList(false)
      return
    }
    void loadWorkers()
  }, [loadWorkers, tokenSession])

  useEffect(() => {
    // Token path loads tickets via /api/worker/bootstrap (or silent refresh). Skip duplicate fetch.
    if (tokenSession) return
    void loadTicketsDashboard(workerId)
  }, [workerId, loadTicketsDashboard, tokenSession])

  const selectedName = useMemo(() => {
    if (tokenSession) return tokenSession.fullName
    return workers.find((w) => w.id === workerId)?.full_name || ''
  }, [workers, workerId, tokenSession])

  const openTickets = useMemo(() => filterOpenWorkerTickets(tickets), [tickets])

  function removeClosedTicketFromView(ticketId: string) {
    setTickets((prev) => {
      const next = prev.filter((t) => t.id !== ticketId)
      const cacheWorkerId = tokenSession?.workerId || workerId
      if (cacheWorkerId) writeWorkerTicketsCache(cacheWorkerId, next)
      return next
    })
    setActiveTicketId((current) => (current === ticketId ? null : current))
    setExpandedChatId((current) => (current === ticketId ? null : current))
    setTranslations((prev) => {
      if (!(ticketId in prev)) return prev
      const next = { ...prev }
      delete next[ticketId]
      return next
    })
    setAttachmentsByTicket((prev) => {
      if (!(ticketId in prev)) return prev
      const next = { ...prev }
      delete next[ticketId]
      return next
    })
  }

  function toggleDarkMode() {
    const next = !darkMode
    setDarkMode(next)
    writeWorkerDarkMode(next)
    applyWorkerThemeColor(next)
  }

  function activateTicket(ticketId: string) {
    if (activeTicketId === ticketId) {
      setActiveTicketId(null)
      if (expandedChatId === ticketId) setExpandedChatId(null)
      if (expandedWaId === ticketId) setExpandedWaId(null)
      return
    }
    setActiveTicketId(ticketId)
    if (expandedChatId && expandedChatId !== ticketId) setExpandedChatId(null)
    if (expandedWaId && expandedWaId !== ticketId) setExpandedWaId(null)
  }

  function ticketHasCompletionPhoto(ticketId: string): boolean {
    return (attachmentsByTicket[ticketId] || []).some((a) => a.attachment_type === 'worker_completion')
  }

  function clearClosePhoto() {
    setClosePhotoFile(null)
    setClosePhotoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }

  function openCloseConfirm(ticketId: string) {
    clearClosePhoto()
    setConfirmCloseId(ticketId)
    if (tokenSession && !attachmentsByTicket[ticketId]) {
      void loadAttachments(tokenSession.token, ticketId)
    }
  }

  async function markProfessionalEscort(ticketId: string, note: string, file: File | null) {
    if (!tokenSession) return
    setBusyKey(`${ticketId}:ESCORT`)
    try {
      const fd = new FormData()
      fd.append('token', tokenSession.token)
      fd.append('ticket_id', ticketId)
      if (note.trim()) fd.append('note', note.trim())
      if (file) fd.append('file', file)
      const res = await fetchWithTimeout('/api/worker/escort', { method: 'POST', body: fd }, WORKER_PHOTO_TIMEOUT_MS)
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toast.error(json.error || 'סימון ליווי נכשל')
        return
      }
      toast.success('סומן ליווי בעל מקצוע — התקלה נשארה פתוחה')
      setTickets((prev) =>
        prev.map((t) => (t.id === ticketId ? { ...t, status: 'PROFESSIONAL_ESCORT' } : t))
      )
      void loadAttachments(tokenSession.token, ticketId)
    } catch {
      toast.error('שגיאת חיבור')
    } finally {
      setBusyKey(null)
    }
  }

  async function uploadWorkerPhoto(ticketId: string, file: File) {
    if (!tokenSession) return
    setUploadingPhotoId(ticketId)
    try {
      const formData = new FormData()
      formData.append('token', tokenSession.token)
      formData.append('ticket_id', ticketId)
      formData.append('file', file)
      const res = await fetchWithTimeout('/api/worker/attachments', { method: 'POST', body: formData }, WORKER_PHOTO_TIMEOUT_MS)
      const json = (await res.json()) as { error?: string; attachment?: WorkerAttachment }
      if (!res.ok) throw new Error(json.error || 'העלאה נכשלה')
      if (json.attachment) {
        setAttachmentsByTicket((prev) => ({
          ...prev,
          [ticketId]: [json.attachment as WorkerAttachment, ...(prev[ticketId] || [])],
        }))
      }
      toast.success('תמונה נשמרה — תישלח לדייר אם תסגרו את התקלה')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'העלאה נכשלה')
      throw e
    } finally {
      setUploadingPhotoId(null)
    }
  }

  async function stageClosePhoto(ticketId: string, file: File) {
    setClosePhotoFile(file)
    setClosePhotoPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return URL.createObjectURL(file)
    })
    setClosePhotoUploading(true)
    try {
      await uploadWorkerPhoto(ticketId, file)
      setClosePhotoFile(null)
    } catch {
      // complete will upload closePhotoFile on confirm
    } finally {
      setClosePhotoUploading(false)
    }
  }

  async function confirmCloseTicket() {
    if (!confirmCloseId || !tokenSession) return
    const id = confirmCloseId

    setBusyKey(`${id}:CLOSED`)
    const hadStagedPhoto = ticketHasCompletionPhoto(id) || !!closePhotoFile
    try {
      const formData = new FormData()
      formData.append('token', tokenSession.token)
      formData.append('ticket_id', id)
      if (closePhotoFile) formData.append('file', closePhotoFile)

      const res = await fetchWithTimeout('/api/worker/complete', { method: 'POST', body: formData }, WORKER_PHOTO_TIMEOUT_MS)
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        completion_image_sent?: boolean
        completion_image_error?: string
        reporter_has_phone?: boolean
        whatsapp_sent?: boolean | null
        notifications_queued?: boolean
      }
      if (!res.ok) throw new Error(json.error || 'סגירה נכשלה')

      setConfirmCloseId(null)
      clearClosePhoto()
      removeClosedTicketFromView(id)
      setActiveTicketId(null)
      setExpandedChatId(null)
      setExpandedWaId(null)
      toast.success(TM.ticketClosed)

      if (json.completion_image_sent) {
        toast.success('תמונת התיקון נשלחה לדייר')
      } else if (json.completion_image_error) {
        toast.error(`תמונה לדייר לא נשלחה: ${json.completion_image_error}`)
      } else if (hadStagedPhoto) {
        toast.error('תמונה לדייר לא נשלחה — התקלה נסגרה')
      }

      toastReporterClosedNotifySummary({
        success: true,
        reporter_has_phone: json.reporter_has_phone,
        whatsapp_sent: json.whatsapp_sent,
        notifications_queued: json.notifications_queued,
      })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'סגירה נכשלה')
    } finally {
      setBusyKey(null)
    }
  }

  async function enablePush() {
    if (!tokenSession) return
    setPushEnabling(true)
    try {
      const result = await subscribeWorkerPush(tokenSession.token)
      if (result.ok) {
        setPushEnabled(true)
        toast.success('התראות שיבוץ הופעלו')
      } else toast.error(result.error || 'הפעלה נכשלה')
    } finally {
      setPushEnabling(false)
    }
  }

  useEffect(() => {
    if (!tokenSession || loadingTickets) return
    void clearWorkerAppBadge()
  }, [tokenSession, loadingTickets, tickets.length])

  useEffect(() => {
    if (!tokenSession || !('serviceWorker' in navigator)) return
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'WORKER_PUSH_OPEN') {
        void loadTicketsToken(tokenSession.token, tokenSession.workerId, { silent: true })
      }
    }
    navigator.serviceWorker.addEventListener('message', onMsg)
    return () => navigator.serviceWorker.removeEventListener('message', onMsg)
  }, [tokenSession, loadTicketsToken])

  async function openChat(ticketId: string) {
    if (expandedChatId === ticketId) {
      setExpandedChatId(null)
      return
    }
    setActiveTicketId(ticketId)
    setExpandedChatId(ticketId)
    setExpandedWaId(null)
    setChatMessages([])
    setChatBody('')
    if (!tokenSession) return
    setChatLoading(true)
    try {
      const res = await fetchWithTimeout(`/api/worker/chat?token=${encodeURIComponent(tokenSession.token)}&ticket_id=${encodeURIComponent(ticketId)}`)
      if (!res.ok) { setChatMessages([]); return }
      const data = (await res.json()) as { messages?: ChatMessage[] }
      setChatMessages(data.messages || [])
    } catch { setChatMessages([]) }
    finally { setChatLoading(false) }
  }

  function openWa(ticketId: string) {
    if (expandedWaId === ticketId) {
      setExpandedWaId(null)
      return
    }
    setActiveTicketId(ticketId)
    setExpandedWaId(ticketId)
    setExpandedChatId(null)
  }

  async function sendChat(ticketId: string) {
    if (!tokenSession || !chatBody.trim()) return
    setChatSending(true)
    try {
      const res = await fetchWithTimeout('/api/worker/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenSession.token, ticket_id: ticketId, body: chatBody.trim() }),
      })
      if (!res.ok) { toast.error('שליחה נכשלה'); return }
      setChatBody('')
      const refreshRes = await fetchWithTimeout(`/api/worker/chat?token=${encodeURIComponent(tokenSession.token)}&ticket_id=${encodeURIComponent(ticketId)}`)
      if (refreshRes.ok) {
        const data = (await refreshRes.json()) as { messages?: ChatMessage[] }
        setChatMessages(data.messages || [])
      }
    } catch { toast.error('שליחה נכשלה') }
    finally { setChatSending(false) }
  }

  async function translateTicket(ticketId: string, text: string) {
    if (!tokenSession || !text.trim()) return
    setTranslatingId(ticketId)
    try {
      const res = await fetchWithTimeout('/api/worker/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenSession.token, text: text.trim() }),
      })
      const json = (await res.json()) as { translation?: string; error?: string }
      if (!res.ok) throw new Error(json.error || 'תרגום נכשל')
      setTranslations((prev) => ({ ...prev, [ticketId]: json.translation || '' }))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'תרגום נכשל')
    } finally {
      setTranslatingId(null)
    }
  }

  function handleWorkerStatusChange(ticketId: string, status: TicketStatus) {
    if (status === 'CLOSED') {
      openCloseConfirm(ticketId)
      return
    }
    void setTicketStatus(ticketId, status)
  }

  async function setTicketStatus(ticketId: string, status: TicketStatus) {
    if (busyKey) return
    if (tokenSession) {
      setBusyKey(`${ticketId}:${status}`)
      const previousTickets = tickets
      if (status !== 'CLOSED') {
        setTickets((prev) =>
          prev.map((t) => (t.id === ticketId ? { ...t, status } : t))
        )
      }
      try {
        const res = await fetchWithTimeout('/api/worker/tickets', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: tokenSession.token, ticket_id: ticketId, status }),
        })
        const json = (await res.json().catch(() => ({}))) as {
          error?: string
          details?: unknown
          reporter_has_phone?: boolean
          whatsapp_sent?: boolean | null
        notifications_queued?: boolean
        }
        if (!res.ok) throw new Error(json.error || 'עדכון נכשל')
        if (status === 'CLOSED') {
          removeClosedTicketFromView(ticketId)
          toast.success(TM.ticketClosed)
          toastReporterClosedNotifySummary({
            success: true,
            reporter_has_phone: json.reporter_has_phone,
            whatsapp_sent: json.whatsapp_sent,
            notifications_queued: json.notifications_queued,
          })
        } else {
          toast.success(TM.ticketUpdated)
        }
        void loadTicketsToken(tokenSession.token, tokenSession.workerId, { silent: true })
      } catch (e) {
        setTickets(previousTickets)
        toast.error(e instanceof Error ? e.message : 'עדכון נכשל')
      } finally { setBusyKey(null) }
      return
    }

    if (!clientId) { toast.error('מזהה לקוח לא זמין — התחברו מחדש'); return }
    setBusyKey(`${ticketId}:${status}`)
    const previousTickets = tickets
    if (status !== 'CLOSED') {
      setTickets((prev) =>
        prev.map((t) => (t.id === ticketId ? { ...t, status } : t))
      )
    }
    try {
      const res = await fetchWithTimeout('/api/update-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket_id: ticketId, status }),
      })
      const json = (await res.json().catch(() => ({}))) as {
        error?: string
        closed_now?: boolean
        reporter_has_phone?: boolean
        whatsapp_sent?: boolean | null
        notifications_queued?: boolean
      }
      if (!res.ok) throw new Error(json.error || 'עדכון נכשל')
      if (status === 'CLOSED') {
        removeClosedTicketFromView(ticketId)
        toast.success(TM.ticketClosed)
        if (json.closed_now) {
          toastReporterClosedNotifySummary({
            success: true,
            reporter_has_phone: json.reporter_has_phone,
            whatsapp_sent: json.whatsapp_sent,
            notifications_queued: json.notifications_queued,
          })
        }
      } else {
        toast.success(TM.ticketUpdated)
      }
      if (workerId) void loadTicketsDashboard(workerId)
    } catch (e) {
      setTickets(previousTickets)
      toast.error(e instanceof Error ? e.message : 'עדכון נכשל')
    } finally { setBusyKey(null) }
  }

  const pendingWorkerToken =
    normalizeWorkerToken(searchParams.get('token')) ?? readWorkerToken()

  // Standalone worker view (accessed via token link or email login — no sidebar)
  if (!tokenChecked || !sessionResolved) {
    if (pendingWorkerToken) {
      const cachedBranding = tryReadWorkerPortalBranding()
      return (
        <WorkerPortalBootstrapShell
          darkMode={darkMode}
          colors={palette}
          logoUrl={clientLogoUrl ?? cachedBranding?.logoUrl ?? null}
          greetingName="עובד"
          toolbarRefreshing={!tokenChecked}
          ticketsLoading={loadingTickets && tickets.length === 0}
        />
      )
    }
    return (
      <WorkerPortalBootstrapShell
        darkMode={darkMode}
        colors={palette}
        logoUrl={clientLogoUrl ?? tryReadWorkerPortalBranding()?.logoUrl ?? null}
        greetingName="עובד"
        toolbarRefreshing
        ticketsLoading
      />
    )
  }

  // No token and no admin session → explain personal link (email login disabled)
  if (!tokenSession && !clientId) {
    return (
      <div
        className="worker-shell"
        data-worker-theme={darkMode ? 'dark' : 'light'}
        style={{ ...standaloneShell, background: 'transparent' }}
        dir="rtl"
      >
        <div className="worker-ambient-wash" aria-hidden />
        <header className="lg-chrome" style={styles.glassHeader}>
<PageLanguageBar center />
          <h1 style={{ ...styles.standaloneTitle, color: palette.textPrimary }}>עובדי שטח (קישור)</h1>
          <p style={{ ...styles.standaloneSub, color: palette.textMuted }}>
            שולחים לכם SMS עם קישור אישי — פתחו אותו מההודעה. אין קישור? בקשו מהמשרד — &quot;שלח קישור ב-SMS&quot; או &quot;העתק קישור&quot; ב«העובדים שלי».
          </p>
        </header>
      </div>
    )
  }

  if (tokenSession) {
    return (
      <div
        className="worker-shell"
        data-worker-theme={darkMode ? 'dark' : 'light'}
        style={{ ...standaloneShell, background: 'transparent' }}
        dir="rtl"
      >
        <div className="worker-ambient-wash" aria-hidden />
        <header className="worker-portal-header">
          <div className="worker-portal-identity">
            <span className="worker-portal-avatar" aria-hidden="true">
              {selectedName.trim().charAt(0) || 'ע'}
            </span>
            <div className="worker-portal-copy">
              <p className="worker-portal-eyebrow">האזור האישי שלך</p>
              <h1 className="worker-portal-title">שלום, {selectedName || 'עובד'}</h1>
            </div>
          </div>
        </header>

        <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 12px 0' }}>
          <LanguageSwitcher compact />
        </div>
        <WorkerPortalToolbar
          colors={palette}
          portalTab={portalTab}
          refreshing={refreshing}
          usingCache={usingCache}
          darkMode={darkMode}
          onPortalTabChange={(tab) => {
            setPortalTab(tab)
            setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }))
          }}
          onRefresh={() => {
            if (portalTab === 'TOURS') {
              setToursRefreshKey((k) => k + 1)
              return
            }
            if (portalTab === 'HISTORY') {
              setHistoryRefreshKey((k) => k + 1)
              return
            }
            void loadTicketsToken(tokenSession.token, tokenSession.workerId, { silent: true })
          }}
          onToggleDark={toggleDarkMode}
          onEnablePush={pushEnabled ? undefined : () => void enablePush()}
          pushEnabling={pushEnabling}
        />

        <div className="worker-shell-scroll" style={styles.scrollAreaGlass}>
          {visitedTabs.WHATSAPP ? (
            <div
              className="worker-tab-fade"
              style={{ display: portalTab === 'WHATSAPP' ? 'block' : 'none' }}
            >
              <WorkerWhatsAppPanel
                token={tokenSession.token}
                colors={palette}
                tickets={openTickets}
              />
            </div>
          ) : null}
          {visitedTabs.HISTORY ? (
            <div
              className="worker-tab-fade"
              style={{ display: portalTab === 'HISTORY' ? 'block' : 'none' }}
            >
              <WorkerTicketHistoryPanel
                token={tokenSession.token}
                colors={palette}
                refreshKey={historyRefreshKey}
              />
            </div>
          ) : null}
          {visitedTabs.TOURS ? (
            <div
              className="worker-tab-fade"
              style={{ display: portalTab === 'TOURS' ? 'block' : 'none' }}
            >
              <WorkerToursPanel
                token={tokenSession.token}
                colors={palette}
                refreshKey={toursRefreshKey}
              />
            </div>
          ) : null}
          {visitedTabs.MAINTENANCE ? (
            <div
              className="worker-tab-fade"
              style={{ display: portalTab === 'MAINTENANCE' ? 'block' : 'none' }}
            >
              <WorkerMaintenancePanel token={tokenSession.token} colors={palette} />
            </div>
          ) : null}
          <div
            className="worker-tab-fade"
            style={{ display: portalTab === 'TICKETS' ? 'block' : 'none' }}
          >
            <WorkerTicketsScreen
              tickets={openTickets}
              loading={loadingTickets && openTickets.length === 0}
              refreshing={refreshing || (loadingTickets && openTickets.length > 0)}
              logoUrl={clientLogoUrl}
              colors={palette}
              pushOnboarding={
                <WorkerPushOnboarding
                  token={tokenSession.token}
                  colors={palette}
                  openTicketCount={openTickets.length}
                  onEnabled={() => setPushEnabled(true)}
                />
              }
              renderTicket={(t) => (
                <WorkerTicketCard
                  key={t.id}
                  ticket={t}
                  colors={palette}
                  isActive={activeTicketId === t.id}
                  onActivate={() => activateTicket(t.id)}
                  busyKey={busyKey}
                  expandedChat={expandedChatId === t.id}
                  translation={translations[t.id] ?? null}
                  translating={translatingId === t.id}
                  onTranslate={() => void translateTicket(t.id, t.description || '')}
                  onStatusChange={(status) => handleWorkerStatusChange(t.id, status)}
                  onToggleChat={() => void openChat(t.id)}
                  expandedWa={expandedWaId === t.id}
                  onToggleWa={t.reporter_phone ? () => openWa(t.id) : undefined}
                  waSlot={
                    expandedWaId === t.id && t.reporter_phone ? (
                      <TicketWhatsAppThread
                        reporterPhone={t.reporter_phone}
                        ticketId={t.id}
                        mode="worker"
                        workerToken={tokenSession.token}
                        onClose={() => setExpandedWaId(null)}
                      />
                    ) : null
                  }
                  attachments={attachmentsByTicket[t.id]}
                  attachmentsLoading={attachmentsLoadingId === t.id}
                  onUploadPhoto={(file) => void uploadWorkerPhoto(t.id, file)}
                  uploadingPhoto={uploadingPhotoId === t.id}
                  showAttendanceHint={tokenSession.workerStampEnabled && !!t.project_name}
                  canMarkEscort={tokenSession.canMarkProfessionalEscort}
                  onEscort={(note, file) => void markProfessionalEscort(t.id, note, file)}
                  escortBusy={busyKey === `${t.id}:ESCORT`}
                  automationSlot={
                    activeTicketId === t.id && t.status !== 'CLOSED' ? (
                      <WorkerAutomationPanel
                        key={t.status}
                        token={tokenSession.token}
                        ticketId={t.id}
                        onChanged={() => void loadTicketsToken(tokenSession.token, tokenSession.workerId, { silent: true })}
                      />
                    ) : null
                  }
                  chatSlot={
                    expandedChatId === t.id ? (
                      <div style={styles.officeChatWrap}>
                        <p style={{ ...styles.officeChatBanner, color: palette.textMuted }} className="lg-glass">
                          הודעה למשרד בלבד — הדייר לא רואה את זה
                        </p>
                        {chatLoading ? (
                          <div style={styles.chatLoading}><LoadingSpinner size="sm" /></div>
                        ) : chatMessages.length === 0 ? (
                          <p style={{ ...styles.chatEmpty, color: palette.textMuted }}>אין הודעות עדיין — כתבו למטה</p>
                        ) : (
                          <div style={styles.chatMessages}>
                            {chatMessages.map((m) => (
                              <div
                                key={m.id}
                                className="lg-glass"
                                style={
                                  m.sender_name === tokenSession.fullName
                                    ? { ...styles.chatMine, background: palette.primaryMuted }
                                    : styles.chatOther
                                }
                              >
                                <div style={{ ...styles.chatSender, color: palette.textMuted }}>{m.sender_name}</div>
                                <div style={{ ...styles.chatBody, color: palette.textPrimary }}>{m.body}</div>
                                <div style={{ ...styles.chatTime, color: palette.textMuted }}>
                                  {new Date(m.created_at).toLocaleTimeString(uiIntlLocale(), {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        <div style={styles.chatInput}>
                          <textarea
                            className="lg-field"
                            value={chatBody}
                            onChange={(e) => setChatBody(e.target.value)}
                            placeholder="כתבו הודעה למשרד…"
                            style={{
                              ...styles.chatTextarea,
                              borderColor: 'transparent',
                              background: 'transparent',
                              color: palette.textPrimary,
                            }}
                            rows={3}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault()
                                void sendChat(t.id)
                              }
                            }}
                          />
                          <Button
                            variant="primary"
                            size="md"
                            loading={chatSending}
                            onClick={() => void sendChat(t.id)}
                          >
                            שלח למשרד
                          </Button>
                        </div>
                      </div>
                    ) : null
                  }
                />
              )}
            />
          </div>
        </div>

        {confirmCloseId ? (
          <ActionConfirmSheet
            open
            title="לסגור את התקלה?"
            body="לחצו «סגור תקלה» — הדייר יקבל הודעה שהטיפול הסתיים. צילום תמונה לדייר הוא אופציונלי."
            confirmLabel="סגור תקלה"
            cancelLabel="ביטול"
            loading={busyKey === `${confirmCloseId}:CLOSED`}
            confirmDisabled={false}
            confirmVariant="primary"
            isMobile={isMobile}
            workerPortal
            panelStyle={{ background: 'transparent' }}
            onCancel={() => {
              setConfirmCloseId(null)
              clearClosePhoto()
            }}
            onConfirm={() => void confirmCloseTicket()}
          >
            {closePhotoUploading ? (
              <p style={{ ...styles.confirmPhotoReady, color: palette.textMuted }}>מעלה תמונה… אפשר גם לסגור בלי להמתין</p>
            ) : null}
            {ticketHasCompletionPhoto(confirmCloseId) && !closePhotoPreview ? (
              <p style={{ ...styles.confirmPhotoReady, color: palette.success }}>יש תמונה — תישלח לדייר עם הסגירה</p>
            ) : null}
            {closePhotoPreview ? (
              <div style={styles.confirmPreviewWrap}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={closePhotoPreview} alt="תצוגה מקדימה" style={styles.confirmPreview} />
              </div>
            ) : null}
            <label style={{ ...styles.confirmPhotoBtn, borderColor: palette.border, color: palette.textSecondary }}>
              {closePhotoPreview ? 'החלפת תמונה (אופציונלי)' : 'צלם תמונה לדייר (אופציונלי)'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                capture="environment"
                style={{ display: 'none' }}
                disabled={closePhotoUploading}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file || !confirmCloseId) return
                  void stageClosePhoto(confirmCloseId, file)
                  e.target.value = ''
                }}
              />
            </label>
          </ActionConfirmSheet>
        ) : null}

        <WorkerPushSync token={tokenSession.token} onEnabled={() => setPushEnabled(true)} />
        <WorkerInstallPrompt workerName={selectedName || undefined} />
      </div>
    )
  }
  return (
    <AppShell isMobile={isMobile}>
      {isMobile && (
        <MobileHeader title="עובדי שטח (קישור)" subtitle="שולחים להם SMS עם קישור" />
      )}

      <div style={styles.page}>
        <PageHeader title="עובדי שטח (קישור)" subtitle="שולחים להם SMS עם קישור" />

        {!clientId ? (
          <Card title="אין גישה" noPadding>
            <div style={styles.pad}>
              <p style={styles.muted}>בקשו קישור מהמנהל (העובדים שלי → &quot;העתק קישור&quot;).</p>
            </div>
          </Card>
        ) : (
          <>
            {loadingList ? (
              <PageListSkeleton rows={2} />
            ) : (
              <Card title="בחר עובד" noPadding style={{ marginBottom: '16px' }}>
                <div style={styles.pad}>
                  <select
                    value={workerId}
                    onChange={(e) => setWorkerId(e.target.value)}
                    style={styles.select}
                    aria-label="בחר עובד"
                  >
                    <option value="">בחרו עובד…</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>{w.full_name}</option>
                    ))}
                  </select>
                </div>
              </Card>
            )}

            {workerId && (
              <Card title={`תקלות פתוחות — ${selectedName}`} noPadding>
                <div style={styles.pad}>
                  {loadingTickets ? (
                    <PageListSkeleton rows={5} />
                  ) : openTickets.length === 0 ? (
                    <p style={styles.muted}>אין תקלות פתוחות משויכות.</p>
                  ) : (
                    <div style={styles.ticketList}>
                      {openTickets.map((t) => (
                        <div key={t.id} style={styles.ticket}>
                          <div style={styles.ticketHead}>
                            <span style={styles.tn}>#{t.ticket_number}</span>
                            <StatusBadge status={t.status} size="sm" />
                          </div>
                          <p style={styles.desc}>{t.description || '—'}</p>
                          <select
                            value={t.status}
                            disabled={!!busyKey}
                            onChange={(e) => handleWorkerStatusChange(t.id, e.target.value as TicketStatus)}
                            style={{ ...styles.select, marginTop: '8px' }}
                            aria-label={`שינוי סטטוס תקלה ${t.ticket_number}`}
                          >
                            {WORKER_STATUS_SELECT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </AppShell>
  )
}

const standaloneShell: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  height: '100dvh',
  maxHeight: '100dvh',
  overflow: 'hidden',
  background: theme.colors.background,
  paddingTop: 'env(safe-area-inset-top, 0px)',
  boxSizing: 'border-box',
}

const styles: Record<string, CSSProperties> = {
  page: { padding: '24px', maxWidth: '800px' },
  standaloneHeader: {
    flexShrink: 0,
    padding: '12px 14px 8px',
    borderBottom: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
  },
  glassHeader: {
    flexShrink: 0,
    padding: '14px 16px 12px',
    position: 'relative',
    zIndex: 30,
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    WebkitOverflowScrolling: 'touch',
    padding: '10px 12px calc(88px + env(safe-area-inset-bottom, 0px))',
  },
  scrollAreaGlass: {
    position: 'relative',
    zIndex: 1,
    padding: '10px 12px calc(78px + env(safe-area-inset-bottom, 0px) + 18px)',
  },
  standaloneTitle: {
    fontSize: '20px',
    fontWeight: 700,
    margin: '0 0 2px',
    color: theme.colors.textPrimary,
    letterSpacing: '-0.02em',
  },
  standaloneSub: { fontSize: '13px', color: theme.colors.textMuted, margin: 0, lineHeight: 1.45 },
  center: { padding: '40px', display: 'flex', justifyContent: 'center' },
  pad: { padding: '16px' },
  select: {
    width: '100%', padding: '12px 14px', fontSize: '16px',
    borderRadius: theme.radius.md, border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface, color: theme.colors.textPrimary,
  },
  muted: { color: theme.colors.textMuted, fontSize: '14px', margin: 0 },
  ticketList: { display: 'flex', flexDirection: 'column', gap: '14px' },
  officeChatWrap: { display: 'flex', flexDirection: 'column', gap: '10px' },
  officeChatBanner: {
    margin: 0,
    padding: '8px 12px',
    borderRadius: '10px',
    fontSize: '12px',
    fontWeight: 600,
    textAlign: 'center' as const,
  },
  chatLoading: { display: 'flex', justifyContent: 'center', padding: '12px' },
  chatEmpty: { fontSize: '14px', color: theme.colors.textMuted, margin: 0, textAlign: 'center' as const },
  chatMessages: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    maxHeight: 'min(40vh, 260px)',
    overflowY: 'auto',
    WebkitOverflowScrolling: 'touch',
    marginBottom: '4px',
  },
  chatMine: {
    alignSelf: 'flex-end', background: theme.colors.primaryMuted,
    borderRadius: '12px 12px 4px 12px', padding: '8px 12px', maxWidth: '80%',
  },
  chatOther: {
    alignSelf: 'flex-start', background: theme.colors.muted,
    borderRadius: '12px 12px 12px 4px', padding: '8px 12px', maxWidth: '80%',
  },
  chatSender: { fontSize: '11px', fontWeight: 600, color: theme.colors.textMuted, marginBottom: '3px' },
  chatBody: { fontSize: '14px', color: theme.colors.textPrimary, lineHeight: 1.4 },
  chatTime: { fontSize: '10px', color: theme.colors.textMuted, marginTop: '4px', textAlign: 'end' as const },
  chatInput: { display: 'flex', flexDirection: 'column', gap: '10px' },
  chatTextarea: {
    width: '100%',
    boxSizing: 'border-box' as const,
    padding: '14px 16px',
    fontSize: '16px',
    borderRadius: '12px',
    border: `2px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    color: theme.colors.textPrimary,
    resize: 'none' as const,
    fontFamily: 'inherit',
    lineHeight: 1.45,
    minHeight: '88px',
  },
  emptyState: {
    textAlign: 'center',
    padding: '40px 16px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '8px',
  },
  confirmOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 9999,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px',
  },
  confirmBox: {
    width: '100%',
    maxWidth: '320px',
    borderRadius: theme.radius.lg,
    border: `1px solid ${theme.colors.border}`,
    padding: '16px',
  },
  confirmText: { margin: '0 0 8px', fontSize: '17px', fontWeight: 700, textAlign: 'center' as const },
  confirmSub: { margin: '0 0 16px', fontSize: '14px', textAlign: 'center' as const, lineHeight: 1.4 },
  confirmPhotoReady: { margin: '0 0 12px', fontSize: '13px', fontWeight: 700, textAlign: 'center' as const },
  confirmPhotoNeed: { margin: '0 0 12px', fontSize: '14px', fontWeight: 700, textAlign: 'center' as const, lineHeight: 1.45 },
  confirmPreviewWrap: {
    display: 'flex',
    justifyContent: 'center',
    marginBottom: '12px',
  },
  confirmPreview: {
    width: '100%',
    maxWidth: '220px',
    maxHeight: '180px',
    objectFit: 'cover',
    borderRadius: theme.radius.md,
  },
  confirmPhotoBtn: {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box' as const,
    marginBottom: '16px',
    padding: '12px 14px',
    borderRadius: theme.radius.md,
    border: `2px dashed ${theme.colors.border}`,
    background: theme.colors.muted,
    fontSize: '14px',
    fontWeight: 700,
    textAlign: 'center' as const,
    cursor: 'pointer',
  },
  confirmActions: { display: 'flex', gap: '8px', justifyContent: 'center' },
  ticket: {
    padding: '14px', borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`, background: theme.colors.surface,
  },
  ticketHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' },
  tn: { fontWeight: 700, color: theme.colors.primary, fontSize: '15px' },
  desc: { fontSize: '14px', margin: '0 0 8px', lineHeight: 1.5, color: theme.colors.textPrimary },
  actions: { display: 'flex', gap: '8px', flexWrap: 'wrap' },
}

function WorkerPageSuspenseFallback() {
  const darkMode = readWorkerDarkMode()
  const palette = darkMode ? workerDarkColors : theme.colors
  const cachedBranding = typeof window !== 'undefined' ? tryReadWorkerPortalBranding() : null
  return (
    <WorkerPortalBootstrapShell
      darkMode={darkMode}
      colors={palette}
      logoUrl={cachedBranding?.logoUrl ?? null}
      greetingName="עובד"
    />
  )
}

export default function WorkerPage() {
  return (
    <Suspense fallback={<WorkerPageSuspenseFallback />}>
      <WorkerPageInner />
    </Suspense>
  )
}
