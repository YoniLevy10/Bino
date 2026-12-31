'use client'
import { SmsRegionNotice } from '@/app/components/SmsRegionNotice'
import { APP_LOCALES, LOCALE_LABELS, normalizeAppLocale } from '@/lib/i18n/locales'
import { US_TIMEZONES, normalizeTenantLocale } from '@/lib/i18n/tenant-locale'

/**
 * Settings: Next.js 16 / React 19 / TypeScript / Supabase / inline CSS (theme from ui), RTL Hebrew UI.
 * Style aligned with app/projects/page.tsx — Card, Button, theme.colors, form patterns.
 * WhatsApp credentials are stored in Supabase `clients` (not .env); env vars remain read-only at runtime for server defaults elsewhere.
 */

import { Suspense, useEffect, useMemo, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { toast, asyncHandler } from '@/lib/errors/error-handler'
import { fetchWithTimeout, MUTATION_FETCH_TIMEOUT_MS } from '@/lib/shared/fetch-with-timeout'
import { TM } from '@/lib/toast-messages'
import { useTenantSettingsRead, type SettingsReadRow } from '@/lib/hooks/use-settings-read'
import {
  MobileHeader,
  useMobileMenu,
  PageHeader,
  Card,
  Button,
  FilterTabs,
  LoadingSpinner,
  theme
} from '@/app/components/ui'
import { LoadingButton } from '@/app/components/LoadingButton'
import { getIsMobileViewport } from '@/lib/shared/mobile-viewport'
import { getClientPublicOrigin } from '@/lib/shared/public-origin'
import { PageTransitionLoader } from '@/app/components/page-skeleton'
import { CollapsibleSection } from '@/app/components/shared/CollapsibleSection'
import { subscribeManagerPush } from '@/lib/manager-push-client'
import { isBinoIosShell } from '@/lib/native-shell'
import {
  GROW_STATUS_TONE_COLOR,
  growProjectStatusView,
} from '@/lib/payments/grow-project-status'
import { loadGrowOnboardDraft, saveGrowOnboardDraft } from '@/lib/payments/grow-onboard-draft'
import { FinancySettingsPanel } from '@/app/components/settings/FinancySettingsPanel'
import { SettingsConnectionsHub } from '@/app/components/settings/SettingsConnectionsHub'
import { ParkingSettingsPanel } from '@/app/components/settings/ParkingSettingsPanel'
import { AccountPasswordPanel } from '@/app/components/settings/AccountPasswordPanel'
import { AccountDeletionPanel } from '@/app/components/settings/AccountDeletionPanel'
import { useSidebarNav } from '@/app/components/SidebarNavContext'

type ClientRow = SettingsReadRow

const TABS = [
  { id: 'connections', label: 'חיבורים' },
  { id: 'account', label: 'החשבון שלי' },
  { id: 'general', label: 'כללי' },
  { id: 'notifications', label: 'התראות' },
  { id: 'whatsapp', label: 'וואטסאפ / הטמעה' },
  { id: 'financy', label: 'Financy / בנק' },
  { id: 'grow', label: 'Grow' },
  { id: 'parking', label: 'חניונים' },
  { id: 'ios', label: 'iOS' },
  { id: 'team', label: 'משתמשי משרד' },
] as const

type TabId = (typeof TABS)[number]['id']

/** Legacy tab ids: navigation removed; greeninvoice/morning renamed to grow. */
function resolveSettingsTab(raw: string | null): TabId {
  if (raw === 'navigation') return 'general'
  if (raw === 'greeninvoice' || raw === 'morning') return 'grow'
  if (raw && TABS.some((t) => t.id === raw)) return raw as TabId
  return 'connections'
}

type OrgUser = {
  id: string
  user_id: string
  email: string
  role: string
  created_at: string
}

function SettingsPageInner() {
  const router = useRouter()
  const { openMenu } = useMobileMenu()
  const searchParams = useSearchParams()
  const { orderIds } = useSidebarNav()
  const showParkingTab = orderIds.includes('parking')
  const rawTab = resolveSettingsTab(searchParams.get('tab'))
  const activeTab: TabId =
    rawTab === 'parking' && !showParkingTab ? 'connections' : rawTab

  const visibleTabs = useMemo(
    () => TABS.filter((t) => (t.id === 'parking' ? showParkingTab : true)),
    [showParkingTab]
  )

  function goTab(id: TabId) {
    router.replace(`/settings?tab=${encodeURIComponent(id)}`, { scroll: false })
    if (id === 'team') void loadTeam()
  }

  const [isMobile, setIsMobile] = useState(false)
  const {
    settings: settingsRow,
    isLoading: settingsQueryLoading,
    isFetching: settingsFetching,
    error: settingsQueryError,
    refetch: refetchSettings,
    hasData: settingsHasData,
  } = useTenantSettingsRead()
  const [loadErrorBanner, setLoadErrorBanner] = useState<string | null>(null)

  const [clientId, setClientId] = useState<string>('')
  const [settingsHydrated, setSettingsHydrated] = useState(false)

  const [managerPhone, setManagerPhone] = useState('')
  const [defaultWorkerPhone, setDefaultWorkerPhone] = useState('')
  const [preferredLanguage, setPreferredLanguage] = useState('he')
  const [tenantCountry, setTenantCountry] = useState<'IL' | 'US'>('IL')
  const [tenantCurrency, setTenantCurrency] = useState<'ILS' | 'USD'>('ILS')
  const [tenantTimezone, setTenantTimezone] = useState('Asia/Jerusalem')
  const [savedRegion, setSavedRegion] = useState<{ language: string; region: string | null }>({ language: 'he', region: null })
  const [smsSenderName, setSmsSenderName] = useState('')
  const [smsOnOpen, setSmsOnOpen] = useState(true)
  const [smsOnClose, setSmsOnClose] = useState(true)
  const [waOnStatusChange, setWaOnStatusChange] = useState(false)
  const [waManagerOnOpen, setWaManagerOnOpen] = useState(false)
  const [clientName, setClientName] = useState('')
  const [logoUrl, setLogoUrl] = useState<string | null>(null)
  const [logoUploading, setLogoUploading] = useState(false)

  const [waBusinessPhone, setWaBusinessPhone] = useState('')
  const [waPhoneNumberId, setWaPhoneNumberId] = useState('')
  const [waAccessToken, setWaAccessToken] = useState('')
  const [waTokenLoaded, setWaTokenLoaded] = useState(false)
  const [whatsappAccessTokenSet, setWhatsappAccessTokenSet] = useState(false)

  const [growEnabled, setGrowEnabled] = useState(false)
  const [growUserId, setGrowUserId] = useState('')
  const [growLegalName, setGrowLegalName] = useState('')
  const [growLegalPhone, setGrowLegalPhone] = useState('')
  const [growLegalAddress, setGrowLegalAddress] = useState('')
  const [growLegalEmail, setGrowLegalEmail] = useState('')
  const [savingGrow, setSavingGrow] = useState(false)
  const [growOnboardStatus, setGrowOnboardStatus] = useState<string | null>(null)
  const [growOnboardUrl, setGrowOnboardUrl] = useState('')
  const [growBusinessNumber, setGrowBusinessNumber] = useState('')
  const [growOnboardPhone, setGrowOnboardPhone] = useState('')
  const [growRegisterReady, setGrowRegisterReady] = useState<boolean | null>(null)
  const [growRegisterWebhookUrl, setGrowRegisterWebhookUrl] = useState('')
  const [startingGrowOnboard, setStartingGrowOnboard] = useState(false)
  const [growProjects, setGrowProjects] = useState<
    Array<{
      id: string
      name: string | null
      grow_enabled?: boolean | null
      grow_user_id?: string | null
      grow_onboarding_status?: string | null
      grow_onboarding_url?: string | null
      grow_business_number?: string | null
      grow_onboarding_phone?: string | null
      status?: { ready?: boolean }
    }>
  >([])
  const [selectedGrowProjectId, setSelectedGrowProjectId] = useState('')
  const [projectGrowUserId, setProjectGrowUserId] = useState('')
  const [projectGrowEnabled, setProjectGrowEnabled] = useState(false)
  const [savingProjectGrow, setSavingProjectGrow] = useState(false)
  /** Wizard path after picking a building: paste userId or start registration. */
  const [growConnectPath, setGrowConnectPath] = useState<'paste' | 'register' | null>(null)
  const [growJustConnectedId, setGrowJustConnectedId] = useState<string | null>(null)

  const [iosReport, setIosReport] = useState<{
    bundleId: string
    teamIdConfigured: boolean
    aasaBuildable: boolean
    readyForTestFlight: boolean
    items: Array<{ id: string; labelHe: string; status: string; detailHe: string }>
  } | null>(null)
  const [iosLoading, setIosLoading] = useState(false)
  const [iosError, setIosError] = useState<string | null>(null)

  const [savingGeneral, setSavingGeneral] = useState(false)
  const [savingNotifications, setSavingNotifications] = useState(false)
  const [savingWhatsapp, setSavingWhatsapp] = useState(false)
  const [testingWa, setTestingWa] = useState(false)
  const [testingSms, setTestingSms] = useState(false)
  const [pushEnabling, setPushEnabling] = useState(false)
  const [inIosShell, setInIosShell] = useState(() => typeof window !== 'undefined' && isBinoIosShell())
  const [notifToolsOpen, setNotifToolsOpen] = useState(false)
  const [emailTo, setEmailTo] = useState('')
  const [emailSubject, setEmailSubject] = useState('')
  const [emailBody, setEmailBody] = useState('')
  const [emailSending, setEmailSending] = useState(false)

  // Team tab state
  const [orgUsers, setOrgUsers] = useState<OrgUser[]>([])
  const [teamLoading, setTeamLoading] = useState(false)
  const [teamMode, setTeamMode] = useState<'password' | 'invite'>('password')
  const [inviteEmail, setInviteEmail] = useState('')
  const [invitePassword, setInvitePassword] = useState('')
  const [invitePasswordConfirm, setInvitePasswordConfirm] = useState('')
  const [inviteRole, setInviteRole] = useState<'viewer' | 'manager' | 'admin'>('admin')
  const [inviting, setInviting] = useState(false)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [canManageTeam, setCanManageTeam] = useState(false)
  const [myUserId, setMyUserId] = useState<string | null>(null)
  const [teamLoadError, setTeamLoadError] = useState<string | null>(null)

  const [origin, setOrigin] = useState('')

  const [growWebhookConfigured, setGrowWebhookConfigured] = useState<boolean | null>(null)
  const [growWebhookLoadError, setGrowWebhookLoadError] = useState<string | null>(null)

  useEffect(() => {
    const check = () => setIsMobile(getIsMobileViewport())
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- public origin for webhook / vaad-pay URLs
    setOrigin(getClientPublicOrigin())
  }, [])

  useEffect(() => {
    setInIosShell(isBinoIosShell())
  }, [])

  const webhookUrl = useMemo(
    () => (origin ? `${origin}/api/webhook/whatsapp` : '/api/webhook/whatsapp'),
    [origin]
  )

  const growPageUrl = useMemo(
    () => (clientId && origin ? `${origin}/vaad-pay/${clientId}` : ''),
    [clientId, origin]
  )

  const growLegalReady = Boolean(
    growLegalName.trim() && growLegalPhone.trim() && growLegalAddress.trim()
  )

  function applySettingsRow(row: ClientRow) {
    setClientId(row.id)
    setClientName(row.name?.trim() || '')
    setLogoUrl(row.logo_url?.trim() || null)

    setManagerPhone(row.manager_phone || '')
    setDefaultWorkerPhone(row.default_worker_phone || '')
    const language = normalizeAppLocale(row.preferred_language)
    const region = normalizeTenantLocale(row)
    setPreferredLanguage(language)
    setTenantCountry(region.country)
    setTenantCurrency(region.currency)
    setTenantTimezone(region.timezone)
    setSavedRegion({ language, region: row.country ? `${region.country}|${region.currency}|${region.timezone}` : null })
    setSmsSenderName(row.sms_sender_name || '')
    setSmsOnOpen(row.sms_on_ticket_open !== false)
    setSmsOnClose(row.sms_on_ticket_close !== false)
    setWaOnStatusChange(row.wa_notify_resident_on_status_change === true)
    setWaManagerOnOpen(row.wa_notify_manager_on_ticket_open === true)

    setWaBusinessPhone(row.whatsapp_business_phone || '')
    setWaPhoneNumberId(row.whatsapp_phone_number_id || '')
    setWaAccessToken('')
    setWhatsappAccessTokenSet(row.whatsapp_access_token_set === true)
    setWaTokenLoaded(true)

    setGrowEnabled(row.grow_enabled === true)
    setGrowUserId(row.grow_user_id || '')
    setGrowLegalName(row.grow_legal_business_name || row.name?.trim() || '')
    setGrowLegalPhone(row.grow_legal_phone || '')
    setGrowLegalAddress(row.grow_legal_address || '')
    setGrowLegalEmail(row.grow_legal_email || '')
    setGrowOnboardStatus(row.grow_onboarding_status || null)
    setGrowOnboardUrl(row.grow_onboarding_url || '')
    setGrowBusinessNumber(row.grow_business_number || '')
    setGrowOnboardPhone(row.grow_onboarding_phone || '')
    setSettingsHydrated(true)
  }

  useEffect(() => {
    if (!settingsRow) return
    applySettingsRow(settingsRow)
    setLoadErrorBanner(null)
  }, [settingsRow])

  useEffect(() => {
    if (settingsHasData) return
    if (!settingsQueryError) return
    setLoadErrorBanner(
      settingsQueryError instanceof Error
        ? settingsQueryError.message
        : 'טעינת הגדרות נכשלה'
    )
  }, [settingsHasData, settingsQueryError])

  const loading = settingsQueryLoading && !settingsHydrated

  async function load() {
    const result = await refetchSettings()
    if (result.error) {
      if (!settingsHydrated) {
        toast.error(
          result.error instanceof Error ? result.error.message : 'טעינת הגדרות נכשלה'
        )
      } else {
        setLoadErrorBanner('רענון נכשל — מוצגות ההגדרות האחרונות שנטענו')
      }
    } else if (result.data) {
      applySettingsRow(result.data)
      setLoadErrorBanner(null)
    }
  }

  // Grow extras only when Grow tab is open (keeps general-tab TTI light).
  useEffect(() => {
    if (activeTab !== 'grow') return
    let cancelled = false
    void (async () => {
      try {
        const [webhookRes, growRes, projectsRes] = await Promise.all([
          fetchWithTimeout('/api/collections/webhook-url'),
          fetchWithTimeout('/api/collections/grow-onboard'),
          fetchWithTimeout('/api/collections/project-grow'),
        ])
        if (cancelled) return

        const webhookJson = (await webhookRes.json().catch(() => ({}))) as {
          error?: string
          configured?: boolean
        }
        if (webhookRes.ok && webhookJson.configured) {
          setGrowWebhookConfigured(true)
          setGrowWebhookLoadError(null)
        } else {
          setGrowWebhookConfigured(false)
          setGrowWebhookLoadError('חיבור התשלומים בשרת לא הושלם')
        }

        const growJson = (await growRes.json().catch(() => ({}))) as {
          register_ready?: boolean
          register_webhook_url?: string | null
          onboarding?: ClientRow | null
        }
        if (growRes.ok) {
          setGrowRegisterReady(growJson.register_ready === true)
          setGrowRegisterWebhookUrl(
            typeof growJson.register_webhook_url === 'string' ? growJson.register_webhook_url : ''
          )
          if (growJson.onboarding) {
            setGrowOnboardStatus(growJson.onboarding.grow_onboarding_status || null)
            setGrowOnboardUrl(growJson.onboarding.grow_onboarding_url || '')
            setGrowBusinessNumber(growJson.onboarding.grow_business_number || '')
            setGrowOnboardPhone(growJson.onboarding.grow_onboarding_phone || '')
            if (growJson.onboarding.grow_user_id) setGrowUserId(growJson.onboarding.grow_user_id)
            if (growJson.onboarding.grow_enabled != null) {
              setGrowEnabled(growJson.onboarding.grow_enabled === true)
            }
          }
        } else {
          setGrowRegisterReady(false)
          setGrowRegisterWebhookUrl('')
        }

        const projectsJson = (await projectsRes.json().catch(() => ({}))) as {
          projects?: typeof growProjects
        }
        if (projectsRes.ok && Array.isArray(projectsJson.projects)) {
          setGrowProjects(projectsJson.projects)
          const fromUrl = searchParams.get('project_id')?.trim() || ''
          setSelectedGrowProjectId((prev) => {
            if (fromUrl && projectsJson.projects!.some((p) => p.id === fromUrl)) return fromUrl
            if (prev && projectsJson.projects!.some((p) => p.id === prev)) return prev
            return projectsJson.projects![0]?.id || ''
          })
        }
      } catch {
        if (!cancelled) {
          setGrowWebhookConfigured(false)
          setGrowWebhookLoadError('לא הצלחנו לבדוק את חיבור התשלומים')
          setGrowRegisterReady(false)
          setGrowRegisterWebhookUrl('')
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeTab, searchParams])

  useEffect(() => {
    if (activeTab === 'team') void loadTeam()
    if (activeTab === 'ios') {
      setIosLoading(true)
      setIosError(null)
      void fetchWithTimeout('/api/settings/ios-readiness')
        .then(async (res) => {
          if (!res.ok) throw new Error('טעינת מוכנות iOS נכשלה')
          const body = await res.json()
          setIosReport(body)
        })
        .catch((e) => {
          setIosReport(null)
          setIosError(e instanceof Error ? e.message : 'טעינה נכשלה')
        })
        .finally(() => setIosLoading(false))
    }
  }, [activeTab])

  async function saveGeneral() {
    if (!clientId || !settingsHydrated) {
      toast.error('ההגדרות טרם נטענו — רעננו את הדף לפני שמירה')
      return
    }
    setSavingGeneral(true)
    await asyncHandler(
      async () => {
        const regionChanged = savedRegion.region !== null && savedRegion.region !== `${tenantCountry}|${tenantCurrency}|${tenantTimezone}`
        const payload = {
          manager_phone: managerPhone.trim() || null,
          default_worker_phone: defaultWorkerPhone.trim() || null,
          ...(preferredLanguage !== savedRegion.language ? { preferred_language: preferredLanguage } : {}),
          ...(regionChanged ? { country: tenantCountry, currency: tenantCurrency, timezone: tenantTimezone } : {}),
        }
        const res = await fetchWithTimeout(
          '/api/settings/update',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error((json as { error?: string }).error || 'שמירה נכשלה')
        toast.success(TM.settingsSaved)
        if (regionChanged) {
          // Currency, timezone and phone rules are resolved per page load.
          window.location.reload()
          return true
        }
        await load()
        return true
      },
      { context: 'שמירה נכשלה', showErrorToast: true }
    )
    setSavingGeneral(false)
  }

  async function saveNotifications() {
    if (!clientId || !settingsHydrated) {
      toast.error('ההגדרות טרם נטענו — רעננו את הדף לפני שמירה')
      return
    }
    const senderTrimmed = smsSenderName.trim()
    if (
      tenantCountry === 'IL' &&
      senderTrimmed &&
      !/^(\+?972|0)?5\d{8}$/.test(senderTrimmed.replace(/[\s-]/g, ''))
    ) {
      toast.error('מספר שולח SMS חייב להיות טלפון (05… / 9725…) — לא שם מותג')
      return
    }
    setSavingNotifications(true)
    await asyncHandler(
      async () => {
        const payload = {
          ...(tenantCountry === 'IL' ? { sms_sender_name: senderTrimmed || null } : {}),
          sms_on_ticket_open: smsOnOpen,
          sms_on_ticket_close: smsOnClose,
          wa_notify_resident_on_status_change: waOnStatusChange,
          wa_notify_manager_on_ticket_open: waManagerOnOpen,
        }
        const res = await fetchWithTimeout(
          '/api/settings/update',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error((json as { error?: string }).error || 'שמירה נכשלה')
        toast.success(TM.settingsSaved)
        await load()
        return true
      },
      { context: 'שמירה נכשלה', showErrorToast: true }
    )
    setSavingNotifications(false)
  }

  async function saveWhatsapp() {
    if (!clientId) return
    setSavingWhatsapp(true)
    await asyncHandler(
      async () => {
        const payload: Record<string, string | null> = {
          whatsapp_business_phone: waBusinessPhone.trim() || null,
          whatsapp_phone_number_id: waPhoneNumberId.trim() || null,
        }
        if (waAccessToken.trim()) {
          payload.whatsapp_access_token = waAccessToken.trim()
        }
        const res = await fetchWithTimeout(
          '/api/settings/update',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error((json as { error?: string }).error || 'שמירה נכשלה')
        toast.success(TM.settingsSaved)
        await load()
        return true
      },
      { context: 'שמירה נכשלה', showErrorToast: true }
    )
    setSavingWhatsapp(false)
  }

  async function copyWebhook() {
    try {
      await navigator.clipboard.writeText(webhookUrl)
      toast.success('הועתק')
    } catch {
      toast.error('העתקה נכשלה')
    }
  }

  async function copyGrowPageUrl() {
    if (!growPageUrl) {
      toast.error('חסר מזהה לקוח')
      return
    }
    try {
      await navigator.clipboard.writeText(growPageUrl)
      toast.success('הועתק עמוד העסק')
    } catch {
      toast.error('העתקה נכשלה')
    }
  }

  async function copyGrowRegisterWebhook() {
    if (!growRegisterWebhookUrl) {
      toast.error('כתובת ההרשמה לא זמינה. פנו להנהלת Bino.')
      return
    }
    try {
      await navigator.clipboard.writeText(growRegisterWebhookUrl)
      toast.success('כתובת ההרשמה הועתקה')
    } catch {
      toast.error('העתקה נכשלה')
    }
  }

  async function saveGrow() {
    if (!clientId) return
    setSavingGrow(true)
    await asyncHandler(
      async () => {
        const payload: Record<string, string | boolean | null> = {
          grow_enabled: growEnabled,
          grow_user_id: growUserId.trim() || null,
          grow_legal_business_name: growLegalName.trim() || null,
          grow_legal_phone: growLegalPhone.trim() || null,
          grow_legal_address: growLegalAddress.trim() || null,
          grow_legal_email: growLegalEmail.trim() || null,
        }
        const res = await fetchWithTimeout(
          '/api/settings/update',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error((json as { error?: string }).error || 'שמירה נכשלה')
        toast.success(TM.settingsSaved)
        await load()
        return true
      },
      { context: 'שמירת הגדרות Grow נכשלה', showErrorToast: true }
    )
    setSavingGrow(false)
  }

  const selectedGrowProject = growProjects.find((p) => p.id === selectedGrowProjectId) || null
  const selectedGrowStatus = selectedGrowProject
    ? growProjectStatusView({
        grow_enabled: selectedGrowProject.grow_enabled,
        grow_user_id: selectedGrowProject.grow_user_id,
        grow_onboarding_status: selectedGrowProject.grow_onboarding_status,
        ready: selectedGrowProject.status?.ready,
      })
    : null

  useEffect(() => {
    if (!selectedGrowProject) {
      setProjectGrowUserId('')
      setProjectGrowEnabled(false)
      setGrowConnectPath(null)
      return
    }
    setGrowOnboardStatus(selectedGrowProject.grow_onboarding_status || null)
    setGrowOnboardUrl(selectedGrowProject.grow_onboarding_url || '')
    const draft = loadGrowOnboardDraft()
    setGrowBusinessNumber(
      selectedGrowProject.grow_business_number || draft?.business_number || ''
    )
    setGrowOnboardPhone(
      selectedGrowProject.grow_onboarding_phone ||
        draft?.phone ||
        growLegalPhone ||
        ''
    )
    setProjectGrowUserId(selectedGrowProject.grow_user_id || '')
    setProjectGrowEnabled(selectedGrowProject.grow_enabled === true)
    const ready =
      selectedGrowProject.status?.ready === true ||
      (selectedGrowProject.grow_enabled === true && Boolean(selectedGrowProject.grow_user_id))
    if (ready) {
      setGrowConnectPath(null)
    } else if (selectedGrowProject.grow_onboarding_status === 'pending') {
      setGrowConnectPath('register')
    } else {
      setGrowConnectPath(null)
    }
    // Reset path only when the selected building changes (not on every field refresh).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: project id gate
  }, [selectedGrowProjectId])

  useEffect(() => {
    if (!selectedGrowProject) return
    setGrowOnboardStatus(selectedGrowProject.grow_onboarding_status || null)
    setGrowOnboardUrl(selectedGrowProject.grow_onboarding_url || '')
    if (selectedGrowProject.grow_user_id) {
      setProjectGrowUserId(selectedGrowProject.grow_user_id)
    }
    if (selectedGrowProject.grow_enabled != null) {
      setProjectGrowEnabled(selectedGrowProject.grow_enabled === true)
    }
  }, [selectedGrowProject])

  async function saveSelectedProjectGrow() {
    if (!selectedGrowProjectId) {
      toast.error('בחרו בניין לחיבור Grow')
      return
    }
    setSavingProjectGrow(true)
    await asyncHandler(
      async () => {
        const res = await fetchWithTimeout(
          '/api/collections/project-grow',
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              project_id: selectedGrowProjectId,
              grow_enabled: projectGrowEnabled,
              grow_user_id: projectGrowUserId.trim() || null,
            }),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error((json as { error?: string }).error || 'שמירה נכשלה')
        const project = (json as { project?: (typeof growProjects)[number] }).project
        if (project) {
          setGrowProjects((prev) => prev.map((p) => (p.id === project.id ? { ...p, ...project } : p)))
          setProjectGrowUserId(project.grow_user_id || '')
          setProjectGrowEnabled(project.grow_enabled === true)
          if (project.grow_enabled && project.grow_user_id) {
            setGrowJustConnectedId(project.id)
            setGrowConnectPath(null)
          }
        }
        toast.success('הבניין מחובר ל-Grow — אפשר לשלוח חיובים')
        return true
      },
      { context: 'שמירת Grow לבניין נכשלה', showErrorToast: true }
    )
    setSavingProjectGrow(false)
  }

  async function startGrowOnboarding() {
    if (!clientId) return
    if (!selectedGrowProjectId) {
      toast.error('בחרו בניין לפני פתיחת הרשמה ב-Grow')
      return
    }
    setStartingGrowOnboard(true)
    await asyncHandler(
      async () => {
        const business_number = growBusinessNumber.trim()
        const phone = growOnboardPhone.trim() || growLegalPhone.trim()
        saveGrowOnboardDraft({ business_number, phone })
        const res = await fetchWithTimeout(
          '/api/collections/grow-onboard',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              project_id: selectedGrowProjectId,
              business_number,
              phone,
              send_sms: true,
            }),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = (await res.json().catch(() => ({}))) as {
          error?: string
          url?: string
          status?: string
          code?: string
          project?: (typeof growProjects)[number]
        }
        if (!res.ok) {
          if (json.code === 'EXISTING_BUSINESS') {
            setGrowOnboardStatus('existing')
          }
          throw new Error(json.error || 'הזנקת הרשמה נכשלה')
        }
        setGrowOnboardStatus(json.status || 'pending')
        setGrowOnboardUrl(json.url || '')
        if (json.project) {
          setGrowProjects((prev) =>
            prev.map((p) => (p.id === json.project!.id ? { ...p, ...json.project! } : p))
          )
        }
        toast.success('קישור הרשמה ל-Grow מוכן לבניין')
        if (json.url) {
          window.open(json.url, '_blank', 'noopener,noreferrer')
        }
        return true
      },
      { context: 'הזנקת הרשמת Grow נכשלה', showErrorToast: true }
    )
    setStartingGrowOnboard(false)
  }

  async function enablePushNotifications() {
    setPushEnabling(true)
    try {
      const result = await subscribeManagerPush()
      if (!result.ok) {
        toast.error(result.error || 'הפעלה נכשלה')
        return
      }
      toast.success('התראות על טיקטים חדשים הופעלו')
    } finally {
      setPushEnabling(false)
    }
  }

  async function uploadClientLogo(file: File) {
    if (!clientId) return
    setLogoUploading(true)
    await asyncHandler(
      async () => {
        const form = new FormData()
        form.append('file', file)
        const res = await fetchWithTimeout(
          '/api/settings/upload-logo',
          { method: 'POST', body: form },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
        if (!res.ok || !json.url) throw new Error(json.error || 'העלאת לוגו נכשלה')
        setLogoUrl(json.url)
        try {
          localStorage.removeItem(`bamakor_branding_v1_${clientId}`)
        } catch {
          /* ignore */
        }
        toast.success('הלוגו עודכן — יופיע גם בסקר הדיירים')
        return true
      },
      { context: 'העלאת לוגו נכשלה', showErrorToast: true }
    )
    setLogoUploading(false)
  }

  async function testSms() {
    setTestingSms(true)
    await asyncHandler(
      async () => {
        const res = await fetchWithTimeout(
          '/api/settings/test-sms',
          { method: 'POST' },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json()
        if (!res.ok) throw new Error(json.error || 'שליחה נכשלה')
        toast.success('SMS ניסיון נשלח בהצלחה')
        return true
      },
      { context: 'בדיקת SMS נכשלה', showErrorToast: true }
    )
    setTestingSms(false)
  }

  async function testWhatsapp() {
    if (!clientId) return
    setTestingWa(true)
    await asyncHandler(
      async () => {
        const res = await fetchWithTimeout(
          '/api/settings/test-whatsapp',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          },
          MUTATION_FETCH_TIMEOUT_MS
        )
        const json = await res.json()
        if (!res.ok) throw new Error(json.error || 'בדיקה נכשלה')
        toast.success('הודעת בדיקה נשלחה')
        return true
      },
      { context: 'בדיקת וואטסאפ נכשלה', showErrorToast: true }
    )
    setTestingWa(false)
  }

  async function loadTeam() {
    setTeamLoading(true)
    setTeamLoadError(null)
    try {
      const res = await fetchWithTimeout('/api/invite-worker', { method: 'GET' })
      const json = await res.json() as {
        users?: OrgUser[]
        can_manage?: boolean
        my_user_id?: string
        error?: string
      }
      if (!res.ok) {
        setOrgUsers([])
        setCanManageTeam(false)
        setTeamLoadError(typeof json.error === 'string' ? json.error : 'טעינת הצוות נכשלה')
        toast.error(typeof json.error === 'string' ? json.error : 'טעינת הצוות נכשלה')
        return
      }
      setOrgUsers(json.users ?? [])
      setCanManageTeam(json.can_manage === true)
      setMyUserId(typeof json.my_user_id === 'string' ? json.my_user_id : null)
    } catch {
      setTeamLoadError('טעינת הצוות נכשלה')
      toast.error('טעינת הצוות נכשלה')
    } finally {
      setTeamLoading(false)
    }
  }

  async function doInvite() {
    const email = inviteEmail.trim().toLowerCase()
    if (!email) return
    if (teamMode === 'password') {
      if (invitePassword.length < 8) {
        toast.error('הסיסמה חייבת להיות באורך 8 תווים לפחות')
        return
      }
      if (invitePassword !== invitePasswordConfirm) {
        toast.error('הסיסמאות לא תואמות')
        return
      }
    }
    setInviting(true)
    try {
      const res = await fetchWithTimeout('/api/invite-worker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          teamMode === 'password'
            ? { email, role: inviteRole, mode: 'password', password: invitePassword }
            : { email, role: inviteRole, mode: 'invite' }
        ),
      })
      const json = await res.json() as { error?: string; created?: boolean }
      if (!res.ok) throw new Error(typeof json.error === 'string' ? json.error : 'שליחה נכשלה')
      if (teamMode === 'password') {
        toast.success(
          json.created === false
            ? `עודכנה סיסמה ל-${email} — אפשר להתחבר מיד`
            : `נוצר משתמש ל-${email} — אפשר להתחבר מיד עם הסיסמה`
        )
        setInvitePassword('')
        setInvitePasswordConfirm('')
      } else {
        toast.success(`הזמנה נשלחה ל-${email}`)
      }
      setInviteEmail('')
      await loadTeam()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שליחה נכשלה')
    } finally {
      setInviting(false)
    }
  }

  async function doRemove(ouId: string) {
    setRemovingId(ouId)
    try {
      const res = await fetchWithTimeout(`/api/invite-worker?id=${encodeURIComponent(ouId)}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('הסרה נכשלה')
      toast.success('משתמש הוסר')
      setOrgUsers((prev) => prev.filter((u) => u.id !== ouId))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'הסרה נכשלה')
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <>
      {isMobile && (
        <MobileHeader
          title="הגדרות"
          subtitle="העדפות מערכת"
          onMenuClick={openMenu}
        />
      )}

      <div
        style={{
          ...styles.content,
          ...(isMobile
            ? { padding: '16px 16px 8px', maxWidth: '100%', boxSizing: 'border-box', minWidth: 0 }
            : {}),
        }}
      >
        {!isMobile && (
          <PageHeader title="הגדרות" subtitle="חיבורים, כללי, התראות וצוות" />
        )}

        {loadErrorBanner ? (
          <div
            role="status"
            style={{
              marginBottom: 12,
              padding: '10px 14px',
              borderRadius: theme.radius.md,
              background: theme.colors.warningMuted,
              color: theme.colors.textPrimary,
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <span>{loadErrorBanner}</span>
            <Button size="sm" variant="secondary" onClick={() => void load()} disabled={settingsFetching}>
              נסה שוב
            </Button>
          </div>
        ) : null}

        {!loading && !settingsHydrated && settingsQueryError ? (
          <Card>
            <div style={{ padding: 24, textAlign: 'center' }}>
              <p style={{ color: theme.colors.textSecondary, marginBottom: 12 }}>
                לא הצלחנו לטעון את ההגדרות.
              </p>
              <Button onClick={() => void load()} disabled={settingsFetching}>
                נסה שוב
              </Button>
            </div>
          </Card>
        ) : null}

        <div style={{ marginBottom: 16 }}>
          <Card>
            <div style={{ padding: '16px 18px' }}>
              <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6, color: theme.colors.textPrimary }}>
                מסמכים משפטיים
              </div>
              <p style={{ margin: '0 0 12px', fontSize: 13, color: theme.colors.textMuted, lineHeight: 1.5 }}>
                עמודים ציבוריים לתקנון, פרטיות ויצירת קשר (גם לדיירים ולאישור סליקה).
              </p>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px 16px',
                  fontSize: 14,
                  fontWeight: 600,
                }}
              >
                <Link href="/terms" prefetch={false} style={{ color: theme.colors.primary }}>
                  תקנון שימוש ושירות
                </Link>
                <Link href="/privacy" prefetch={false} style={{ color: theme.colors.primary }}>
                  מדיניות פרטיות
                </Link>
                <Link href="/contact" prefetch={false} style={{ color: theme.colors.primary }}>
                  יצירת קשר
                </Link>
                <Link href="/vaad-pay" prefetch={false} style={{ color: theme.colors.primary }}>
                  עמוד שירות תשלומים
                </Link>
              </div>
            </div>
          </Card>
        </div>

        {loading ? (
          <PageTransitionLoader />
        ) : (
          <>
            <div style={{ marginBottom: 20 }}>
              <FilterTabs
                options={visibleTabs.map((t) => ({ label: t.label, value: t.id }))}
                value={activeTab}
                onChange={(v) => goTab(v as TabId)}
              />
            </div>

            {activeTab === 'connections' && (
              <SettingsConnectionsHub
                whatsappPhoneNumberId={waPhoneNumberId}
                whatsappTokenSet={whatsappAccessTokenSet}
                growEnabled={growEnabled}
                growUserId={growUserId}
                growOnboardStatus={growOnboardStatus}
                onOpenDetail={(tab) => goTab(tab)}
              />
            )}

            {activeTab === 'account' && <AccountPasswordPanel />}

            {activeTab === 'parking' && <ParkingSettingsPanel />}

            {activeTab === 'general' && (
              <Card noPadding>
                <div style={styles.cardInner}>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>לוגו לקוח (סקר דיירים + סרגל)</label>
                    <p style={styles.fieldHint}>
                      PNG/JPEG/WEBP עד 2MB. הלוגו מוצג בדף סקר הרישום הציבורי ובסרגל הצד.
                      {clientName ? ` לקוח: ${clientName}.` : ''}
                    </p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={logoUrl || '/bino-mark.png'}
                        alt={clientName || 'לוגו'}
                        width={56}
                        height={56}
                        style={{
                          width: 56,
                          height: 56,
                          borderRadius: theme.radius.md,
                          objectFit: 'contain',
                          border: `1px solid ${theme.colors.border}`,
                          background: theme.colors.muted,
                        }}
                      />
                      <div>
                        <input
                          id="settings-client-logo"
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            const file = e.target.files?.[0]
                            if (file) void uploadClientLogo(file)
                            e.target.value = ''
                          }}
                        />
                        <LoadingButton
                          size="sm"
                          loading={logoUploading}
                          loadingText="מעלה..."
                          onClick={() => document.getElementById('settings-client-logo')?.click()}
                        >
                          {logoUrl ? 'החלף לוגו' : 'העלה לוגו'}
                        </LoadingButton>
                      </div>
                    </div>
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>שפה ואזור</label>
                    <p style={styles.fieldHint}>ברירת המחדל של הממשק, המטבע ואזור הזמן לחברה.</p>
                    <label style={styles.formLabel} htmlFor="tenant-language">שפת ברירת מחדל</label>
                    <select id="tenant-language" value={preferredLanguage} onChange={(e) => setPreferredLanguage(e.target.value)} style={styles.input}>
                      {APP_LOCALES.map((l) => (
                        <option key={l} value={l} translate="no">{LOCALE_LABELS[l]}</option>
                      ))}
                    </select>
                    {savedRegion.region !== null ? (
                      <>
                        <label style={{ ...styles.formLabel, marginTop: 12 }} htmlFor="tenant-country">מדינה</label>
                        <select
                          id="tenant-country"
                          value={tenantCountry}
                          onChange={(e) => {
                            const next = normalizeTenantLocale({ country: e.target.value })
                            setTenantCountry(next.country)
                            setTenantCurrency(next.currency)
                            setTenantTimezone(next.timezone)
                          }}
                          style={styles.input}
                        >
                          <option value="IL">ישראל</option>
                          <option value="US">ארצות הברית</option>
                        </select>
                        <label style={{ ...styles.formLabel, marginTop: 12 }} htmlFor="tenant-currency">מטבע</label>
                        <select id="tenant-currency" value={tenantCurrency} onChange={(e) => setTenantCurrency(e.target.value === 'USD' ? 'USD' : 'ILS')} style={styles.input}>
                          <option value="ILS">ILS</option>
                          <option value="USD">USD</option>
                        </select>
                        <label style={{ ...styles.formLabel, marginTop: 12 }} htmlFor="tenant-timezone">אזור זמן</label>
                        <select id="tenant-timezone" value={tenantTimezone} onChange={(e) => setTenantTimezone(e.target.value)} style={styles.input} dir="ltr">
                          {[...new Set([tenantTimezone, ...(tenantCountry === 'US' ? US_TIMEZONES : ['Asia/Jerusalem'])])].map((tz) => (
                            <option key={tz} value={tz}>{tz}</option>
                          ))}
                        </select>
                        <SmsRegionNotice show={tenantCountry !== 'IL'} />
                      </>
                    ) : null}
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>טלפון מנהל</label>
                    <input
                      type="tel"
                      value={managerPhone}
                      onChange={(e) => setManagerPhone(e.target.value)}
                      style={styles.input}
                      placeholder="05xxxxxxxx"
                    />
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>טלפון עובד ברירת מחדל</label>
                    <input
                      type="tel"
                      value={defaultWorkerPhone}
                      onChange={(e) => setDefaultWorkerPhone(e.target.value)}
                      style={styles.input}
                      placeholder="אופציונלי"
                    />
                  </div>
                  <div style={styles.drawerActions}>
                    <LoadingButton
                      variant="primary"
                      onClick={saveGeneral}
                      loading={savingGeneral}
                      loadingText="שומר..."
                    >
                      שמור שינויים
                    </LoadingButton>
                  </div>
                </div>
              </Card>
            )}

            {activeTab === 'notifications' && (
              <Card noPadding>
                <div style={styles.cardInner}>
                  <SmsRegionNotice />
                  <label style={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={smsOnOpen}
                      onChange={(e) => setSmsOnOpen(e.target.checked)}
                      style={styles.checkbox}
                    />
                    <span>שלח SMS בפתיחת תקלה</span>
                  </label>
                  <label style={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={smsOnClose}
                      onChange={(e) => setSmsOnClose(e.target.checked)}
                      style={styles.checkbox}
                    />
                    <span>שלח SMS בסגירת תקלה</span>
                  </label>
                  <label style={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={waOnStatusChange}
                      onChange={(e) => setWaOnStatusChange(e.target.checked)}
                      style={styles.checkbox}
                    />
                    <span>עדכן דייר בשינוי סטטוס (WhatsApp)</span>
                  </label>
                  <p style={{ ...styles.fieldHint, marginTop: -4, marginBottom: 8 }}>
                    כבוי כברירת מחדל. כשדולק — נשלחת הודעה אחת לדייר רק במעבר ל«בטיפול» או «ממתין
                    לחלקים» (בלי כפילויות ב־retry).
                  </p>
                  <label style={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={waManagerOnOpen}
                      onChange={(e) => setWaManagerOnOpen(e.target.checked)}
                      style={styles.checkbox}
                    />
                    <span>התראת מנהל/ת על תקלה חדשה גם ב-WhatsApp</span>
                  </label>
                  <p style={{ ...styles.fieldHint, marginTop: -4, marginBottom: 8 }}>
                    כבוי כברירת מחדל — מנהלים מקבלים SMS בלבד (כמו במקור). כשדולק — נשלחת גם הודעת
                    WhatsApp למספר המנהל בנוסף ל-SMS.
                  </p>
                  {tenantCountry === 'IL' ? (
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>מספר שולח SMS — אופציונלי</label>
                    <input
                      type="tel"
                      value={smsSenderName}
                      onChange={(e) => setSmsSenderName(e.target.value)}
                      style={styles.input}
                      placeholder="05xxxxxxxx או 9725xxxxxxxx"
                      maxLength={15}
                      dir="ltr"
                    />
                    <p style={styles.fieldHint}>
                      השולח חייב להיות מספר טלפון שאושר לשליחה. שם כמו Bino לא יישלח. השאירו ריק
                      כדי להשתמש בשולח ברירת המחדל של המערכת.
                    </p>
                    {smsSenderName.trim() &&
                      !/^(\+?972|0)?5\d{8}$/.test(smsSenderName.replace(/[\s-]/g, '')) && (
                      <p style={{ ...styles.fieldHint, color: theme.colors.warning, fontWeight: 600 }}>
                        נראה שלא מספר ישראלי תקין — לאחר שמירה יישלח עם שולח ברירת המחדל של המערכת
                      </p>
                    )}
                  </div>
                  ) : null}
                  <div>
                    <label style={styles.formLabel}>
                      {inIosShell ? 'התראות במכשיר' : 'התראות דחיפה (PWA)'}
                    </label>
                    <p style={styles.formHint}>
                      {inIosShell
                        ? 'קבלו התראה בטלפון כשנפתחת תקלה חדשה — גם כשהאפליקציה סגורה. האפליקציה מבקשת אישור מהמכשיר.'
                        : 'קבלו התראה בטלפון כשנפתחת תקלה חדשה — גם כשהאפליקציה סגורה. באייפון יש להתקין למסך הבית קודם.'}
                    </p>
                    <LoadingButton
                      variant="secondary"
                      type="button"
                      onClick={enablePushNotifications}
                      loading={pushEnabling}
                      loadingText="מפעיל..."
                    >
                      הפעל התראות
                    </LoadingButton>
                  </div>
                  <CollapsibleSection
                    title="כלים לבדיקה"
                    open={notifToolsOpen}
                    onToggle={() => setNotifToolsOpen((v) => !v)}
                  >
                    <div>
                      <label style={styles.formLabel}>שליחת מייל (Resend)</label>
                      <p style={styles.formHint}>דורש RESEND_API_KEY בשרת.</p>
                      <div style={styles.formGroup}>
                        <input
                          type="email"
                          value={emailTo}
                          onChange={(e) => setEmailTo(e.target.value)}
                          style={styles.input}
                          placeholder="נמען@example.com"
                          dir="ltr"
                          aria-label="כתובת מייל נמען"
                        />
                      </div>
                      <div style={styles.formGroup}>
                        <input
                          value={emailSubject}
                          onChange={(e) => setEmailSubject(e.target.value)}
                          style={styles.input}
                          placeholder="נושא"
                          aria-label="נושא המייל"
                        />
                      </div>
                      <div style={styles.formGroup}>
                        <textarea
                          value={emailBody}
                          onChange={(e) => setEmailBody(e.target.value)}
                          style={{ ...styles.input, minHeight: 80 }}
                          placeholder="גוף ההודעה"
                          aria-label="גוף המייל"
                        />
                      </div>
                      <LoadingButton
                        variant="secondary"
                        type="button"
                        loading={emailSending}
                        loadingText="שולח..."
                        onClick={async () => {
                          if (!emailTo.trim() || !emailSubject.trim() || !emailBody.trim()) {
                            toast.error('נא למלא נמען, נושא וגוף')
                            return
                          }
                          setEmailSending(true)
                          try {
                            const res = await fetchWithTimeout('/api/email/send', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                to: emailTo.trim(),
                                subject: emailSubject.trim(),
                                body: emailBody.trim(),
                              }),
                            }, MUTATION_FETCH_TIMEOUT_MS)
                            const json = (await res.json()) as { error?: string }
                            if (!res.ok) throw new Error(json.error ?? `שגיאה ${res.status}`)
                            toast.success('המייל נשלח')
                          } catch (e) {
                            toast.error(e instanceof Error ? e.message : 'שליחה נכשלה')
                          } finally {
                            setEmailSending(false)
                          }
                        }}
                      >
                        שלח מייל
                      </LoadingButton>
                    </div>
                  </CollapsibleSection>
                  <div style={styles.drawerActions}>
                    <LoadingButton
                      variant="secondary"
                      type="button"
                      onClick={testSms}
                      loading={testingSms}
                      loadingText="שולח..."
                    >
                      בדוק SMS
                    </LoadingButton>
                    <LoadingButton
                      variant="primary"
                      onClick={saveNotifications}
                      loading={savingNotifications}
                      loadingText="שומר..."
                    >
                      שמור שינויים
                    </LoadingButton>
                  </div>
                </div>
              </Card>
            )}

            {activeTab === 'whatsapp' && (
              <Card noPadding>
                  <div style={styles.cardInner}>
                    <div style={styles.waTemplatesLinkBox}>
                      <div>
                        <div style={styles.formLabel}>תבניות הודעות לדיירים</div>
                        <p style={styles.formHint}>
                          עריכת הטקסטים שנשלחים לדיירים — בחירת בניין, מדיה וסגירה — בדף ייעודי.
                        </p>
                      </div>
                      <Link href="/settings/whatsapp-templates" style={styles.waTemplatesLink}>
                        לעריכת תבניות →
                      </Link>
                    </div>
                    <div style={styles.formGroup}>
                      <label style={styles.formLabel}>מספר וואטסאפ לקישורי QR</label>
                    <input
                      value={waBusinessPhone}
                      onChange={(e) => setWaBusinessPhone(e.target.value)}
                      style={styles.input}
                      placeholder="למשל 972501234567 או 050-1234567"
                    />
                    <span style={styles.formHint}>
                      אם ריק — ייעשה שימוש במספר המנהל או בעובד ברירת המחדל.
                    </span>
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>מזהה מספר בוואטסאפ</label>
                    <input
                      value={waPhoneNumberId}
                      onChange={(e) => setWaPhoneNumberId(e.target.value)}
                      style={styles.input}
                      placeholder="מזהה המספר"
                    />
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>טוקן גישה לוואטסאפ</label>
                    <input
                      type="password"
                      value={waAccessToken}
                      onChange={(e) => setWaAccessToken(e.target.value)}
                      style={styles.input}
                      placeholder={
                        waTokenLoaded && whatsappAccessTokenSet
                          ? 'הזינו טוקן חדש להחלפה'
                          : 'הדביקו טוקן ארוך-טווח'
                      }
                      autoComplete="off"
                    />
                    <span style={styles.formHint}>השאירו ריק אם אינכם משנים את הטוקן השמור</span>
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.formLabel}>כתובת עדכון לוואטסאפ (קריאה בלבד)</label>
                    <div style={styles.readonlyRow}>
                      <input readOnly value={webhookUrl} style={{ ...styles.input, flex: 1 }} />
                      <Button variant="secondary" type="button" onClick={copyWebhook}>
                        העתק
                      </Button>
                    </div>
                  </div>
                  <div style={styles.drawerActions}>
                    <LoadingButton
                      variant="secondary"
                      type="button"
                      onClick={testWhatsapp}
                      loading={testingWa}
                      loadingText="בודק..."
                    >
                      בדוק חיבור
                    </LoadingButton>
                    <LoadingButton
                      variant="primary"
                      onClick={saveWhatsapp}
                      loading={savingWhatsapp}
                      loadingText="שומר..."
                    >
                      שמור שינויים
                    </LoadingButton>
                  </div>
                </div>
              </Card>
            )}

            {activeTab === 'financy' && (
              <FinancySettingsPanel styles={styles} />
            )}

            {activeTab === 'grow' && (
              <Card noPadding>
                <div style={{ ...styles.cardInner, gap: 16 }}>
                  <p style={{ margin: 0, fontSize: 14, color: theme.colors.textSecondary, lineHeight: 1.5 }}>
                    אשף חיבור: בחרו בניין → הדביקו userId או התחילו הרשמה → שליחת חיובים.
                  </p>

                  {growProjects.length > 0 ? (
                    <div
                      style={{
                        display: 'flex',
                        gap: 8,
                        flexWrap: 'wrap',
                        fontSize: 12,
                        fontWeight: 700,
                        color: theme.colors.textMuted,
                      }}
                      aria-hidden
                    >
                      <span
                        style={{
                          color:
                            !selectedGrowStatus?.ready && !growConnectPath
                              ? theme.colors.primary
                              : theme.colors.textMuted,
                        }}
                      >
                        1. בניין
                      </span>
                      <span>→</span>
                      <span
                        style={{
                          color:
                            growConnectPath && !selectedGrowStatus?.ready
                              ? theme.colors.primary
                              : theme.colors.textMuted,
                        }}
                      >
                        2. חיבור
                      </span>
                      <span>→</span>
                      <span
                        style={{
                          color: selectedGrowStatus?.ready
                            ? theme.colors.primary
                            : theme.colors.textMuted,
                        }}
                      >
                        3. מוכן
                      </span>
                    </div>
                  ) : null}

                  <div style={styles.morningSection}>
                    <div style={styles.morningSectionTitle}>1 · בחרו בניין</div>
                    {growProjects.length === 0 ? (
                      <span style={styles.formHint}>אין בניינים — הוסיפו בניין קודם.</span>
                    ) : (
                      <div style={styles.formGroup}>
                        <select
                          value={selectedGrowProjectId}
                          onChange={(e) => {
                            setSelectedGrowProjectId(e.target.value)
                            setGrowJustConnectedId(null)
                            setGrowConnectPath(null)
                          }}
                          style={styles.input}
                        >
                          {growProjects.map((p) => {
                            const st = growProjectStatusView({
                              grow_enabled: p.grow_enabled,
                              grow_user_id: p.grow_user_id,
                              grow_onboarding_status: p.grow_onboarding_status,
                              ready: p.status?.ready,
                            })
                            const suffix = st.userIdShort
                              ? `${st.label} · ${st.userIdShort}`
                              : st.label
                            return (
                              <option key={p.id} value={p.id}>
                                {p.name || 'בניין'} — {suffix}
                              </option>
                            )
                          })}
                        </select>
                        {selectedGrowStatus ? (
                          <span
                            style={{
                              ...styles.formHint,
                              color: GROW_STATUS_TONE_COLOR[selectedGrowStatus.tone],
                              fontWeight: 600,
                            }}
                          >
                            {selectedGrowStatus.label}
                            {selectedGrowStatus.userId ? (
                              <span
                                dir="ltr"
                                style={{
                                  marginInlineStart: 8,
                                  color: theme.colors.textMuted,
                                  fontWeight: 500,
                                }}
                              >
                                {selectedGrowStatus.userId}
                              </span>
                            ) : null}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {selectedGrowProject && selectedGrowStatus?.ready && !growConnectPath ? (
                    <div
                      style={{
                        ...styles.morningSection,
                        border: `1px solid ${theme.colors.success}`,
                        background: theme.colors.successMuted,
                        borderRadius: theme.radius.md,
                        padding: 14,
                      }}
                    >
                      <div style={{ ...styles.morningSectionTitle, color: theme.colors.success }}>
                        3 · הבניין מחובר
                        {growJustConnectedId === selectedGrowProject.id ? ' ✓' : ''}
                      </div>
                      <p style={{ margin: 0, fontSize: 13, color: theme.colors.textSecondary, lineHeight: 1.5 }}>
                        הכסף מחיובים לבניין הזה ייכנס לחשבון Grow שלו.
                      </p>
                      <div style={{ ...styles.drawerActions, marginTop: 8 }}>
                        <Link
                          href={`/collections?project_id=${encodeURIComponent(selectedGrowProject.id)}&open=bulk`}
                        >
                          <Button variant="primary">לשליחת חיובים לבניין</Button>
                        </Link>
                        <Button
                          variant="secondary"
                          type="button"
                          onClick={() => {
                            setGrowConnectPath('paste')
                            setGrowJustConnectedId(null)
                          }}
                        >
                          עריכת חיבור
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {selectedGrowProject && (!selectedGrowStatus?.ready || growConnectPath) ? (
                    <div style={styles.morningSection}>
                      <div style={styles.morningSectionTitle}>
                        2 · חיבור · {selectedGrowProject.name || 'בניין'}
                      </div>

                      {!growConnectPath ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <p style={{ margin: 0, fontSize: 13, color: theme.colors.textMuted }}>
                            איך תרצו לחבר את הבניין?
                          </p>
                          <Button
                            variant="primary"
                            type="button"
                            onClick={() => setGrowConnectPath('paste')}
                          >
                            יש לי userId — להדביק
                          </Button>
                          <Button
                            variant="secondary"
                            type="button"
                            onClick={() => setGrowConnectPath('register')}
                            disabled={growRegisterReady === false}
                          >
                            אין userId — התחלת הרשמה
                          </Button>
                          {growRegisterReady === false ? (
                            <span style={{ ...styles.formHint, color: theme.colors.warning }}>
                              הרשמה אוטומטית לא מוגדרת — אפשר רק להדביק userId, או לפנות ל-Bino.
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {growConnectPath === 'paste' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          <div style={styles.formGroup}>
                            <label style={styles.formLabel}>userId של הבניין</label>
                            <input
                              value={projectGrowUserId}
                              onChange={(e) => {
                                setProjectGrowUserId(e.target.value)
                                if (e.target.value.trim()) setProjectGrowEnabled(true)
                              }}
                              style={styles.input}
                              placeholder="הדביקו כאן"
                              autoComplete="off"
                              dir="ltr"
                            />
                          </div>
                          <label style={styles.checkboxLabel}>
                            <input
                              type="checkbox"
                              checked={projectGrowEnabled}
                              onChange={(e) => setProjectGrowEnabled(e.target.checked)}
                              style={styles.checkbox}
                            />
                            הפעל גבייה לבניין הזה
                          </label>
                          <div style={styles.drawerActions}>
                            <Button
                              variant="secondary"
                              type="button"
                              onClick={() => setGrowConnectPath(null)}
                            >
                              חזרה
                            </Button>
                            <LoadingButton
                              variant="primary"
                              onClick={saveSelectedProjectGrow}
                              loading={savingProjectGrow}
                              loadingText="שומר..."
                            >
                              שמור וסיים
                            </LoadingButton>
                          </div>
                        </div>
                      ) : null}

                      {growConnectPath === 'register' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          <p style={{ margin: 0, fontSize: 13, color: theme.colors.textMuted }}>
                            עוסק ונייד נשמרים להרשמה בבניינים הבאים.
                          </p>
                          {growOnboardStatus ? (
                            <span style={styles.formHint}>
                              סטטוס:{' '}
                              {growProjectStatusView({
                                grow_onboarding_status: growOnboardStatus,
                                grow_user_id: projectGrowUserId,
                                grow_enabled: projectGrowEnabled,
                              }).label}
                            </span>
                          ) : null}
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
                              gap: 12,
                            }}
                          >
                            <div style={styles.formGroup}>
                              <label style={styles.formLabel}>עוסק / ת״ז</label>
                              <input
                                value={growBusinessNumber}
                                onChange={(e) => setGrowBusinessNumber(e.target.value)}
                                style={styles.input}
                                placeholder="9 ספרות"
                                dir="ltr"
                                maxLength={20}
                              />
                            </div>
                            <div style={styles.formGroup}>
                              <label style={styles.formLabel}>נייד</label>
                              <input
                                value={growOnboardPhone}
                                onChange={(e) => setGrowOnboardPhone(e.target.value)}
                                style={styles.input}
                                placeholder="05xxxxxxxx"
                                dir="ltr"
                                maxLength={20}
                              />
                            </div>
                          </div>
                          <div style={styles.drawerActions}>
                            <Button
                              variant="secondary"
                              type="button"
                              onClick={() => setGrowConnectPath(null)}
                            >
                              חזרה
                            </Button>
                            <LoadingButton
                              variant="primary"
                              type="button"
                              onClick={startGrowOnboarding}
                              loading={startingGrowOnboard}
                              loadingText="פותח…"
                              disabled={growRegisterReady === false}
                            >
                              התחל הרשמה
                            </LoadingButton>
                            {growOnboardUrl ? (
                              <Button
                                variant="secondary"
                                type="button"
                                onClick={() =>
                                  window.open(growOnboardUrl, '_blank', 'noopener,noreferrer')
                                }
                              >
                                פתח קישור שוב
                              </Button>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => setGrowConnectPath('paste')}
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: theme.colors.primary,
                              fontWeight: 700,
                              fontSize: 13,
                              cursor: 'pointer',
                              padding: 0,
                              textAlign: 'right',
                            }}
                          >
                            כבר יש userId? להדבקה
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <details style={{ margin: 0 }} open={!growLegalReady}>
                    <summary
                      style={{
                        cursor: 'pointer',
                        fontSize: 13,
                        fontWeight: 700,
                        color: growLegalReady
                          ? theme.colors.textSecondary
                          : theme.colors.textPrimary,
                      }}
                    >
                      פרטי עסק
                      {growLegalReady ? ' · מוכן' : ' — חסר שם / טלפון / כתובת'}
                    </summary>
                    <div style={{ ...styles.morningSection, marginTop: 12 }}>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
                          gap: 12,
                        }}
                      >
                        <div style={styles.formGroup}>
                          <label style={styles.formLabel}>שם</label>
                          <input
                            value={growLegalName}
                            onChange={(e) => setGrowLegalName(e.target.value)}
                            style={styles.input}
                            placeholder="חברת הניהול"
                            maxLength={120}
                          />
                        </div>
                        <div style={styles.formGroup}>
                          <label style={styles.formLabel}>טלפון</label>
                          <input
                            value={growLegalPhone}
                            onChange={(e) => setGrowLegalPhone(e.target.value)}
                            style={styles.input}
                            placeholder="050-0000000"
                            maxLength={40}
                          />
                        </div>
                      </div>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>כתובת</label>
                        <input
                          value={growLegalAddress}
                          onChange={(e) => setGrowLegalAddress(e.target.value)}
                          style={styles.input}
                          placeholder="רחוב, מספר, עיר"
                          maxLength={300}
                        />
                      </div>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>מייל (אופציונלי)</label>
                        <input
                          type="email"
                          value={growLegalEmail}
                          onChange={(e) => setGrowLegalEmail(e.target.value)}
                          style={styles.input}
                          placeholder="office@example.com"
                          dir="ltr"
                          maxLength={200}
                        />
                      </div>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>עמוד עסק ציבורי</label>
                        <div style={styles.readonlyRow}>
                          <input
                            readOnly
                            value={growPageUrl || '/vaad-pay/…'}
                            style={{ ...styles.input, flex: 1 }}
                            dir="ltr"
                          />
                          <Button variant="secondary" type="button" onClick={copyGrowPageUrl}>
                            העתק
                          </Button>
                        </div>
                      </div>
                      {growWebhookConfigured === false ? (
                        <span style={{ ...styles.formHint, color: theme.colors.warning }}>
                          {growWebhookLoadError || 'חיבור התשלומים בשרת לא הושלם.'}
                        </span>
                      ) : null}
                      <div style={styles.drawerActions}>
                        <LoadingButton
                          variant="primary"
                          onClick={saveGrow}
                          loading={savingGrow}
                          loadingText="שומר..."
                        >
                          שמור פרטי עסק
                        </LoadingButton>
                      </div>
                    </div>
                  </details>

                  <details style={{ margin: 0 }}>
                    <summary
                      style={{
                        cursor: 'pointer',
                        fontSize: 13,
                        fontWeight: 700,
                        color: theme.colors.textSecondary,
                      }}
                    >
                      מתקדם — webhook הרשמה וגיבוי לקוח
                    </summary>
                    <div style={{ ...styles.morningSection, marginTop: 12 }}>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>Webhook הרשמה (ל-Grow)</label>
                        <div style={styles.readonlyRow}>
                          <input
                            readOnly
                            value={
                              growRegisterWebhookUrl ||
                              (growRegisterReady === false ? 'לא מוגדר בשרת' : 'טוען…')
                            }
                            style={{ ...styles.input, flex: 1, fontSize: 12 }}
                            dir="ltr"
                          />
                          <Button
                            variant="secondary"
                            type="button"
                            onClick={copyGrowRegisterWebhook}
                            disabled={!growRegisterWebhookUrl}
                          >
                            העתק
                          </Button>
                        </div>
                      </div>
                      <label style={styles.checkboxLabel}>
                        <input
                          type="checkbox"
                          checked={growEnabled}
                          onChange={(e) => setGrowEnabled(e.target.checked)}
                          style={styles.checkbox}
                        />
                        גיבוי: חיבור Grow ברמת לקוח (אם לבניין אין userId)
                      </label>
                      <div style={styles.formGroup}>
                        <label style={styles.formLabel}>userId לקוח (גיבוי)</label>
                        <input
                          value={growUserId}
                          onChange={(e) => setGrowUserId(e.target.value)}
                          style={styles.input}
                          placeholder="אופציונלי"
                          autoComplete="off"
                          dir="ltr"
                        />
                      </div>
                      <div style={styles.drawerActions}>
                        <LoadingButton
                          variant="secondary"
                          onClick={saveGrow}
                          loading={savingGrow}
                          loadingText="שומר..."
                        >
                          שמור גיבוי לקוח
                        </LoadingButton>
                      </div>
                    </div>
                  </details>
                </div>
              </Card>
            )}

            {activeTab === 'ios' && (
              <Card noPadding>
                <div style={styles.cardInner}>
                  <div style={{ fontSize: '14px', color: theme.colors.textSecondary, lineHeight: 1.6 }}>
                    מוכנות מעטפת iOS (WKWebView) — Universal Links / AASA. בלי הגשת App Store ובלי Capacitor.
                  </div>
                  {iosLoading ? (
                    <LoadingSpinner />
                  ) : iosError ? (
                    <p style={{ color: theme.colors.error, margin: 0 }}>{iosError}</p>
                  ) : iosReport ? (
                    <>
                      <div style={{ fontSize: 13, color: theme.colors.textSecondary }}>
                        Bundle: <span dir="ltr">{iosReport.bundleId}</span>
                        {' · '}
                        Team ID: {iosReport.teamIdConfigured ? 'מוגדר' : 'חסר'}
                        {' · '}
                        AASA: {iosReport.aasaBuildable ? 'ניתן לבנייה' : 'ממתין'}
                      </div>
                      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {iosReport.items.map((item) => {
                          const tone =
                            item.status === 'ok'
                              ? theme.colors.success
                              : item.status === 'todo'
                                ? theme.colors.warning
                                : theme.colors.textMuted
                          const statusHe =
                            item.status === 'ok' ? 'מוכן' : item.status === 'todo' ? 'חסר' : 'מידע'
                          return (
                            <li
                              key={item.id}
                              style={{
                                border: `1px solid ${theme.colors.border}`,
                                borderRadius: 12,
                                padding: '12px 14px',
                                borderInlineStart: `3px solid ${tone}`,
                              }}
                            >
                              <div style={{ fontWeight: 800, fontSize: 14 }}>
                                {item.labelHe}
                                <span style={{ marginInlineStart: 8, fontSize: 12, fontWeight: 700, color: tone }}>
                                  {statusHe}
                                </span>
                              </div>
                              <div style={{ fontSize: 13, color: theme.colors.textSecondary, marginTop: 4, lineHeight: 1.45 }}>
                                {item.detailHe}
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                      <p style={{ margin: 0, fontSize: 13, color: theme.colors.textSecondary }}>
                        הגשת App Store / TestFlight מחוץ לסקופ עד גישת Apple Developer.
                      </p>
                      <LoadingButton
                        variant="secondary"
                        type="button"
                        loading={iosLoading}
                        onClick={() => {
                          setIosLoading(true)
                          void fetchWithTimeout('/api/settings/ios-readiness')
                            .then(async (res) => {
                              if (!res.ok) throw new Error('רענון נכשל')
                              setIosReport(await res.json())
                              setIosError(null)
                            })
                            .catch((e) => setIosError(e instanceof Error ? e.message : 'רענון נכשל'))
                            .finally(() => setIosLoading(false))
                        }}
                      >
                        רענון סטטוס
                      </LoadingButton>
                    </>
                  ) : null}
                </div>
              </Card>
            )}

            {activeTab === 'team' && (
              <Card noPadding>
                <div style={styles.cardInner}>
                  <div style={{ fontSize: '14px', color: theme.colors.textSecondary, lineHeight: 1.6 }}>
                    מנהלי משרד שנכנסים לדשבורד (לא עובדי שטח). מומלץ לפתוח משתמש עם אימייל וסיסמה — הם מתחברים מיד ב־/login בלי קישור מהמייל.
                  </div>

                  {canManageTeam ? (
                    <>
                      <div
                        role="tablist"
                        aria-label="אופן הוספת משתמש"
                        style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={teamMode === 'password'}
                          onClick={() => setTeamMode('password')}
                          style={{
                            ...styles.teamModeChip,
                            background: teamMode === 'password' ? theme.colors.primary : theme.colors.surfaceElevated,
                            color: teamMode === 'password' ? '#fff' : theme.colors.textPrimary,
                            borderColor: teamMode === 'password' ? theme.colors.primary : theme.colors.border,
                          }}
                        >
                          אימייל וסיסמה
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={teamMode === 'invite'}
                          onClick={() => setTeamMode('invite')}
                          style={{
                            ...styles.teamModeChip,
                            background: teamMode === 'invite' ? theme.colors.primary : theme.colors.surfaceElevated,
                            color: teamMode === 'invite' ? '#fff' : theme.colors.textPrimary,
                            borderColor: teamMode === 'invite' ? theme.colors.primary : theme.colors.border,
                          }}
                        >
                          הזמנה במייל
                        </button>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                          <input
                            type="email"
                            value={inviteEmail}
                            onChange={(e) => setInviteEmail(e.target.value)}
                            placeholder="אימייל להתחברות (שם משתמש)"
                            autoComplete="off"
                            style={{ ...styles.input, flex: 1, minWidth: '200px', direction: 'ltr', textAlign: 'left' }}
                            onKeyDown={(e) => { if (e.key === 'Enter') void doInvite() }}
                          />
                          <select
                            className="app-select-input"
                            value={inviteRole}
                            onChange={(e) => setInviteRole(e.target.value as 'viewer' | 'manager' | 'admin')}
                            style={{ padding: '12px 14px', borderRadius: theme.radius.md, border: `1px solid ${theme.colors.border}`, background: theme.colors.surface, fontSize: '14px', color: theme.colors.textPrimary }}
                          >
                            <option value="admin">מנהל מערכת</option>
                            <option value="manager">מנהל</option>
                            <option value="viewer">צופה (קריאה בלבד)</option>
                          </select>
                        </div>
                        {teamMode === 'password' && (
                          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                            <input
                              type="text"
                              value={invitePassword}
                              onChange={(e) => setInvitePassword(e.target.value)}
                              placeholder="סיסמה (לפחות 8 תווים)"
                              autoComplete="new-password"
                              style={{ ...styles.input, flex: 1, minWidth: '180px', direction: 'ltr', textAlign: 'left' }}
                              onKeyDown={(e) => { if (e.key === 'Enter') void doInvite() }}
                            />
                            <input
                              type="text"
                              value={invitePasswordConfirm}
                              onChange={(e) => setInvitePasswordConfirm(e.target.value)}
                              placeholder="אימות סיסמה"
                              autoComplete="new-password"
                              style={{ ...styles.input, flex: 1, minWidth: '180px', direction: 'ltr', textAlign: 'left' }}
                              onKeyDown={(e) => { if (e.key === 'Enter') void doInvite() }}
                            />
                          </div>
                        )}
                        <div>
                          <Button variant="primary" onClick={doInvite} loading={inviting} type="button">
                            {teamMode === 'password' ? 'צור משתמש' : 'שלח הזמנה'}
                          </Button>
                          {teamMode === 'password' && (
                            <div style={{ marginTop: '8px', fontSize: '12px', color: theme.colors.textMuted, lineHeight: 1.5 }}>
                              אם המשתמש כבר קיים — הסיסמה תתעדכן והמייל יאושר אוטומטית. תפקיד קיים לא יורד בטעות (למשל מנהל מערכת לא יהפוך לצופה).
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                    !teamLoading && (
                      <div style={{ fontSize: '13px', color: theme.colors.textMuted, lineHeight: 1.5 }}>
                        רק מנהל מערכת או מנהל יכולים להוסיף ולהסיר משתמשי משרד. אפשר לצפות ברשימה למטה.
                      </div>
                    )
                  )}

                  <div style={{ marginTop: '8px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                      <span style={{ fontSize: '14px', fontWeight: 600, color: theme.colors.textPrimary }}>משתמשים קיימים</span>
                      <Button variant="secondary" onClick={loadTeam} loading={teamLoading} type="button">
                        רענן
                      </Button>
                    </div>
                    {teamLoading ? (
                      <div style={{ display: 'flex', justifyContent: 'center', padding: '20px' }}><LoadingSpinner /></div>
                    ) : teamLoadError ? (
                      <div style={{ color: theme.colors.warning, fontSize: '13px' }}>{teamLoadError}</div>
                    ) : orgUsers.length === 0 ? (
                      <div style={{ color: theme.colors.textMuted, fontSize: '13px' }}>עדיין אין משתמשי משרד.</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {orgUsers.map((u) => (
                          <div key={u.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', borderRadius: theme.radius.md, border: `1px solid ${theme.colors.border}`, background: theme.colors.surfaceElevated }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span style={{ fontSize: '14px', fontWeight: 500, color: theme.colors.textPrimary, direction: 'ltr', textAlign: 'right' }}>{u.email}</span>
                              <span style={{ fontSize: '12px', color: theme.colors.textMuted }}>{u.role === 'admin' ? 'מנהל מערכת' : u.role === 'manager' ? 'מנהל' : 'צופה'}</span>
                            </div>
                            {canManageTeam && u.user_id !== myUserId ? (
                              <Button
                                variant="secondary"
                                onClick={() => void doRemove(u.id)}
                                loading={removingId === u.id}
                                type="button"
                              >
                                הסר
                              </Button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            )}

            <div style={{ marginTop: 16 }}>
              <AccountDeletionPanel />
            </div>
          </>
        )}
      </div>
    </>
  )
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <>
          <div style={{ padding: '80px 40px', display: 'flex', justifyContent: 'center' }}>
            <LoadingSpinner size="lg" />
          </div>
        </>
      }
    >
      <SettingsPageInner />
    </Suspense>
  )
}

const styles: Record<string, CSSProperties> = {
  content: {
    padding: '32px 40px',
    maxWidth: '1400px',
    margin: '0 auto',
    outline: 'none',
    boxShadow: 'none',
  },
  loadingContainer: {
    display: 'flex',
    justifyContent: 'center',
    padding: '80px 0',
  },
  waGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr minmax(260px, 320px)',
    gap: 20,
    alignItems: 'start',
  },
  waStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },
  cardInner: {
    padding: '22px 24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '18px',
  },
  teamModeChip: {
    padding: '8px 14px',
    borderRadius: theme.radius.md,
    border: '1px solid',
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
    minHeight: 40,
    fontFamily: 'inherit',
  },
  formGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  formLabel: {
    fontSize: '13px',
    fontWeight: 600,
    color: theme.colors.textSecondary,
  },
  input: {
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    padding: '12px 14px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    fontSize: '16px',
    color: theme.colors.textPrimary,
  },
  formHint: {
    fontSize: '12px',
    color: theme.colors.textMuted,
    margin: '4px 0 0',
  },
  waTemplatesLinkBox: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px',
    flexWrap: 'wrap',
    padding: '14px 16px',
    marginBottom: '20px',
    borderRadius: theme.radius.md,
    background: theme.colors.muted,
    border: `1px solid ${theme.colors.border}`,
  },
  waTemplatesLink: {
    color: theme.colors.primary,
    fontWeight: 600,
    fontSize: '14px',
    textDecoration: 'none',
    whiteSpace: 'nowrap',
  },
  inlineLink: {
    color: theme.colors.primary,
    textDecoration: 'underline',
  },
  fieldHint: {
    margin: '4px 0 0',
    fontSize: '12px',
    color: theme.colors.textMuted,
    lineHeight: 1.5,
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    fontSize: '15px',
    color: theme.colors.textPrimary,
    cursor: 'pointer',
  },
  checkbox: {
    width: '18px',
    height: '18px',
    accentColor: theme.colors.primary,
  },
  drawerActions: {
    display: 'flex',
    gap: '12px',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    paddingTop: '16px',
    borderTop: `1px solid ${theme.colors.border}`,
    marginTop: '8px',
  },
  readonlyRow: {
    display: 'flex',
    gap: '10px',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  morningSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    padding: '14px 16px',
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surfaceElevated,
  },
  morningSectionTitle: {
    fontSize: 13,
    fontWeight: 700,
    color: theme.colors.textPrimary,
  },
  headerSecondaryLink: {
    fontSize: '14px',
    fontWeight: 600,
    color: theme.colors.primary,
    textDecoration: 'none',
  },
}
