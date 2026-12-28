'use client'

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '@/lib/supabase'
import { getIsMobileViewport } from '@/lib/shared/mobile-viewport'
import { useChatSheetScrollLock, useVisualViewportFrame } from '@/lib/hooks/use-visual-viewport-frame'
import { whatsappUiFetch, whatsappUiMutate } from '@/lib/whatsapp/whatsapp-ui-fetch'
import { toast } from '@/lib/errors/error-handler'
import { formatPhoneLocalIl } from '@/lib/sales-leads/phone'
import { Button, theme } from '../ui'
import {
  threadHasUnrecoveredMedia,
  unrecoveredMediaLabel,
  type TicketAttachmentSummary,
} from '@/lib/whatsapp/whatsapp-thread-media-status'

type Message = {
  id: string
  direction: 'in' | 'out'
  body: string | null
  message_type?: string | null
  interactive_payload?: Record<string, unknown> | null
  created_at: string
}

function waClock(iso: string): string {
  return new Date(iso).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
}

function waDayLabel(iso: string): string {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return 'היום'
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return 'אתמול'
  return date.toLocaleDateString('he-IL', { day: 'numeric', month: 'long' })
}

function displayWhatsAppBody(m: Message): string {
  if (m.body?.trim()) return m.body
  if (m.message_type === 'image') return '📷 תמונה'
  if (m.message_type === 'video') return '🎬 וידאו'
  if (m.message_type === 'audio') return '🎵 הודעה קולית'
  return '—'
}

type Props = {
  reporterPhone: string
  reporterName?: string | null
  ticketId: string
  mode?: 'manager' | 'worker'
  workerToken?: string
  onClose?: () => void
  attachments?: TicketAttachmentSummary[]
  onRecoverMedia?: () => void | Promise<void>
  recoveringMedia?: boolean
}

/** Safety-net poll when Realtime is quiet; was 15s and doubled Realtime load. */
const POLL_MS = 60_000
const LOCAL_MESSAGE_PREFIX = 'local-'

export function TicketWhatsAppThread({
  reporterPhone,
  reporterName,
  ticketId,
  mode = 'manager',
  workerToken,
  onClose,
  attachments = [],
  onRecoverMedia,
  recoveringMedia = false,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [historyLocked, setHistoryLocked] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const loadSeq = useRef(0)
  const logRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const [mobileSheet, setMobileSheet] = useState(false)
  const [sheetReady, setSheetReady] = useState(false)
  const workerSheet = mode === 'worker' && mobileSheet
  const sheetFrame = useVisualViewportFrame(workerSheet)
  useChatSheetScrollLock(workerSheet)

  useEffect(() => {
    if (mode !== 'worker') return
    const check = () => setMobileSheet(getIsMobileViewport())
    check()
    setSheetReady(true)
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [mode])

  const loadMessages = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++loadSeq.current
    if (!opts?.silent) {
      setLoading(true)
      setLoadError(null)
    }
    try {
      const url =
        mode === 'worker' && workerToken
          ? `/api/worker/whatsapp-reply?token=${encodeURIComponent(workerToken)}&ticket_id=${encodeURIComponent(ticketId)}`
          : `/api/whatsapp/messages?ticket_id=${encodeURIComponent(ticketId)}`
      const res = await whatsappUiFetch(url)
      const json = (await res.json()) as {
        messages?: Message[]
        conversation_id?: string | null
        error?: string
        code?: string
      }
      if (json.code === 'ADDON_REQUIRED') {
        if (seq !== loadSeq.current) return
        setHistoryLocked(true)
        // Without the inbox add-on, only replies sent from this open ticket can be shown.
        setMessages((prev) => prev.filter((m) => m.id.startsWith(LOCAL_MESSAGE_PREFIX)))
        setLoadError(null)
        return
      }
      if (!res.ok) throw new Error(json.error || 'טעינה נכשלה')
      if (seq !== loadSeq.current) return
      setMessages(json.messages ?? [])
      setConversationId(json.conversation_id ?? null)
      setLoadError(null)
    } catch (e) {
      if (seq !== loadSeq.current) return
      const msg = e instanceof Error ? e.message : 'טעינה נכשלה'
      if (!opts?.silent) {
        setLoadError(msg)
      }
    } finally {
      if (seq === loadSeq.current && !opts?.silent) {
        setLoading(false)
      }
    }
  }, [mode, workerToken, ticketId])

  useEffect(() => {
    void loadMessages()
  }, [loadMessages])

  useEffect(() => {
    if (!conversationId) return

    const channel = supabase
      .channel(`wa-ticket:${ticketId}:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'whatsapp_messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          void loadMessages({ silent: true })
        }
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [conversationId, ticketId, loadMessages])

  useEffect(() => {
    const pane = logRef.current
    if (!pane) return
    pane.scrollTop = pane.scrollHeight
  }, [messages.length, loading])

  // A hidden mobile tab loses its scroll offset; jump back to the latest message when shown.
  useEffect(() => {
    const pane = logRef.current
    if (mode !== 'manager' || !pane || typeof ResizeObserver === 'undefined') return
    let wasHidden = pane.clientHeight === 0
    const observer = new ResizeObserver(() => {
      const hidden = pane.clientHeight === 0
      if (wasHidden && !hidden) pane.scrollTop = pane.scrollHeight
      wasHidden = hidden
    })
    observer.observe(pane)
    return () => observer.disconnect()
  }, [mode])

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight + 2, 120)}px`
  }, [draft])

  useEffect(() => {
    if (historyLocked) return
    const timer = window.setInterval(() => {
      // Skip background-tab polls — realtime still covers inserts while visible.
      if (typeof document !== 'undefined' && document.hidden) return
      void loadMessages({ silent: true })
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [loadMessages, historyLocked])

  async function sendReply() {
    const body = draft.trim()
    if (!body || sending) return
    if (mode === 'worker' && !workerToken) {
      toast.error('אין גישה — פתחו מחדש את הקישור האישי')
      return
    }

    setSending(true)
    try {
      const res = await whatsappUiMutate(
        mode === 'worker' ? '/api/worker/whatsapp-reply' : '/api/whatsapp/reply-resident',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            mode === 'worker'
              ? { token: workerToken, ticket_id: ticketId, body }
              : { ticket_id: ticketId, body }
          ),
        }
      )
      const json = (await res.json()) as {
        error?: string
        code?: number
        mode?: 'text' | 'template' | 'sms_fallback'
        fallback_from_template?: boolean
      }
      if (!res.ok) {
        const hint =
          json.code === 132001
            ? ' — פנו למשרד (תבנית Meta)'
            : ''
        throw new Error((json.error || 'שליחה נכשלה') + hint)
      }

      if (json.mode === 'sms_fallback') {
        toast.success('ההודעה נשלחה לדייר ב-SMS')
      } else if (json.fallback_from_template || json.mode === 'text') {
        toast.success(mode === 'worker' ? 'ההודעה נשלחה לדייר' : 'הודעה נשלחה לדייר ב-WhatsApp')
      } else {
        toast.success(mode === 'worker' ? 'ההודעה נשלחה לדייר' : 'ההודעה נשלחה לדייר ב-WhatsApp')
      }
      setDraft('')
      if (historyLocked) {
        setMessages((prev) => [
          ...prev,
          {
            id: `${LOCAL_MESSAGE_PREFIX}${Date.now()}`,
            direction: 'out',
            body,
            created_at: new Date().toISOString(),
          },
        ])
      } else {
        await loadMessages({ silent: true })
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שליחה נכשלה')
    } finally {
      setSending(false)
    }
  }

  const isWorker = mode === 'worker'
  const phoneLabel = formatPhoneLocalIl(reporterPhone) ?? reporterPhone
  const needsMediaRecover =
    !isWorker &&
    !!onRecoverMedia &&
    threadHasUnrecoveredMedia(messages, attachments)

  const showEmptyThread = !loading && !loadError && messages.length === 0

  if (isWorker) {
    if (!sheetReady) {
      return <div className="wa-ticket" style={{ minHeight: 160 }} aria-hidden />
    }

    const thread: ReactNode = (
      <div className="wa-ticket" style={workerStyles.shell}>
        <div className="wa-ticket-header" style={workerStyles.header}>
          {workerSheet ? (
            <button
              type="button"
              className="wa-ticket-back"
              style={workerStyles.back}
              onClick={onClose}
              aria-label="חזרה"
            >
              <WaBackIcon />
            </button>
          ) : null}
          <span style={workerStyles.avatar} aria-hidden>ד</span>
          <span style={workerStyles.identity}>
            <span style={workerStyles.title}>הדייר</span>
            <span style={workerStyles.sub}>{phoneLabel}</span>
          </span>
        </div>

        {loadError ? (
          <div style={styles.loadErrorBar}>
            <span style={styles.loadErrorText}>{loadError}</span>
            <button type="button" style={styles.retryBtn} onClick={() => void loadMessages()}>
              נסו שוב
            </button>
          </div>
        ) : null}

        <div
          ref={logRef}
          className="wa-ticket-log"
          role="log"
          aria-label="שיחת WhatsApp עם הדייר"
          aria-live="polite"
        >
          {loading && messages.length === 0 ? (
            <p style={workerStyles.chip}>טוען הודעות…</p>
          ) : showEmptyThread ? (
            <p style={workerStyles.chip}>אין הודעות עדיין. כתבו למטה.</p>
          ) : (
            messages.map((m, index) => {
              const day = waDayLabel(m.created_at)
              const prev = index > 0 ? messages[index - 1] : null
              const showDay = !prev || waDayLabel(prev.created_at) !== day
              const outgoing = m.direction === 'out'
              return (
                <div key={m.id} style={workerStyles.block}>
                  {showDay ? <div style={workerStyles.chip}>{day}</div> : null}
                  <div style={{ ...workerStyles.bubble, ...(outgoing ? workerStyles.out : workerStyles.in) }}>
                    <span style={workerStyles.body}>{displayWhatsAppBody(m)}</span>
                    <span style={workerStyles.time}>{waClock(m.created_at)}</span>
                  </div>
                </div>
              )
            })
          )}
        </div>

        <div className="wa-ticket-compose" style={workerStyles.compose}>
          <label htmlFor={`wa-worker-${ticketId}`} style={workerStyles.srOnly}>
            הודעה לדייר
          </label>
          <textarea
            id={`wa-worker-${ticketId}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="הודעה"
            rows={1}
            maxLength={4096}
            style={workerStyles.input}
            disabled={sending}
          />
          <button
            type="button"
            aria-label="שלח לדייר"
            disabled={sending || !draft.trim()}
            onClick={() => void sendReply()}
            style={{
              ...workerStyles.send,
              ...((sending || !draft.trim()) ? workerStyles.sendOff : {}),
            }}
          >
            {sending ? <span style={workerStyles.sendWait}>…</span> : <WaSendIcon />}
          </button>
        </div>
      </div>
    )

    if (workerSheet && typeof document !== 'undefined') {
      return createPortal(
        <div
          className="wa-ticket-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="שיחת WhatsApp עם הדייר"
          data-keyboard={sheetFrame?.keyboardOpen ? 'open' : 'closed'}
          style={
            sheetFrame
              ? { top: sheetFrame.top, height: sheetFrame.height, bottom: 'auto' }
              : undefined
          }
        >
          {thread}
        </div>,
        document.body
      )
    }

    return thread
  }

  const residentName = reporterName?.trim() || 'הדייר'
  const inputId = `wa-manager-${ticketId}`

  return (
    <section style={styles.root} aria-label="שיחת וואטסאפ עם הדייר">
      <header style={styles.header}>
        <span style={styles.avatar} aria-hidden>
          {reporterName?.trim() ? residentName.charAt(0) : 'ד'}
        </span>
        <span style={styles.identity}>
          <span style={styles.title}>{residentName}</span>
          <span style={styles.sub}>
            וואטסאפ · <bdi dir="ltr">{phoneLabel}</bdi>
          </span>
        </span>
        <a href={`tel:${reporterPhone}`} style={styles.call} aria-label="התקשרות לדייר" title="התקשרות לדייר">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z" />
          </svg>
        </a>
      </header>

      {needsMediaRecover && (
        <div style={styles.recoverBar}>
          <span style={styles.recoverText}>
            {unrecoveredMediaLabel(messages)} מהשיחה לא צורף לתקלה
          </span>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            loading={recoveringMedia}
            onClick={() => void onRecoverMedia?.()}
          >
            שחזר מ-WhatsApp
          </Button>
        </div>
      )}

      {loadError ? (
        <div style={{ ...styles.loadErrorBar, margin: 10 }}>
          <span style={styles.loadErrorText}>{loadError}</span>
          <button type="button" style={styles.retryBtn} onClick={() => void loadMessages()}>
            נסו שוב
          </button>
        </div>
      ) : null}

      <div
        ref={logRef}
        className="wa-ticket-log"
        style={styles.log}
        role="log"
        aria-label="שיחת WhatsApp עם הדייר"
        aria-live="polite"
      >
        {loading && messages.length === 0 ? (
          <p style={styles.notice}>טוען שיחה…</p>
        ) : historyLocked && messages.length === 0 ? (
          <div style={styles.notice}>
            <p style={styles.noticeTitle}>כתבו לדייר בוואטסאפ</p>
            <p style={styles.noticeBody}>היסטוריית השיחה זמינה עם תוסף תיבת WhatsApp.</p>
          </div>
        ) : showEmptyThread ? (
          <div style={styles.notice}>
            <p style={styles.noticeTitle}>עדיין אין הודעות</p>
            <p style={styles.noticeBody}>כתבו לדייר למטה. אם וואטסאפ לא זמין, ההודעה תישלח ב-SMS.</p>
          </div>
        ) : (
          messages.map((m, index) => {
            const day = waDayLabel(m.created_at)
            const prev = index > 0 ? messages[index - 1] : null
            const showDay = !prev || waDayLabel(prev.created_at) !== day
            const outgoing = m.direction === 'out'
            return (
              <div key={m.id} style={workerStyles.block}>
                {showDay ? <div style={workerStyles.chip}>{day}</div> : null}
                <div style={{ ...workerStyles.bubble, ...(outgoing ? workerStyles.out : workerStyles.in) }}>
                  <span style={{ ...workerStyles.body, overflowWrap: 'anywhere' }}>{displayWhatsAppBody(m)}</span>
                  <span style={workerStyles.time}>{waClock(m.created_at)}</span>
                </div>
              </div>
            )
          })
        )}
      </div>

      <form
        style={styles.compose}
        onSubmit={(e) => {
          e.preventDefault()
          void sendReply()
        }}
      >
        <label htmlFor={inputId} style={workerStyles.srOnly}>
          הודעה לדייר
        </label>
        <textarea
          ref={inputRef}
          id={inputId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Desktop: Enter sends, Shift+Enter adds a line. Touch keyboards keep Enter as newline.
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            if (window.matchMedia('(pointer: coarse)').matches) return
            e.preventDefault()
            void sendReply()
          }}
          placeholder="כתבו הודעה לדייר…"
          rows={1}
          maxLength={4096}
          style={styles.input}
          readOnly={sending}
        />
        <button
          type="submit"
          aria-label="שליחה ב-WhatsApp"
          title="שליחה ב-WhatsApp"
          disabled={sending || !draft.trim()}
          style={{
            ...workerStyles.send,
            ...(sending || !draft.trim() ? styles.sendOff : {}),
          }}
        >
          {sending ? <span style={workerStyles.sendWait}>…</span> : <span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}><WaSendIcon /></span>}
        </button>
      </form>
    </section>
  )
}

const styles: Record<string, CSSProperties> = {
  root: {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    flex: '1 1 auto',
    minHeight: 0,
    minWidth: 0,
    height: '100%',
    background: '#efeae2',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexShrink: 0,
    padding: '10px 16px',
    background: '#fff',
    borderBottom: '1px solid #e9edef',
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: '50%',
    background: '#e7f6f1',
    color: '#008069',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 700,
    fontSize: 15,
    flexShrink: 0,
  },
  identity: { display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1, gap: 1 },
  title: {
    fontSize: 15,
    fontWeight: 600,
    color: '#111b21',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  sub: { fontSize: 12, color: '#667781' },
  call: {
    width: 38,
    height: 38,
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#54656f',
    background: '#f0f2f5',
    flexShrink: 0,
  },
  log: {
    flex: '1 1 0%',
    minHeight: 0,
    maxHeight: 'none',
    padding: '12px 16px',
    gap: 3,
  },
  notice: {
    alignSelf: 'center',
    margin: 'auto 0',
    maxWidth: 300,
    padding: '12px 16px',
    borderRadius: 12,
    background: 'rgba(255, 255, 255, 0.94)',
    color: '#54656f',
    fontSize: 13,
    lineHeight: 1.45,
    textAlign: 'center',
    boxShadow: '0 1px 0.5px rgba(11, 20, 26, 0.13)',
  },
  noticeTitle: { margin: 0, fontSize: 14, fontWeight: 600, color: '#111b21' },
  noticeBody: { margin: '4px 0 0' },
  loadErrorBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    padding: '10px 12px',
    borderRadius: theme.radius.md,
    background: theme.colors.warningMuted,
    border: `1px solid ${theme.colors.warning}`,
    flexShrink: 0,
  },
  loadErrorText: { fontSize: 13, color: theme.colors.textPrimary, flex: 1, minWidth: 160 },
  retryBtn: {
    padding: '6px 12px',
    borderRadius: theme.radius.sm,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  compose: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: 8,
    flexShrink: 0,
    padding: '10px 12px',
    background: '#f0f2f5',
    borderTop: '1px solid #e9edef',
  },
  input: {
    flex: 1,
    minWidth: 0,
    width: '100%',
    resize: 'none',
    minHeight: 44,
    maxHeight: 120,
    padding: '11px 14px',
    borderRadius: 22,
    border: '1px solid #e1e5e8',
    background: '#fff',
    fontFamily: 'inherit',
    fontSize: 16,
    lineHeight: 1.3,
    color: '#111b21',
    boxSizing: 'border-box',
    outline: 'none',
  },
  sendOff: { background: '#b5c0c6', cursor: 'default' },
  recoverBar: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    margin: 10,
    padding: '8px 12px',
    borderRadius: theme.radius.md,
    background: theme.colors.warningMuted,
    border: `1px solid ${theme.colors.warning}`,
    flexShrink: 0,
  },
  recoverText: { fontSize: 13, color: theme.colors.textPrimary, fontWeight: 500 },
}

const workerStyles: Record<string, CSSProperties> = {
  shell: { display: 'flex', flexDirection: 'column', background: '#fff', minHeight: 0, flex: '1 1 auto' },
  back: {
    width: 44,
    height: 44,
    border: 'none',
    background: 'transparent',
    color: '#54656f',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    flexShrink: 0,
    cursor: 'pointer',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minHeight: 58,
    padding: '8px 12px',
    background: '#f0f2f5',
    borderBottom: '1px solid #e9edef',
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: '50%',
    background: '#00a884',
    color: '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 700,
    flexShrink: 0,
  },
  identity: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  title: { fontSize: 16, fontWeight: 600, color: '#111b21' },
  sub: { fontSize: 12, color: '#667781' },
  block: { display: 'flex', flexDirection: 'column' },
  chip: {
    alignSelf: 'center',
    margin: '8px 0',
    padding: '5px 12px',
    borderRadius: 8,
    background: '#fff',
    color: '#54656f',
    fontSize: 12.5,
    boxShadow: '0 1px 0.5px rgba(11, 20, 26, 0.13)',
  },
  bubble: {
    maxWidth: '82%',
    margin: '1px 0',
    padding: '6px 8px 4px 9px',
    borderRadius: 8,
    fontSize: 14.5,
    lineHeight: 1.35,
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    columnGap: 8,
    boxShadow: '0 1px 0.5px rgba(11, 20, 26, 0.13)',
  },
  body: { whiteSpace: 'pre-wrap', minWidth: 0 },
  in: { alignSelf: 'flex-start', background: '#fff', color: '#111b21', borderEndStartRadius: 2 },
  out: { alignSelf: 'flex-end', background: '#d9fdd3', color: '#111b21', borderEndEndRadius: 2 },
  time: { marginInlineStart: 'auto', fontSize: 11, lineHeight: 1, color: '#667781', paddingBottom: 2, whiteSpace: 'nowrap' },
  compose: {
    display: 'flex',
    alignItems: 'flex-end',
    gap: 8,
    padding: '8px 10px',
    background: '#f0f2f5',
  },
  input: {
    flex: 1,
    width: '100%',
    resize: 'none',
    minHeight: 42,
    maxHeight: 120,
    padding: '10px 12px',
    borderRadius: 8,
    border: 'none',
    background: '#fff',
    fontFamily: 'inherit',
    fontSize: 16,
    lineHeight: 1.35,
    color: '#111b21',
    boxSizing: 'border-box',
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: '50%',
    border: 'none',
    background: '#00a884',
    color: '#fff',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
  },
  sendOff: { background: '#8696a0', cursor: 'default' },
  sendWait: { fontSize: 18, lineHeight: 1 },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: 'hidden',
    clip: 'rect(0, 0, 0, 0)',
    whiteSpace: 'nowrap',
    border: 0,
  },
}

function WaBackIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

function WaSendIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M3.2 11.3 20.4 3.1c.7-.3 1.4.4 1.1 1.1l-8.2 17.2c-.3.7-1.3.6-1.5-.1l-1.8-6.4-6.4-1.8c-.7-.2-.8-1.2-.1-1.5Z" />
    </svg>
  )
}
