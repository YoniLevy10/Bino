'use client'

import { useEffect, useId, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { theme } from '@/app/components/ui'
import type { ManagementRecommendationRow } from '@/lib/recommendations/types'
import type { OpsBriefing } from '@/lib/ops-context/synthesize-briefing'
import {
  bellPriorities,
  needsFullNavigation,
  showBriefingText,
} from '@/lib/recommendations/alert-navigation'
import { loadRecommendationsClient } from '@/lib/recommendations/load-recommendations-client'
import { RecommendationAlertActions } from '@/app/components/recommendations/RecommendationAlertActions'
import { SuggestWorkerAssignButton } from '@/app/components/recommendations/SuggestWorkerAssignButton'

function urgencyLabel(u: string): string {
  if (u === 'critical') return 'דחוף'
  if (u === 'high') return 'גבוה'
  if (u === 'low') return 'נמוך'
  return 'בינוני'
}

/**
 * Bell — "דורש תשומת לב": cross-page ops briefing + focused recommendations.
 */
export function RecommendationsBell() {
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [rows, setRows] = useState<ManagementRecommendationRow[]>([])
  const [briefing, setBriefing] = useState<OpsBriefing | null>(null)
  const [loading, setLoading] = useState(true)

  async function load() {
    try {
      const body = await loadRecommendationsClient()
      if (!body) return
      setRows(body.recommendations)
      setBriefing(body.briefing)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    setMounted(true)
    void load()
  }, [])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const count = rows.length
  const briefingActive = Boolean(briefing && !briefing.quiet)
  const showBadge = !loading && (count > 0 || briefingActive)
  const priorities = bellPriorities(briefing, rows)
  const withText = briefing ? showBriefingText(briefing) : false
  const badgeCount = count > 0 ? count : briefingActive ? Math.max(1, priorities.length) : 0

  const sheet =
    open && mounted
      ? createPortal(
          <div style={styles.portalRoot}>
            <button
              type="button"
              style={styles.backdrop}
              aria-label="סגירת התראות"
              onClick={() => setOpen(false)}
            />
            <div
              id={panelId}
              role="dialog"
              aria-modal="true"
              aria-label="דורש תשומת לב"
              style={styles.panel}
            >
              <div style={styles.panelHeader}>
                <div style={styles.panelTitleRow}>
                  <h3 style={styles.panelTitle}>דורש תשומת לב</h3>
                  {showBadge ? <span style={styles.panelCount}>{badgeCount}</span> : null}
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  style={styles.closeBtn}
                  aria-label="סגירה"
                >
                  ✕
                </button>
              </div>

              <div style={styles.panelBody}>
                {loading ? (
                  <p style={styles.empty}>טוען המלצות…</p>
                ) : (
                  <>
                    {briefing && (withText || priorities.length > 0) ? (
                      <div
                        style={{
                          ...styles.briefing,
                          borderInlineStart: `3px solid ${
                            briefing.quiet ? theme.colors.success : theme.colors.warning
                          }`,
                        }}
                      >
                        <span style={styles.briefingEyebrow}>תמונת מצב תפעולית</span>
                        {withText ? (
                          <>
                            <p style={styles.briefingHeadline}>{briefing.headline}</p>
                            <p style={styles.briefingSummary}>{briefing.summary}</p>
                          </>
                        ) : null}
                        {priorities.length > 0 ? (
                          <div style={styles.priorityList}>
                            {priorities.map((p) => (
                              <Link
                                key={`${p.domain}-${p.href}-${p.label}`}
                                href={p.href}
                                style={styles.priorityLink}
                                onClick={(e) => {
                                  if (needsFullNavigation(p.href, window.location.pathname)) {
                                    e.preventDefault()
                                    window.location.assign(p.href)
                                  }
                                  setOpen(false)
                                }}
                              >
                                <span style={styles.priorityText}>
                                  <span style={styles.urgency}>{urgencyLabel(String(p.urgency))}</span>
                                  <span style={styles.priorityLabel}>{p.label}</span>
                                  {p.whyNow ? <span style={styles.priorityWhy}>{p.whyNow}</span> : null}
                                </span>
                                <svg
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden
                                  style={{ flexShrink: 0 }}
                                >
                                  <path d="m15 18-6-6 6-6" />
                                </svg>
                              </Link>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    {count === 0 && !briefing ? (
                      <p style={styles.empty}>אין התראות פעילות כרגע</p>
                    ) : null}

                    {count > 0 ? (
                      <>
                        {briefing && (withText || priorities.length > 0) ? (
                          <div style={styles.sectionLabel}>המלצות ממוקדות</div>
                        ) : null}
                        {rows.map((row) => (
                          <div key={row.id} style={styles.item}>
                            <span style={styles.urgency}>{urgencyLabel(String(row.urgency))}</span>
                            <p style={styles.reason}>{row.reason}</p>
                            {row.entity_type === 'ticket' && row.entity_id ? (
                              <SuggestWorkerAssignButton ticketId={row.entity_id} />
                            ) : null}
                            <RecommendationAlertActions
                              row={row}
                              onDismissed={(id) =>
                                setRows((prev) => prev.filter((item) => item.id !== id))
                              }
                              onNavigated={() => setOpen(false)}
                            />
                          </div>
                        ))}
                      </>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null

  return (
    <div style={styles.root}>
      <button
        type="button"
        onClick={() => {
          if (!open) void load()
          setOpen((v) => !v)
        }}
        style={{
          ...styles.bellButton,
          ...(open ? styles.bellButtonOpen : null),
        }}
        aria-label={
          showBadge ? `התראות — ${badgeCount} דורשות תשומת לב` : 'התראות'
        }
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {showBadge ? (
          <span style={styles.badge}>{badgeCount > 99 ? '99+' : badgeCount}</span>
        ) : null}
      </button>
      {sheet}
    </div>
  )
}

const styles: Record<string, CSSProperties> = {
  root: {
    position: 'relative',
    flexShrink: 0,
  },
  bellButton: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 48,
    height: 48,
    borderRadius: theme.radius.md,
    background: 'transparent',
    color: theme.colors.textSecondary,
    border: 'none',
    cursor: 'pointer',
  },
  bellButtonOpen: {
    background: theme.colors.surfaceHover,
    color: theme.colors.primary,
  },
  badge: {
    position: 'absolute',
    top: 8,
    insetInlineEnd: 8,
    minWidth: 18,
    height: 18,
    padding: '0 5px',
    borderRadius: 9,
    background: theme.colors.warning,
    color: theme.colors.textInverse,
    fontSize: 11,
    fontWeight: 700,
    lineHeight: '18px',
    textAlign: 'center',
    boxShadow: `0 0 0 2px ${theme.colors.background}`,
  },
  portalRoot: {
    position: 'fixed',
    inset: 0,
    zIndex: 200,
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding:
      'calc(12px + env(safe-area-inset-top, 0px) + 64px) 12px calc(12px + env(safe-area-inset-bottom, 0px))',
    boxSizing: 'border-box',
    pointerEvents: 'none',
  },
  backdrop: {
    position: 'absolute',
    inset: 0,
    border: 'none',
    padding: 0,
    margin: 0,
    background: theme.colors.overlay,
    cursor: 'pointer',
    pointerEvents: 'auto',
  },
  panel: {
    position: 'relative',
    width: '100%',
    maxWidth: 420,
    maxHeight: 'min(70vh, 520px)',
    display: 'flex',
    flexDirection: 'column',
    background: theme.colors.surface,
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.radius.lg,
    boxShadow: '0 12px 40px rgba(15, 23, 42, 0.18)',
    overflow: 'hidden',
    pointerEvents: 'auto',
    boxSizing: 'border-box',
  },
  panelHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: '14px 16px',
    borderBottom: `1px solid ${theme.colors.border}`,
    background: theme.colors.muted,
    flexShrink: 0,
  },
  panelTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  panelTitle: {
    margin: 0,
    fontSize: 15,
    fontWeight: 700,
    color: theme.colors.textPrimary,
  },
  panelCount: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    background: theme.colors.warning,
    color: theme.colors.textInverse,
    fontSize: 12,
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 7px',
    flexShrink: 0,
  },
  closeBtn: {
    border: 'none',
    background: 'transparent',
    color: theme.colors.textMuted,
    fontSize: 14,
    cursor: 'pointer',
    width: 32,
    height: 32,
    borderRadius: theme.radius.sm,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  panelBody: {
    overflowY: 'auto',
    overflowX: 'hidden',
    padding: '4px 0',
    WebkitOverflowScrolling: 'touch',
    minHeight: 0,
    flex: 1,
  },
  empty: {
    margin: 0,
    padding: '28px 20px',
    textAlign: 'center',
    fontSize: 14,
    color: theme.colors.textMuted,
  },
  briefing: {
    margin: '8px 12px 4px',
    padding: '12px 14px',
    borderRadius: theme.radius.sm,
    background: theme.colors.muted,
    boxSizing: 'border-box',
  },
  briefingEyebrow: {
    display: 'block',
    fontSize: 11,
    fontWeight: 700,
    color: theme.colors.textMuted,
    marginBottom: 4,
  },
  briefingHeadline: {
    margin: 0,
    fontSize: 14,
    fontWeight: 700,
    lineHeight: 1.4,
    color: theme.colors.textPrimary,
  },
  briefingSummary: {
    margin: '6px 0 0',
    fontSize: 12,
    lineHeight: 1.45,
    color: theme.colors.textSecondary,
  },
  priorityList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    marginTop: 8,
  },
  priorityLink: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 48,
    padding: '10px 12px',
    background: theme.colors.surface,
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.radius.sm,
    color: theme.colors.primary,
    textDecoration: 'none',
    boxSizing: 'border-box',
  },
  priorityText: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    minWidth: 0,
  },
  priorityLabel: {
    fontSize: 14,
    fontWeight: 700,
    lineHeight: 1.4,
    color: theme.colors.textPrimary,
  },
  priorityWhy: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 1.4,
    color: theme.colors.textSecondary,
  },
  sectionLabel: {
    padding: '10px 16px 4px',
    fontSize: 11,
    fontWeight: 700,
    color: theme.colors.textMuted,
  },
  item: {
    padding: '14px 16px',
    borderBottom: `1px solid ${theme.colors.border}`,
    boxSizing: 'border-box',
    minWidth: 0,
  },
  urgency: {
    display: 'inline-block',
    fontSize: 11,
    fontWeight: 700,
    color: theme.colors.warning,
    marginBottom: 6,
  },
  reason: {
    margin: 0,
    fontSize: 14,
    lineHeight: 1.45,
    color: theme.colors.textPrimary,
    overflowWrap: 'anywhere',
  },
}
