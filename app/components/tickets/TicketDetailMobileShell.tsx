'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { theme } from '../ui'
import { useFocusTrap } from '@/lib/hooks/useFocusTrap'
import { useChatSheetScrollLock } from '@/lib/hooks/use-visual-viewport-frame'

export type TicketDetailMobileShellProps = {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  /** Status / priority chips shown next to the title. */
  badges?: ReactNode
  children: ReactNode
  /** Sticky thumb zone — save / close ticket actions. */
  footer?: ReactNode
  /** Desktop workspace: wide panel that holds the chat and details side by side. */
  wide?: boolean
  /** Desktop ticket without a chat: narrower single-column panel. */
  compact?: boolean
  /** Visible viewport while the mobile keyboard is open. */
  keyboardFrame?: { top: number; height: number } | null
}

/**
 * Centered ticket-detail popup. On mobile (≤768) it is a single column;
 * with `wide` it becomes the desktop two-pane workspace.
 */
export function TicketDetailMobileShell({
  open,
  onClose,
  title,
  subtitle,
  badges,
  children,
  footer,
  wide = false,
  compact = false,
  keyboardFrame = null,
}: TicketDetailMobileShellProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const [portalReady, setPortalReady] = useState(false)

  useFocusTrap(panelRef, open && portalReady)
  useEffect(() => {
    // Start focus on the panel itself so opening a ticket does not ring the close button.
    if (open && portalReady) panelRef.current?.focus({ preventScroll: true })
  }, [open, portalReady])
  useChatSheetScrollLock(open)

  useEffect(() => {
    setPortalReady(true)
  }, [])

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || !portalReady || typeof document === 'undefined') return null

  const titleId = wide ? 'drawer-title' : 'ticket-detail-mobile-title'

  return createPortal(
    <div
      className={wide ? 'ticket-detail-shell' : 'ticket-detail-mobile-shell'}
      style={{
        ...shellStyles.overlay,
        ...(wide ? shellStyles.overlayWide : null),
        ...(keyboardFrame
          ? { top: keyboardFrame.top, height: keyboardFrame.height, bottom: 'auto' }
          : null),
      }}
      onClick={onClose}
      role="presentation"
      data-ticket-detail-mobile={wide ? undefined : 'true'}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        style={{
          ...shellStyles.panel,
          ...(wide ? shellStyles.panelWide : null),
          ...(wide && compact ? { width: 'min(560px, calc(100vw - 48px))' } : null),
          ...(keyboardFrame ? { height: '100%', maxHeight: '100%' } : null),
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-drawer-panel={wide ? 'center' : 'mobile'}
        onClick={(e) => e.stopPropagation()}
      >
        <header style={{ ...shellStyles.header, ...(wide ? shellStyles.headerWide : null) }}>
          <div style={shellStyles.headerMain}>
            <div style={shellStyles.titleRow}>
              <h2 id={titleId} style={shellStyles.title}>
                {title}
              </h2>
              {badges}
            </div>
            {subtitle ? <p style={shellStyles.subtitle}>{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            style={shellStyles.closeButton}
            aria-label="סגירה"
            data-drawer-close
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </header>
        <div style={shellStyles.content}>{children}</div>
        {footer ? (
          <footer className="ticket-detail-mobile-shell__footer" style={shellStyles.footer}>
            {footer}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body
  )
}

const shellStyles: Record<string, CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 320,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '8px',
    paddingTop: 'max(8px, env(safe-area-inset-top, 0px))',
    paddingBottom: 'max(8px, env(safe-area-inset-bottom, 0px))',
    boxSizing: 'border-box',
    background: theme.colors.overlay,
    backdropFilter: 'blur(6px)',
    WebkitBackdropFilter: 'blur(6px)',
    animation: 'fadeIn 0.2s ease',
    direction: 'rtl',
    textAlign: 'right',
    touchAction: 'manipulation',
  },
  overlayWide: {
    padding: 24,
  },
  panel: {
    width: 'min(560px, calc(100vw - 16px))',
    height: 'min(900px, calc(100dvh - 16px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)))',
    maxHeight: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: theme.colors.surfaceElevated,
    borderRadius: theme.radius.xl,
    border: `1px solid ${theme.colors.border}`,
    boxShadow: theme.shadows.xl,
    overflow: 'hidden',
    outline: 'none',
    animation: 'hubModalIn 0.22s ease',
    transformOrigin: 'center center',
    zIndex: 321,
    boxSizing: 'border-box',
  },
  panelWide: {
    width: 'min(1120px, calc(100vw - 48px))',
    height: 'min(820px, calc(100dvh - 48px))',
    maxHeight: 'calc(100dvh - 48px)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexShrink: 0,
    width: '100%',
    boxSizing: 'border-box',
    padding: '12px 14px 10px',
    borderBottom: `1px solid ${theme.colors.border}`,
    background: theme.colors.surfaceElevated,
  },
  headerWide: {
    padding: '14px 20px',
  },
  headerMain: {
    minWidth: 0,
    flex: 1,
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  title: {
    margin: 0,
    fontSize: 18,
    fontWeight: 700,
    color: theme.colors.textPrimary,
    lineHeight: 1.25,
    letterSpacing: '-0.02em',
  },
  subtitle: {
    margin: '3px 0 0',
    fontSize: 13,
    fontWeight: 500,
    color: theme.colors.textMuted,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    lineHeight: 1.35,
  },
  closeButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 40,
    height: 40,
    borderRadius: theme.radius.md,
    background: theme.colors.surfaceInset,
    color: theme.colors.textSecondary,
    border: `1px solid ${theme.colors.borderSubtle}`,
    cursor: 'pointer',
    flexShrink: 0,
    touchAction: 'manipulation',
  },
  content: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    background: theme.colors.surfaceElevated,
  },
  footer: {
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    padding: '10px 14px',
    borderTop: `1px solid ${theme.colors.divider}`,
    background: theme.colors.surface,
  },
}
