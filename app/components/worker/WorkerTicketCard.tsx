'use client'
import { uiIntlLocale } from '@/lib/i18n/runtime'

import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button, PriorityDot, StatusBadge, theme } from '../ui'
import { isTicketStatus, ticketStatusLabelHe, type TicketStatus } from '@/lib/tickets/ticket-status'
import { formatRelativeTimeHe } from '@/lib/relative-time-he'
import { telHref, wazeHref } from '@/lib/contact-links'
import { toast } from '@/lib/errors/error-handler'
import { formatReporterNameAndPhone } from '@/lib/reporter/reporter-display'

export type WorkerTicketCardTicket = {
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

export type WorkerAttachment = {
  id: string
  file_name: string
  public_url: string | null
  mime_type: string | null
  attachment_type?: string | null
}

type WorkerTicketCardProps = {
  ticket: WorkerTicketCardTicket
  colors?: typeof theme.colors
  isActive: boolean
  onActivate: () => void
  busyKey: string | null
  expandedChat: boolean
  translation: string | null
  translating: boolean
  onTranslate: () => void
  onStatusChange: (status: TicketStatus) => void
  onToggleChat: () => void
  chatSlot?: ReactNode
  expandedWa?: boolean
  onToggleWa?: () => void
  waSlot?: ReactNode
  attachments?: WorkerAttachment[]
  attachmentsLoading?: boolean
  onUploadPhoto?: (file: File) => void
  uploadingPhoto?: boolean
  showAttendanceHint?: boolean
  canMarkEscort?: boolean
  onEscort?: (note: string, file: File | null) => void
  escortBusy?: boolean
  automationSlot?: ReactNode
}

const QUICK_STATUSES: { value: TicketStatus; label: string; tone: 'primary' | 'muted' | 'success' }[] = [
  { value: 'IN_PROGRESS', label: 'התחלתי לטפל', tone: 'primary' },
  { value: 'WAITING_PARTS', label: 'ממתין לחלקים', tone: 'muted' },
  { value: 'CLOSED', label: 'סגור תקלה', tone: 'success' },
]

const MORE_STATUSES: { value: TicketStatus; label: string }[] = [
  { value: 'SITE_TOUR', label: 'סיור באתר' },
  { value: 'PROFESSIONAL_ESCORT', label: 'ליווי איש מקצוע' },
]

function locationLine(ticket: WorkerTicketCardTicket): string {
  const parts: string[] = []
  if (ticket.project_name) parts.push(ticket.project_name)
  if (ticket.building_number) parts.push(`בניין ${ticket.building_number}`)
  return parts.join(' · ')
}

function priorityLabel(priority: string): string {
  if (priority === 'URGENT') return 'דחופה'
  if (priority === 'HIGH') return 'גבוהה'
  if (priority === 'LOW') return 'נמוכה'
  return 'רגילה'
}

export function WorkerTicketCard({
  ticket,
  colors = theme.colors,
  isActive,
  onActivate,
  busyKey,
  expandedChat,
  translation,
  translating,
  onTranslate,
  onStatusChange,
  onToggleChat,
  chatSlot,
  expandedWa = false,
  onToggleWa,
  waSlot,
  attachments = [],
  attachmentsLoading = false,
  onUploadPhoto,
  uploadingPhoto = false,
  showAttendanceHint = false,
  canMarkEscort = false,
  onEscort,
  escortBusy = false,
  automationSlot,
}: WorkerTicketCardProps) {
  const [descOpen, setDescOpen] = useState(false)
  const [moreStatusOpen, setMoreStatusOpen] = useState(false)
  const [escortOpen, setEscortOpen] = useState(false)
  const [escortNote, setEscortNote] = useState('')
  const [escortFile, setEscortFile] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const escortFileRef = useRef<HTMLInputElement>(null)
  const desc = ticket.description?.trim() || '—'
  const longDesc = desc.length > 120
  const priority = ticket.priority || 'MEDIUM'
  const relativeWhen = formatRelativeTimeHe(ticket.created_at)
  const loc = locationLine(ticket)
  const tel = telHref(ticket.reporter_phone)
  const reporterLabel = formatReporterNameAndPhone(ticket.reporter_name, ticket.reporter_phone)
  const waze = wazeHref(ticket.project_address)
  const hasResidentPhone = !!ticket.reporter_phone && !!onToggleWa
  const showQuickActions = !!(tel || waze || hasResidentPhone)
  const mediaAttachments = attachments.filter(
    (a) => (a.mime_type?.startsWith('image/') || a.mime_type?.startsWith('video/')) && a.public_url
  )
  const completionPhotos = mediaAttachments.filter((a) => a.attachment_type === 'worker_completion')
  const otherMedia = mediaAttachments.filter((a) => a.attachment_type !== 'worker_completion')
  const statusBusy = !!busyKey?.startsWith(`${ticket.id}:`)
  const showMoreStatus =
    moreStatusOpen ||
    (isTicketStatus(ticket.status) && MORE_STATUSES.some((s) => s.value === ticket.status))

  async function copyTicketNumber() {
    try {
      await navigator.clipboard.writeText(String(ticket.ticket_number))
      toast.success('מספר תקלה הועתק')
    } catch {
      toast.error('העתקה נכשלה')
    }
  }

  if (!isActive && !expandedWa && !expandedChat) {
    return (
      <button
        type="button"
        className="lg-glass worker-card-expand worker-ticket-card"
        style={styles.compact(colors, priority)}
        onClick={onActivate}
        aria-expanded={false}
        aria-label={`פתיחת תקלה מספר ${ticket.ticket_number}, ${ticketStatusLabelHe(ticket.status)}, עדיפות ${priorityLabel(priority)}${loc ? `, ${loc}` : ''}`}
      >
        <span className="worker-ticket-card__top">
          <span className="worker-ticket-card__identity">
            <span className="worker-ticket-card__number" style={{ color: colors.primary }}>
              #{ticket.ticket_number}
            </span>
            <StatusBadge status={ticket.status} size="sm" />
          </span>
          <span className="worker-ticket-card__meta" style={{ color: colors.textMuted }}>
            <span>{relativeWhen}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </span>
        </span>
        {loc ? (
          <span className="worker-ticket-card__location" style={{ color: colors.textMuted }} title={loc}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
              <circle cx="12" cy="10" r="2.5" />
            </svg>
            <span>{loc}</span>
          </span>
        ) : null}
        <span className="worker-ticket-card__description" style={{ color: colors.textPrimary }}>
          {desc}
        </span>
        <span className="worker-ticket-card__footer" style={{ borderColor: colors.border }}>
          <span className="worker-ticket-card__priority" style={{ color: colors.textSecondary }}>
            <PriorityDot priority={priority} />
            עדיפות {priorityLabel(priority)}
          </span>
          <span className="worker-ticket-card__open" style={{ color: colors.primary }}>
            פרטים ועדכון
          </span>
        </span>
      </button>
    )
  }

  return (
    <article className="lg-glass worker-card-expand" style={styles.card(colors, priority)}>
      <button
        type="button"
        style={styles.collapseHeader(colors)}
        onClick={onActivate}
        aria-expanded={true}
        aria-label={`צמצום פרטי תקלה ${ticket.ticket_number}`}
      >
        <span style={styles.compactRow}>
          <span style={styles.num(colors)}>#{ticket.ticket_number}</span>
          <StatusBadge status={ticket.status} size="sm" />
          <span style={styles.when(colors)} title={new Date(ticket.created_at).toLocaleString(uiIntlLocale())}>
            {relativeWhen}
          </span>
          <span style={styles.collapseHint(colors)}>צמצום</span>
        </span>
        {loc ? <span style={styles.compactLoc(colors)}>{loc}</span> : null}
        {showAttendanceHint && loc ? (
          <span style={styles.attendanceHint(colors)}>כניסה ויציאה מהמשמרת — הצמידו את הטלפון למדבקת NFC בבניין</span>
        ) : null}
      </button>

      <div style={styles.expandedBody}>
        {reporterLabel ? <div style={styles.reporter(colors)}>דיווח: {reporterLabel}</div> : null}

        <p style={descOpen ? styles.descOpen(colors) : styles.descClamp(colors)} translate="no">{desc}</p>

        <div style={styles.toolRow}>
          {longDesc ? (
            <button type="button" style={styles.linkBtn(colors)} onClick={() => setDescOpen((v) => !v)}>
              {descOpen ? 'פחות' : 'קרא עוד'}
            </button>
          ) : null}
          {desc !== '—' ? (
            <button type="button" style={styles.linkBtn(colors)} onClick={onTranslate} disabled={translating}>
              {translating ? 'מתרגם…' : 'תרגם לשפה שלי'}
            </button>
          ) : null}
        </div>

        {translation ? (
          <div style={styles.translationBox(colors)}>
            <div style={styles.translationLabel(colors)}>תרגום</div>
            <p style={styles.translationText(colors)} translate="no">{translation}</p>
          </div>
        ) : null}

        {showQuickActions ? (
          <div style={styles.section(colors)}>
            <div style={styles.sectionTitle(colors)}>מה לעשות?</div>
            <div
              style={
                tel && waze && hasResidentPhone
                  ? styles.quickActionsThree
                  : styles.quickActionsRow
              }
            >
              {tel ? (
                <a href={tel} className="lg-glass" style={styles.quickBtn(colors, 'call')}>
                  <span style={styles.quickBtnIcon} aria-hidden>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.81.36 1.6.7 2.34a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.74.34 1.53.57 2.34.7A2 2 0 0 1 22 16.92z" />
                    </svg>
                  </span>
                  <span>התקשר לדייר</span>
                </a>
              ) : null}
              {waze ? (
                <a
                  href={waze}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lg-glass"
                  style={styles.quickBtn(colors, 'waze')}
                >
                  <span style={styles.quickBtnIcon} aria-hidden>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 2a8 8 0 0 0-8 8c0 5.4 8 12 8 12s8-6.6 8-12a8 8 0 0 0-8-8Z" />
                      <circle cx="12" cy="10" r="2.5" />
                    </svg>
                  </span>
                  <span>ניווט Waze</span>
                </a>
              ) : null}
              {hasResidentPhone ? (
                <button
                  type="button"
                  onClick={onToggleWa}
                  className="lg-glass"
                  style={styles.quickBtn(colors, 'whatsapp', expandedWa)}
                >
                  <span style={styles.quickBtnIcon} aria-hidden>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                  </span>
                  <span>WhatsApp לדייר</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {expandedWa && waSlot ? <div style={styles.threadWrap(colors)}>{waSlot}</div> : null}

        <div style={styles.section(colors)}>
          <div style={styles.sectionTitle(colors)}>מה הסטטוס?</div>
          <div style={styles.statusGrid}>
            {QUICK_STATUSES.map((opt) => {
              const active = ticket.status === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={statusBusy}
                  onClick={() => onStatusChange(opt.value)}
                  className={opt.tone === 'primary' && !active ? 'lg-btn-primary' : active ? 'lg-nav-active' : 'lg-glass'}
                  style={styles.statusBtn(colors, opt.tone, active)}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            style={styles.moreStatusToggle(colors)}
            onClick={() => setMoreStatusOpen((v) => !v)}
          >
            {showMoreStatus ? '▼ אפשרויות נוספות' : '▶ אפשרויות נוספות'}
          </button>
          {showMoreStatus ? (
            <div style={styles.moreStatusRow}>
              {MORE_STATUSES.map((opt) => {
                const active = ticket.status === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={statusBusy}
                    onClick={() => onStatusChange(opt.value)}
                    style={styles.moreStatusBtn(colors, active)}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          ) : null}
          <div style={styles.currentStatus(colors)}>
            עכשיו: {ticketStatusLabelHe(ticket.status, { feminine: true })}
          </div>
        </div>

        {canMarkEscort && onEscort && ticket.status !== 'CLOSED' ? (
          <div style={styles.section(colors)}>
            <button
              type="button"
              style={styles.moreStatusToggle(colors)}
              onClick={() => setEscortOpen((v) => !v)}
            >
              {escortOpen ? '▼ ליווי בעל מקצוע' : '▶ ליווי בעל מקצוע'}
            </button>
            {escortOpen ? (
              <div style={{ marginTop: 8 }}>
                <p style={{ fontSize: 13, color: colors.textSecondary, margin: '0 0 8px' }}>
                  מסמנים ליווי בלי לסגור את התקלה. אפשר להוסיף הערה ותמונה.
                </p>
                <textarea
                  value={escortNote}
                  onChange={(e) => setEscortNote(e.target.value)}
                  placeholder='לדוגמה: החשמלאי הגיע, נדרש חלק נוסף'
                  rows={2}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    borderRadius: 10,
                    border: `1px solid ${colors.border}`,
                    padding: 10,
                    marginBottom: 8,
                    fontSize: 14,
                  }}
                />
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={escortBusy}
                    onClick={() => escortFileRef.current?.click()}
                  >
                    {escortFile ? escortFile.name.slice(0, 18) : 'צרף תמונה'}
                  </Button>
                  <input
                    ref={escortFileRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      setEscortFile(e.target.files?.[0] || null)
                      e.target.value = ''
                    }}
                  />
                  <Button
                    type="button"
                    disabled={escortBusy}
                    onClick={() => {
                      onEscort(escortNote, escortFile)
                      setEscortNote('')
                      setEscortFile(null)
                      setEscortOpen(false)
                    }}
                  >
                    {escortBusy ? 'שומר…' : 'סמן ליווי'}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {automationSlot}

        <div style={styles.officeRow}>
          <button
            type="button"
            onClick={onToggleChat}
            style={styles.officeLink(colors, expandedChat)}
          >
            {expandedChat ? '▲ סגור הודעה למשרד' : 'הודעה למשרד בלבד (הדייר לא רואה)'}
          </button>
        </div>

        {expandedChat && chatSlot ? <div style={styles.threadWrap(colors)}>{chatSlot}</div> : null}

        <div style={styles.attachSection}>
          <div style={styles.attachHead(colors)}>תמונה לדייר (לא חובה)</div>
          {attachmentsLoading ? (
            <p style={styles.attachMuted(colors)}>טוען…</p>
          ) : (
            <>
              {otherMedia.length > 0 ? (
                <div style={styles.gallery}>
                  {otherMedia.map((a) =>
                    a.mime_type?.startsWith('video/') ? (
                      <div key={a.id} style={styles.videoWrap}>
                        <video src={a.public_url || ''} controls preload="metadata" playsInline style={styles.videoThumb} />
                      </div>
                    ) : (
                      <a
                        key={a.id}
                        href={a.public_url || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={styles.thumbWrap}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={a.public_url || ''} alt={a.file_name} style={styles.thumb} />
                      </a>
                    )
                  )}
                </div>
              ) : null}
              {completionPhotos.length > 0 ? (
                <>
                  <p style={styles.attachReady(colors)}>תמונה שמורה — תישלח לדייר אם תסגרו את התקלה</p>
                  <div style={styles.gallery}>
                    {completionPhotos.map((a) => (
                      <a
                        key={a.id}
                        href={a.public_url || '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={styles.thumbWrap}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={a.public_url || ''} alt={a.file_name} style={styles.thumb} />
                      </a>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          )}
          {onUploadPhoto ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                capture="environment"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) onUploadPhoto(file)
                  e.target.value = ''
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                loading={uploadingPhoto}
                onClick={() => fileInputRef.current?.click()}
              >
                צלם לדייר (לא חובה)
              </Button>
              <p style={styles.attachHint(colors)}>אפשר לסגור את התקלה בלי תמונה — «סגור תקלה» למעלה</p>
            </>
          ) : null}
        </div>

        <button type="button" style={styles.numCopyBtn(colors)} onClick={() => void copyTicketNumber()}>
          העתק מספר תקלה #{ticket.ticket_number}
        </button>
      </div>
    </article>
  )
}

const priorityBorder: Record<string, string> = {
  URGENT: theme.colors.error,
  HIGH: theme.colors.warning,
  MEDIUM: theme.colors.primary,
  LOW: theme.colors.textMuted,
}

const styles = {
  compact: (c: typeof theme.colors, priority: string): CSSProperties => ({
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    width: '100%',
    boxSizing: 'border-box',
    textAlign: 'right',
    font: 'inherit',
    border: `1px solid ${c.border}`,
    borderInlineStart: `4px solid ${priorityBorder[priority] || c.border}`,
    cursor: 'pointer',
  }),
  compactRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    marginBottom: '4px',
  } as CSSProperties,
  compactLoc: (c: typeof theme.colors): CSSProperties => ({
    display: 'block',
    fontSize: '13px',
    fontWeight: 600,
    color: c.textMuted,
    marginBottom: '5px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }),
  attendanceHint: (c: typeof theme.colors): CSSProperties => ({
    display: 'block',
    fontSize: '11px',
    color: c.primary,
    marginBottom: '6px',
    fontWeight: 600,
  }),
  card: (c: typeof theme.colors, priority: string): CSSProperties => ({
    padding: 0,
    borderRadius: 18,
    border: `1px solid ${c.border}`,
    borderInlineStart: `4px solid ${priorityBorder[priority] || c.border}`,
    overflow: 'hidden',
  }),
  collapseHeader: (c: typeof theme.colors): CSSProperties => ({
    display: 'block',
    width: '100%',
    textAlign: 'right',
    padding: '12px 14px',
    border: 'none',
    borderBottom: `0.5px solid ${c.border}`,
    background: 'transparent',
    cursor: 'pointer',
  }),
  collapseHint: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '11px',
    color: c.textMuted,
    marginInlineStart: 'auto',
    fontWeight: 600,
  }),
  expandedBody: {
    padding: '12px 14px 14px',
  } as CSSProperties,
  num: (c: typeof theme.colors): CSSProperties => ({
    fontWeight: 700,
    color: c.primary,
    fontSize: '15px',
  }),
  numCopyBtn: (c: typeof theme.colors): CSSProperties => ({
    background: 'none',
    border: 'none',
    padding: '8px 0 0',
    fontSize: '12px',
    fontWeight: 600,
    color: c.textMuted,
    cursor: 'pointer',
    textAlign: 'center',
    width: '100%',
  }),
  when: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '11px',
    color: c.textMuted,
    marginInlineStart: 'auto',
  }),
  reporter: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '13px',
    fontWeight: 600,
    color: c.textPrimary,
    marginBottom: '8px',
  }),
  descClamp: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '15px',
    margin: '0 0 8px',
    lineHeight: 1.45,
    color: c.textPrimary,
    display: '-webkit-box',
    WebkitLineClamp: 3,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  }),
  descOpen: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '15px',
    margin: '0 0 8px',
    lineHeight: 1.45,
    color: c.textPrimary,
    whiteSpace: 'pre-wrap',
  }),
  toolRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flexWrap: 'wrap',
    marginBottom: '12px',
  } as CSSProperties,
  linkBtn: (c: typeof theme.colors): CSSProperties => ({
    background: 'none',
    border: 'none',
    padding: 0,
    fontSize: '13px',
    fontWeight: 600,
    color: c.primary,
    cursor: 'pointer',
  }),
  translationBox: (c: typeof theme.colors): CSSProperties => ({
    marginBottom: '12px',
    padding: '10px 12px',
    borderRadius: '10px',
    background: c.muted,
    maxHeight: '120px',
    overflowY: 'auto',
    WebkitOverflowScrolling: 'touch',
  }),
  translationLabel: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '11px',
    fontWeight: 700,
    color: c.textMuted,
    marginBottom: '4px',
  }),
  translationText: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '14px',
    margin: 0,
    lineHeight: 1.45,
    color: c.textPrimary,
  }),
  section: (c: typeof theme.colors): CSSProperties => ({
    marginBottom: '14px',
    paddingBottom: '14px',
    borderBottom: `1px solid ${c.border}`,
  }),
  sectionTitle: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '13px',
    fontWeight: 800,
    color: c.textPrimary,
    marginBottom: '10px',
  }),
  statusGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: '8px',
  } as CSSProperties,
  statusBtn: (
    c: typeof theme.colors,
    tone: 'primary' | 'muted' | 'success',
    active: boolean
  ): CSSProperties => {
    const palette =
      tone === 'success'
        ? { bg: c.successMuted, border: c.success, text: c.success }
        : tone === 'primary'
          ? { bg: c.primaryMuted, border: c.primary, text: c.primary }
          : { bg: c.muted, border: c.border, text: c.textSecondary }
    return {
      padding: '12px 8px',
      borderRadius: 14,
      border: active ? `1.5px solid ${palette.border}` : 'none',
      background: active ? palette.bg : 'transparent',
      color: active ? palette.text : tone === 'primary' ? '#fff' : c.textPrimary,
      fontSize: '13px',
      fontWeight: 700,
      cursor: 'pointer',
      lineHeight: 1.25,
      minHeight: '52px',
    }
  },
  moreStatusToggle: (c: typeof theme.colors): CSSProperties => ({
    marginTop: '8px',
    background: 'none',
    border: 'none',
    padding: '4px 0',
    fontSize: '12px',
    fontWeight: 600,
    color: c.textMuted,
    cursor: 'pointer',
    width: '100%',
    textAlign: 'right',
  }),
  moreStatusRow: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
    marginTop: '6px',
  } as CSSProperties,
  moreStatusBtn: (c: typeof theme.colors, active: boolean): CSSProperties => ({
    padding: '10px 14px',
    borderRadius: '10px',
    border: `1.5px solid ${active ? c.primary : c.border}`,
    background: active ? c.primaryMuted : c.muted,
    color: active ? c.primary : c.textSecondary,
    fontSize: '13px',
    fontWeight: 600,
    cursor: 'pointer',
  }),
  currentStatus: (c: typeof theme.colors): CSSProperties => ({
    marginTop: '8px',
    fontSize: '12px',
    color: c.textMuted,
  }),
  quickActionsThree: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: '8px',
  } as CSSProperties,
  quickActionsRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))',
    gap: '8px',
  } as CSSProperties,
  quickBtn: (
    c: typeof theme.colors,
    kind: 'call' | 'waze' | 'whatsapp',
    active = false
  ): CSSProperties => {
    const palette =
      kind === 'call'
        ? { border: c.success, bg: c.successMuted, text: c.success }
        : kind === 'whatsapp'
          ? { border: '#25D366', bg: active ? '#dcf8c6' : '#e8f8ee', text: '#128C7E' }
          : { border: c.primary, bg: c.primaryMuted, text: c.primary }
    return {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '6px',
      minHeight: '76px',
      padding: '10px 6px',
      borderRadius: 14,
      border: active ? `1.5px solid ${palette.border}` : 'none',
      background: 'transparent',
      color: palette.text,
      fontSize: '13px',
      fontWeight: 800,
      textDecoration: 'none',
      textAlign: 'center',
      lineHeight: 1.25,
      cursor: 'pointer',
    }
  },
  quickBtnIcon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: 1,
  } as CSSProperties,
  officeRow: {
    marginBottom: '12px',
  } as CSSProperties,
  officeLink: (c: typeof theme.colors, expanded: boolean): CSSProperties => ({
    background: 'none',
    border: 'none',
    padding: '6px 0',
    fontSize: '13px',
    fontWeight: 600,
    color: expanded ? c.primary : c.textMuted,
    cursor: 'pointer',
    textAlign: 'right',
    width: '100%',
    textDecoration: expanded ? 'none' : 'underline',
  }),
  threadWrap: (c: typeof theme.colors): CSSProperties => ({
    marginBottom: '14px',
    padding: '12px',
    borderRadius: '12px',
    background: c.muted,
    border: `1px solid ${c.border}`,
  }),
  attachSection: {
    marginBottom: '8px',
    paddingTop: '4px',
  } as CSSProperties,
  attachHead: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '13px',
    fontWeight: 700,
    color: c.textPrimary,
    marginBottom: '8px',
  }),
  attachMuted: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '13px',
    color: c.textMuted,
    margin: '0 0 8px',
  }),
  attachReady: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '12px',
    fontWeight: 600,
    color: c.success,
    margin: '0 0 8px',
  }),
  attachHint: (c: typeof theme.colors): CSSProperties => ({
    fontSize: '11px',
    color: c.textMuted,
    margin: '8px 0 0',
    lineHeight: 1.35,
  }),
  gallery: {
    display: 'flex',
    gap: '8px',
    flexWrap: 'wrap',
    marginBottom: '10px',
  } as CSSProperties,
  thumbWrap: {
    display: 'block',
    width: '80px',
    height: '80px',
    borderRadius: '10px',
    overflow: 'hidden',
    flexShrink: 0,
  } as CSSProperties,
  thumb: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  } as CSSProperties,
  videoWrap: {
    width: '128px',
    height: '80px',
    borderRadius: '10px',
    overflow: 'hidden',
    flexShrink: 0,
    background: '#000',
  } as CSSProperties,
  videoThumb: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  } as CSSProperties,
}
