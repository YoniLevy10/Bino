'use client'
import { readClientLocale } from '@/lib/i18n/client-locale'
import { contentNeedsTranslation } from '@/lib/i18n/locales'
import { uiCountry, uiIntlLocale } from '@/lib/i18n/runtime'

import { useEffect, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Select, StatusBadge, PriorityDot, theme } from '../ui'
import { TicketWhatsAppThread } from './TicketWhatsAppThread'
import { TicketAttachmentThumb } from '../shared/TicketAttachmentThumb'
import { fetchWithTimeout } from '@/lib/shared/fetch-with-timeout'
import { TICKET_STATUSES, ticketStatusLabelHe } from '@/lib/tickets/ticket-status'
import { ForwardToProfessionalBlock, type ProfessionalOption } from './ForwardToProfessionalBlock'
import { EntityRecommendations } from '@/app/components/recommendations/EntityRecommendations'
import { SuggestWorkerAssignButton } from '@/app/components/recommendations/SuggestWorkerAssignButton'
import { MidragSearchPanel, type MidragTicketContext } from '@/app/components/professionals/MidragSearchPanel'
import { supabase } from '@/lib/supabase'
import { useTenantClientId } from '@/lib/hooks/use-tenant-client-id'
import {
  formatReporterNameAndPhone,
  normalizeReporterPhone,
  savedResidentDisplayName,
} from '@/lib/reporter/reporter-display'
import { useVisualViewportFrame } from '@/lib/hooks/use-visual-viewport-frame'
import { TicketDetailMobileShell } from './TicketDetailMobileShell'
import type {
  TicketDetailAttachment,
  TicketDetailLog,
  TicketDetailRow,
  TicketMergeCandidate,
} from '@/lib/tickets/ticket-detail-types'

export type { TicketDetailRow, TicketDetailAttachment, TicketDetailLog }

type Tab = 'details' | 'activity' | 'whatsapp'

const PRIORITY_OPTIONS = [
  { label: 'נמוכה', value: 'LOW' },
  { label: 'בינונית', value: 'MEDIUM' },
  { label: 'גבוהה', value: 'HIGH' },
  { label: 'דחופה', value: 'URGENT' },
]

interface TicketDetailDrawerProps {
  selectedTicket: TicketDetailRow | null
  isMobile: boolean
  draftDescription: string
  draftWorkerId: string
  draftStatus: string
  draftPriority?: string
  selectedTicketAttachments: TicketDetailAttachment[]
  ticketLogs: TicketDetailLog[]
  drawerLoading: boolean
  loadingAttachments?: boolean
  recoveringMedia?: boolean
  savingTicket: boolean
  workersMap: Record<string, string>
  professionals?: ProfessionalOption[]
  tenantClientId?: string | null
  reporterName?: string | null
  /** When true, description is display-only (tickets list save does not edit description). */
  descriptionReadOnly?: boolean
  descriptionTranslation?: string
  translating?: boolean
  mergeCandidates?: TicketMergeCandidate[]
  mergeLoading?: boolean
  deletingTicket?: boolean
  onTicketForwarded?: () => void | Promise<void>
  onClose: () => void
  onDescriptionChange: (value: string) => void
  onWorkerChange: (value: string) => void
  onStatusChange: (value: string) => void
  onPriorityChange?: (value: string) => void
  onSave: () => void
  onSelectImage: (url: string, mediaKind?: 'image' | 'video') => void
  onCloseTicket: () => void
  getImageUrl: (attachment: TicketDetailAttachment) => string
  onRecoverMedia?: () => void | Promise<void>
  onTranslateDescription?: () => void | Promise<void>
  onLoadMergeCandidates?: () => void | Promise<void>
  onMerge?: (targetTicketId: string) => void | Promise<void>
  onDelete?: () => void | Promise<void>
  onCancel?: () => void
}

export function TicketDetailDrawer({
  selectedTicket,
  isMobile,
  draftDescription,
  draftWorkerId,
  draftStatus,
  draftPriority = 'LOW',
  selectedTicketAttachments,
  ticketLogs,
  drawerLoading,
  loadingAttachments = false,
  recoveringMedia = false,
  savingTicket,
  workersMap,
  professionals = [],
  tenantClientId: _tenantClientId = null,
  reporterName,
  descriptionReadOnly = false,
  descriptionTranslation = '',
  translating = false,
  mergeCandidates = [],
  mergeLoading = false,
  deletingTicket = false,
  onTicketForwarded,
  onClose,
  onDescriptionChange,
  onWorkerChange,
  onStatusChange,
  onPriorityChange,
  onSave,
  onSelectImage,
  onCloseTicket,
  getImageUrl,
  onRecoverMedia,
  onTranslateDescription,
  onLoadMergeCandidates,
  onMerge,
  onDelete,
  onCancel,
}: TicketDetailDrawerProps) {
  const router = useRouter()
  // The chosen tab is tied to a ticket id, so every newly opened ticket starts on its default tab.
  const [tabChoice, setTabChoice] = useState<{ ticketId: string; tab: Tab } | null>(null)
  const hasChat = !!selectedTicket?.reporter_phone?.trim()
  const defaultTab: Tab = isMobile && hasChat ? 'whatsapp' : 'details'
  const chosenTab =
    selectedTicket && tabChoice?.ticketId === selectedTicket.id ? tabChoice.tab : defaultTab
  const activeTab: Tab = !isMobile && chosenTab === 'whatsapp' ? 'details' : chosenTab
  const setActiveTab = (tab: Tab) => {
    if (selectedTicket) setTabChoice({ ticketId: selectedTicket.id, tab })
  }
  const viewportFrame = useVisualViewportFrame(isMobile && !!selectedTicket)
  const keyboardFrame = viewportFrame?.keyboardOpen ? viewportFrame : null
  const [internalTranslation, setInternalTranslation] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [lookedUpName, setLookedUpName] = useState<string | null>(null)
  const tenantFromSession = useTenantClientId()

  function goCreateMaintenanceTask() {
    if (!selectedTicket) return
    const params = new URLSearchParams({ create: '1', source_ticket_id: selectedTicket.id })
    if (selectedTicket.project_id) params.set('project_id', selectedTicket.project_id)
    if (selectedTicket.ticket_number) {
      params.set('ticket_number', String(selectedTicket.ticket_number))
    }
    params.set('title', `אחזקה — תקלה #${selectedTicket.ticket_number}`)
    const desc = (selectedTicket.description || '').trim().slice(0, 500)
    if (desc) params.set('description', desc)
    router.push(`/tasks?${params.toString()}`)
  }

  useEffect(() => {
    setTabChoice(null)
    setInternalTranslation('')
    setAdvancedOpen(false)
  }, [selectedTicket?.id])

  // Deep link: ?focus=forward opens advanced + scrolls to professional picker
  useEffect(() => {
    if (!selectedTicket?.id || typeof window === 'undefined') return
    const focus = new URLSearchParams(window.location.search).get('focus')
    if (focus === 'assign') {
      setTabChoice({ ticketId: selectedTicket.id, tab: 'details' })
      return
    }
    if (focus !== 'forward' && focus !== 'midrag') return
    setTabChoice({ ticketId: selectedTicket.id, tab: 'details' })
    setAdvancedOpen(true)
    const t = window.setTimeout(() => {
      const el = document.getElementById(
        focus === 'midrag' ? 'ticket-midrag-block' : 'ticket-forward-professional'
      )
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 320)
    return () => window.clearTimeout(t)
  }, [selectedTicket?.id])

  const storedReporterName = reporterName || selectedTicket?.reporter_name
  const reporterClientId = _tenantClientId || selectedTicket?.client_id || tenantFromSession.data || null

  useEffect(() => {
    const known = savedResidentDisplayName(storedReporterName)
    setLookedUpName(known)
    const phone = selectedTicket?.reporter_phone?.trim() || ''
    if (!selectedTicket || !phone || known || !reporterClientId) return

    let cancelled = false
    const normalized = normalizeReporterPhone(phone)
    void supabase
      .from('residents')
      .select('full_name, project_id')
      .eq('client_id', reporterClientId)
      .eq('normalized_phone', normalized)
      .is('deleted_at', null)
      .limit(8)
      .then(({ data }) => {
        if (cancelled) return
        const rows = (data || []) as { full_name: string; project_id: string | null }[]
        const named = rows.filter((row) => savedResidentDisplayName(row.full_name))
        const match =
          named.find((row) => selectedTicket.project_id && row.project_id === selectedTicket.project_id) ||
          named[0]
        setLookedUpName(match ? savedResidentDisplayName(match.full_name) : null)
      })

    return () => {
      cancelled = true
    }
  }, [
    selectedTicket?.id,
    selectedTicket?.reporter_phone,
    selectedTicket?.project_id,
    storedReporterName,
    reporterClientId,
  ])

  const reporterLabel = selectedTicket
    ? formatReporterNameAndPhone(lookedUpName || storedReporterName, selectedTicket.reporter_phone)
    : ''

  const translation = descriptionTranslation || internalTranslation
  const showRecover =
    !!selectedTicket?.reporter_phone && selectedTicket.status !== 'CLOSED' && !!onRecoverMedia
  const hasAttachments = selectedTicketAttachments.length > 0

  async function translateDescriptionInternal() {
    if (onTranslateDescription) {
      await onTranslateDescription()
      return
    }
    const text = descriptionReadOnly ? selectedTicket?.description : draftDescription
    if (!text?.trim()) return
    setInternalTranslation('')
    try {
      const res = await fetchWithTimeout('/api/translate-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const json = (await res.json()) as { translation?: string; error?: string }
      if (!res.ok) throw new Error(json.error || 'תרגום נכשל')
      setInternalTranslation(json.translation || '')
    } catch {
      setInternalTranslation('')
    }
  }

  function formatLogTitle(actionType: string) {
    switch (actionType) {
      case 'TICKET_CREATED':
        return 'תקלה נוצרה'
      case 'USER_MESSAGE':
        return 'הודעת משתמש'
      case 'ASSIGNED_TO_WORKER':
        return 'שויך לעובד'
      case 'FORWARDED_TO_PROFESSIONAL':
        return 'הועבר לאיש מקצוע'
      case 'TICKET_CLOSED':
        return 'תקלה נסגרה'
      case 'AUTO_ASSIGNED':
        return 'שיוך אוטומטי'
      case 'RESIDENT_STATUS_NOTIFY':
        return 'נשלח לדייר'
      default:
        return actionType
    }
  }

  const hasAdvancedActions = !!(
    onLoadMergeCandidates ||
    onTicketForwarded ||
    onPriorityChange ||
    onDelete ||
    onCancel
  )

  const mobileComfort = isMobile ? styles.mobileComfort : undefined
  const isOpenTicket = !!selectedTicket && selectedTicket.status !== 'CLOSED'

  const footerActions = selectedTicket ? (
    <div style={styles.drawerActions}>
      <Button
        variant="primary"
        size={isMobile ? 'lg' : 'md'}
        onClick={onSave}
        loading={savingTicket}
        style={styles.saveButton}
      >
        שמירה
      </Button>
      {isOpenTicket && (
        <Button
          variant="secondary"
          size={isMobile ? 'lg' : 'md'}
          onClick={onCloseTicket}
          style={styles.closeTicketButton}
        >
          סגירת תקלה
        </Button>
      )}
    </div>
  ) : null

  const drawerTitle = selectedTicket ? `תקלה #${selectedTicket.ticket_number}` : ''
  const ticketAgeLabel = selectedTicket?.created_at
    ? (() => {
        const ms = Date.now() - new Date(selectedTicket.created_at).getTime()
        const h = Math.floor(ms / 3_600_000)
        if (h < 1) return 'לפני פחות משעה'
        if (h < 48) return `לפני ${h} שע׳`
        return `לפני ${Math.floor(h / 24)} ימים`
      })()
    : null
  const drawerSubtitle = [selectedTicket?.project_name, ticketAgeLabel].filter(Boolean).join(' · ')

  const priority = (onPriorityChange ? draftPriority : selectedTicket?.priority) || selectedTicket?.priority || ''
  const priorityLabel = PRIORITY_OPTIONS.find((o) => o.value === priority)?.label
  const descriptionText = (descriptionReadOnly ? selectedTicket?.description : draftDescription) || ''
  const needsTranslation = contentNeedsTranslation(descriptionText, readClientLocale())
  const assignedName = draftWorkerId ? workersMap[draftWorkerId] : ''

  const badges = selectedTicket ? (
    <>
      <StatusBadge status={draftStatus || selectedTicket.status} size="sm" />
      {priorityLabel && priority !== 'LOW' ? (
        <span style={styles.priorityChip}>
          <PriorityDot priority={priority} />
          עדיפות {priorityLabel}
        </span>
      ) : null}
    </>
  ) : null

  const tabs: { id: Tab; label: string }[] = [
    ...(isMobile && hasChat ? [{ id: 'whatsapp' as const, label: 'וואטסאפ' }] : []),
    {
      id: 'details' as const,
      label: `פרטים${hasAttachments ? ` · ${selectedTicketAttachments.length}` : ''}`,
    },
    {
      id: 'activity' as const,
      label: `פעילות${ticketLogs.length > 0 ? ` · ${ticketLogs.length}` : ''}`,
    },
  ]

  const tabBar = (
    <div style={styles.tabBar} role="tablist" aria-label="פרטי תקלה">
      {tabs.map((tab) => {
        const active = activeTab === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => setActiveTab(tab.id)}
            style={{
              ...styles.tab,
              ...(active ? styles.tabActive : null),
              ...(active && tab.id === 'whatsapp' ? styles.tabWhatsAppActive : null),
            }}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )

  const chatPane =
    selectedTicket && hasChat ? (
      <TicketWhatsAppThread
        key={selectedTicket.id}
        reporterPhone={selectedTicket.reporter_phone || ''}
        reporterName={lookedUpName || savedResidentDisplayName(storedReporterName)}
        ticketId={selectedTicket.id}
        attachments={selectedTicketAttachments}
        recoveringMedia={recoveringMedia}
        onRecoverMedia={onRecoverMedia}
      />
    ) : null

  const detailsPane = selectedTicket ? (
    <div style={styles.drawerContent}>
      <section style={styles.drawerSection}>
        <div style={styles.sectionHead}>
          <div style={styles.drawerLabel}>תיאור התקלה</div>
          {needsTranslation ? (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              loading={translating}
              onClick={() => void translateDescriptionInternal()}
              style={styles.linkButton}
            >
              תרגם לשפה שלי
            </Button>
          ) : null}
        </div>
        {descriptionReadOnly ? (
          <p style={styles.descriptionText} translate="no" dir="auto">{selectedTicket.description || '—'}</p>
        ) : (
          <textarea
            value={draftDescription}
            onChange={(e) => onDescriptionChange(e.target.value)}
            aria-label="תיאור התקלה"
            style={styles.drawerTextarea}
            rows={3}
          />
        )}
        {translation ? (
          <div style={styles.translationBox}>
            <div style={styles.translationLabel}>תרגום</div>
            <span translate="no">{translation}</span>
          </div>
        ) : null}
      </section>

      {(loadingAttachments || hasAttachments) && (
        <section style={styles.drawerSection}>
          <div style={styles.drawerLabel}>
            תמונות וקבצים
            {hasAttachments ? ` (${selectedTicketAttachments.length})` : ''}
          </div>
          {loadingAttachments ? (
            <p style={styles.loadingState}>טוען קבצים…</p>
          ) : (
            <div style={styles.attachmentGrid}>
              {selectedTicketAttachments.map((attachment) => (
                <button
                  key={attachment.id}
                  type="button"
                  aria-label={attachment.file_name || 'קובץ מצורף'}
                  onClick={() => {
                    const mime = attachment.mime_type || ''
                    if (mime.startsWith('image/')) {
                      onSelectImage(getImageUrl(attachment), 'image')
                    } else if (mime.startsWith('video/')) {
                      onSelectImage(getImageUrl(attachment), 'video')
                    }
                  }}
                  style={styles.attachmentThumb}
                >
                  <TicketAttachmentThumb
                    mimeType={attachment.mime_type || ''}
                    url={getImageUrl(attachment)}
                    fileName={attachment.file_name || ''}
                    imageStyle={styles.attachmentImg}
                    videoStyle={styles.attachmentVideo}
                    fileStyle={styles.attachmentFile}
                  />
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section style={styles.handlingCard}>
        <label style={styles.field}>
          <span style={styles.drawerLabel}>עובד מטפל</span>
          <Select
            value={draftWorkerId}
            onChange={onWorkerChange}
            placeholder="לא משויך"
            options={Object.entries(workersMap).map(([id, name]) => ({ value: id, label: name }))}
            style={{ ...styles.drawerSelect, ...mobileComfort }}
          />
        </label>
        {isOpenTicket ? (
          <SuggestWorkerAssignButton
            ticketId={selectedTicket.id}
            assignedWorkerId={draftWorkerId || selectedTicket.assigned_worker_id}
            ticketCreatedAt={selectedTicket.created_at}
            onAssigned={(workerId) => onWorkerChange(workerId)}
          />
        ) : null}
        <label style={styles.field}>
          <span style={styles.drawerLabel}>סטטוס</span>
          <Select
            value={draftStatus}
            onChange={onStatusChange}
            options={TICKET_STATUSES.map((status) => ({
              value: status,
              label: ticketStatusLabelHe(status),
            }))}
            style={{ ...styles.drawerSelect, ...mobileComfort }}
          />
        </label>
      </section>

      <dl style={styles.metaList}>
        <div style={styles.metaRow}>
          <dt style={styles.drawerLabel}>מדווח</dt>
          <dd style={styles.drawerValue}>
            {selectedTicket.reporter_phone ? (
              <a href={`tel:${selectedTicket.reporter_phone}`} style={styles.phoneLink}>
                {reporterLabel || selectedTicket.reporter_phone}
              </a>
            ) : (
              reporterLabel || '—'
            )}
          </dd>
        </div>
        <div style={styles.metaRow}>
          <dt style={styles.drawerLabel}>נפתחה</dt>
          <dd style={styles.drawerValue}>
            {selectedTicket.created_at
              ? new Date(selectedTicket.created_at).toLocaleDateString(uiIntlLocale(), {
                  day: 'numeric',
                  month: 'long',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '—'}
          </dd>
        </div>
      </dl>

      {(hasAdvancedActions || isOpenTicket || ticketLogs.length > 0 || drawerLoading) && (
        <section style={styles.moreSection}>
          <button
            type="button"
            style={styles.moreToggle}
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            <span>פעולות נוספות</span>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
              style={{ transform: advancedOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {advancedOpen ? (
            <div style={styles.moreBody}>
            {onPriorityChange && (
              <label style={styles.field}>
                <span style={styles.drawerLabel}>עדיפות</span>
                <Select
                  value={draftPriority}
                  onChange={onPriorityChange}
                  options={PRIORITY_OPTIONS}
                  style={styles.drawerSelect}
                />
              </label>
            )}

            <div style={styles.secondaryActions}>
              {isOpenTicket && (
                <Button variant="secondary" size="sm" type="button" onClick={goCreateMaintenanceTask} style={styles.secondaryAction}>
                  יצירת משימת אחזקה
                </Button>
              )}
              {!needsTranslation && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  loading={translating}
                  onClick={() => void translateDescriptionInternal()}
                  style={styles.secondaryAction}
                >
                  תרגם לשפה שלי
                </Button>
              )}
              {showRecover && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  loading={recoveringMedia}
                  onClick={() => void onRecoverMedia?.()}
                  style={styles.secondaryAction}
                >
                  שחזר תמונה/וידאו מ-WhatsApp
                </Button>
              )}
            </div>

            {onLoadMergeCandidates && isOpenTicket && (
              <div style={styles.drawerSection}>
                <div style={styles.drawerLabel}>מיזוג תקלות</div>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  loading={mergeLoading}
                  onClick={() => void onLoadMergeCandidates()}
                  style={{ width: '100%' }}
                >
                  טען תקלות פתוחות מאותו בניין
                </Button>
                {mergeCandidates.length > 0 && (
                  <div style={styles.mergeList}>
                    {mergeCandidates.map((c) => (
                      <div key={c.id} style={styles.mergeRow}>
                        <span style={styles.mergeText}>
                          #{c.ticket_number} — {(c.description || '').slice(0, 60)}
                          {(c.description?.length || 0) > 60 ? '…' : ''}
                        </span>
                        <Button
                          variant="primary"
                          size="sm"
                          type="button"
                          loading={savingTicket}
                          onClick={() => void onMerge?.(c.id)}
                        >
                          מזג לכאן
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <EntityRecommendations entityType="ticket" entityId={selectedTicket.id} />

            {onTicketForwarded && (
              <>
                <ForwardToProfessionalBlock
                  ticketId={selectedTicket.id}
                  professionals={professionals}
                  onForwarded={onTicketForwarded}
                />
                {uiCountry() === 'IL' ? (
                  <div id="ticket-midrag-block">
                    <TicketMidragBlock ticketId={selectedTicket.id} isMobile={isMobile} />
                  </div>
                ) : null}
              </>
            )}

            {(onCancel || onDelete) && (
              <div style={styles.advancedDanger}>
                {onCancel && (
                  <Button variant="secondary" onClick={onCancel} style={{ width: '100%' }}>
                    ביטול
                  </Button>
                )}
                {onDelete && (
                  <Button
                    variant="danger"
                    onClick={() => void onDelete()}
                    loading={deletingTicket}
                    style={{ width: '100%' }}
                  >
                    מחק תקלה
                  </Button>
                )}
              </div>
            )}
            </div>
          ) : null}
        </section>
      )}
    </div>
  ) : null

  const activityPane = (
    <div style={styles.drawerSection}>
      <div style={styles.drawerLabel}>היסטוריית פעולות</div>
      {drawerLoading ? (
        <div style={styles.loadingState}>טוען...</div>
      ) : ticketLogs.length === 0 ? (
        <div style={styles.emptyLogs}>אין פעילות עדיין</div>
      ) : (
        <div style={styles.logsList}>
          {ticketLogs.map((log) => (
            <div key={log.id} style={styles.logItem}>
              <span style={styles.logDot} aria-hidden />
              <div style={styles.logHeader}>
                <span style={styles.logAction}>{formatLogTitle(log.action_type)}</span>
                <span style={styles.logTime}>
                  {new Date(log.created_at).toLocaleDateString(uiIntlLocale(), {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              {log.notes && <div style={styles.logNotes}>{log.notes}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )

  // Details stay mounted so the worker suggestion is loaded once and ready on tab switch.
  const sidePanes = (
    <>
      <div
        style={{ ...styles.scrollPane, display: activeTab === 'details' ? 'block' : 'none' }}
        role="tabpanel"
      >
        {detailsPane}
      </div>
      {activeTab === 'activity' ? (
        <div style={styles.scrollPane} role="tabpanel">
          {activityPane}
        </div>
      ) : null}
    </>
  )

  if (isMobile) {
    return (
      <TicketDetailMobileShell
        open={!!selectedTicket}
        onClose={onClose}
        title={drawerTitle}
        subtitle={drawerSubtitle}
        badges={badges}
        footer={activeTab === 'details' ? footerActions : undefined}
        keyboardFrame={keyboardFrame}
      >
        {selectedTicket ? (
          <>
            {tabBar}
            {hasChat ? (
              // Keep the chat mounted so a half-written reply survives a look at the details.
              <div style={{ ...styles.chatColumn, display: activeTab === 'whatsapp' ? 'flex' : 'none' }}>
                {!keyboardFrame && descriptionText ? (
                  <button type="button" style={styles.summaryStrip} onClick={() => setActiveTab('details')}>
                    <span style={styles.summaryText}>{descriptionText}</span>
                    {assignedName || isOpenTicket ? (
                      <span style={assignedName ? styles.summaryMeta : styles.summaryAssign}>
                        {assignedName || 'שיוך עובד'}
                      </span>
                    ) : null}
                  </button>
                ) : null}
                {chatPane}
              </div>
            ) : null}
            {sidePanes}
          </>
        ) : null}
      </TicketDetailMobileShell>
    )
  }

  return (
    <TicketDetailMobileShell
      open={!!selectedTicket}
      onClose={onClose}
      title={drawerTitle}
      subtitle={drawerSubtitle}
      badges={badges}
      wide
      compact={!hasChat}
    >
      {selectedTicket ? (
        <div style={hasChat ? styles.workspace : styles.workspaceSingle}>
          {hasChat ? <div style={styles.chatColumn}>{chatPane}</div> : null}
          <aside
            style={hasChat ? styles.sidePane : { ...styles.sidePane, borderInlineStart: 'none' }}
            aria-label="פרטי התקלה"
          >
            {tabBar}
            {sidePanes}
            {activeTab === 'details' ? <div style={styles.sideFooter}>{footerActions}</div> : null}
          </aside>
        </div>
      ) : null}
    </TicketDetailMobileShell>
  )
}

function TicketMidragBlock({ ticketId, isMobile }: { ticketId: string; isMobile: boolean }) {
  const [ctx, setCtx] = useState<MidragTicketContext | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/recommendations/midrag-context?ticket_id=${encodeURIComponent(ticketId)}`
        )
        if (!res.ok || cancelled) return
        const body = (await res.json()) as {
          initial_sector_id?: number | null
          initial_city_id?: number | null
          initial_area_name?: string | null
          suggestion_note?: string | null
        }
        if (cancelled) return
        setCtx({
          ticketId,
          initialSectorId: body.initial_sector_id ?? null,
          initialCityId: body.initial_city_id ?? null,
          initialAreaName: body.initial_area_name ?? null,
          suggestionNote: body.suggestion_note ?? null,
        })
      } catch {
        if (!cancelled) setCtx({ ticketId })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ticketId])

  return (
    <div style={{ marginTop: 12 }}>
      <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(true)}>
        חיפוש איש מקצוע במידרג
      </Button>
      {open ? (
        <div style={{ marginTop: 10 }}>
          <MidragSearchPanel
            isMobile={isMobile}
            drawerOpen={isMobile ? open : undefined}
            onDrawerOpenChange={isMobile ? setOpen : undefined}
            ticketContext={ctx}
          />
          {!isMobile ? (
            <Button variant="ghost" size="sm" type="button" onClick={() => setOpen(false)} style={{ marginTop: 8 }}>
              סגור חיפוש
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

const styles: Record<string, CSSProperties> = {
  workspace: {
    flex: 1,
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) clamp(320px, 36%, 400px)',
    gridTemplateRows: 'minmax(0, 1fr)',
  },
  chatColumn: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  sidePane: {
    minHeight: 0,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    borderInlineStart: `1px solid ${theme.colors.border}`,
    background: theme.colors.surfaceElevated,
  },
  sideFooter: {
    flexShrink: 0,
    padding: '12px 16px',
    borderTop: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
  },
  scrollPane: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    WebkitOverflowScrolling: 'touch',
    padding: 16,
  },
  tabBar: {
    display: 'flex',
    flexShrink: 0,
    padding: '0 8px',
    borderBottom: `1px solid ${theme.colors.border}`,
    background: theme.colors.surfaceElevated,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    padding: '8px 6px',
    borderWidth: '0 0 2px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    marginBottom: -1,
    background: 'transparent',
    color: theme.colors.textMuted,
    fontFamily: 'inherit',
    fontSize: 14,
    fontWeight: 500,
    cursor: 'pointer',
  },
  tabActive: {
    color: theme.colors.primary,
    borderColor: theme.colors.primary,
    fontWeight: 700,
  },
  tabWhatsAppActive: {
    color: '#008069',
    borderColor: '#00a884',
  },
  priorityChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    fontWeight: 600,
    color: theme.colors.textSecondary,
  },
  summaryStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexShrink: 0,
    width: '100%',
    padding: '9px 14px',
    border: 'none',
    borderBottom: `1px solid ${theme.colors.border}`,
    background: theme.colors.background,
    fontFamily: 'inherit',
    textAlign: 'right',
    cursor: 'pointer',
  },
  summaryText: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    color: theme.colors.textPrimary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  summaryMeta: {
    flexShrink: 0,
    maxWidth: '40%',
    fontSize: 12,
    fontWeight: 600,
    color: theme.colors.textSecondary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  summaryAssign: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: 700,
    color: theme.colors.primary,
  },
  workspaceSingle: {
    flex: 1,
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
    gridTemplateRows: 'minmax(0, 1fr)',
  },
  drawerContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
  },
  drawerSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  sectionHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  linkButton: {
    height: 'auto',
    minHeight: 0,
    padding: '2px 4px',
    color: theme.colors.primary,
  },
  drawerLabel: {
    fontSize: 12,
    fontWeight: 600,
    color: theme.colors.textMuted,
  },
  drawerValue: {
    margin: 0,
    fontSize: 14,
    color: theme.colors.textPrimary,
    textAlign: 'left',
  },
  descriptionText: {
    margin: 0,
    fontSize: 16,
    fontWeight: 500,
    color: theme.colors.textPrimary,
    lineHeight: 1.5,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  handlingCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    padding: 14,
    borderRadius: theme.radius.lg,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.background,
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  metaList: {
    margin: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  metaRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  phoneLink: {
    fontSize: 14,
    color: theme.colors.primary,
    textDecoration: 'none',
    fontWeight: 500,
  },
  drawerSelect: {
    width: '100%',
    minWidth: 0,
    maxWidth: '100%',
    fontSize: 16,
    padding: '8px 14px 8px 38px',
    background: `${theme.colors.surfaceElevated} url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6 9 12 15 18 9'%3e%3c/polyline%3e%3c/svg%3e") no-repeat left 12px center / 16px`,
  },
  drawerTextarea: {
    width: '100%',
    maxWidth: '100%',
    boxSizing: 'border-box',
    background: theme.colors.surfaceElevated,
    border: `1px solid ${theme.colors.inputBorder}`,
    borderRadius: theme.radius.md,
    padding: '10px 12px',
    fontSize: 16,
    fontFamily: 'inherit',
    color: theme.colors.textPrimary,
    outline: 'none',
    resize: 'vertical',
    minHeight: 84,
    lineHeight: 1.5,
  },
  drawerActions: {
    display: 'flex',
    gap: 8,
  },
  saveButton: {
    flex: 1,
    minWidth: 0,
  },
  closeTicketButton: {
    flexShrink: 0,
    color: theme.colors.error,
  },
  mobileComfort: {
    minHeight: 48,
    height: 48,
  },
  moreSection: {
    borderTop: `1px solid ${theme.colors.border}`,
  },
  moreToggle: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    minHeight: 44,
    padding: '10px 0',
    border: 'none',
    background: 'transparent',
    color: theme.colors.textSecondary,
    fontFamily: 'inherit',
    fontSize: 14,
    fontWeight: 600,
    cursor: 'pointer',
  },
  moreBody: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    paddingTop: 4,
  },
  secondaryActions: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  secondaryAction: {
    width: '100%',
  },
  advancedDanger: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    paddingTop: 10,
    borderTop: `1px solid ${theme.colors.border}`,
  },
  attachmentGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))',
    gap: 8,
  },
  attachmentThumb: {
    width: '100%',
    aspectRatio: '1',
    borderRadius: theme.radius.md,
    overflow: 'hidden',
    background: theme.colors.surfaceElevated,
    border: `1px solid ${theme.colors.border}`,
    cursor: 'pointer',
    padding: 0,
  },
  attachmentImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  attachmentVideo: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
    background: '#000',
  },
  attachmentFile: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    fontSize: 11,
    color: theme.colors.textMuted,
    padding: 8,
    textAlign: 'center',
    wordBreak: 'break-word',
  },
  mergeList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  mergeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    padding: '10px 12px',
    background: theme.colors.muted,
    borderRadius: theme.radius.md,
  },
  mergeText: {
    fontSize: 14,
    flex: 1,
  },
  emptyLogs: {
    fontSize: 13,
    color: theme.colors.textMuted,
    padding: '8px 0',
  },
  logsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    marginInlineStart: 4,
    paddingInlineStart: 16,
    borderInlineStart: `2px solid ${theme.colors.border}`,
  },
  logItem: {
    position: 'relative',
  },
  logDot: {
    position: 'absolute',
    insetInlineStart: -22,
    top: 5,
    width: 10,
    height: 10,
    borderRadius: '50%',
    background: theme.colors.primary,
    boxShadow: `0 0 0 3px ${theme.colors.surfaceElevated}`,
  },
  logHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 8,
  },
  logAction: {
    fontSize: 14,
    fontWeight: 600,
    color: theme.colors.textPrimary,
  },
  logTime: {
    fontSize: 12,
    color: theme.colors.textMuted,
    whiteSpace: 'nowrap',
  },
  logNotes: {
    marginTop: 4,
    fontSize: 13,
    color: theme.colors.textSecondary,
    lineHeight: 1.45,
    overflowWrap: 'anywhere',
  },
  loadingState: {
    fontSize: 13,
    color: theme.colors.textMuted,
    padding: '8px 0',
    margin: 0,
  },
  translationBox: {
    padding: '10px 12px',
    borderRadius: theme.radius.md,
    background: theme.colors.muted,
    borderInlineStart: `3px solid ${theme.colors.primary}`,
    fontSize: 14,
    color: theme.colors.textPrimary,
    lineHeight: 1.5,
  },
  translationLabel: {
    fontSize: 12,
    fontWeight: 600,
    color: theme.colors.textMuted,
    marginBottom: 4,
  },
}
