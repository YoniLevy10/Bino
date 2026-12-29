import type { OpsBriefing, OpsBriefingPriority } from '@/lib/ops-context/synthesize-briefing'
import type { ManagementRecommendationRow } from '@/lib/recommendations/types'

/**
 * /tickets reads its filters and deep link once on mount, so a client-side
 * navigation from /tickets to /tickets?… would be ignored.
 */
export function needsFullNavigation(href: string, currentPath: string): boolean {
  const [path, query] = href.split('?')
  return path === '/tickets' && currentPath === '/tickets' && Boolean(query)
}

/** Priorities worth listing in the bell: skip ones already shown as recommendation cards. */
export function bellPriorities(
  briefing: OpsBriefing | null,
  rows: Pick<ManagementRecommendationRow, 'reason'>[]
): OpsBriefingPriority[] {
  if (!briefing) return []
  const shown = new Set(rows.map((r) => r.reason))
  return briefing.priorities.filter((p) => !shown.has(p.label))
}

/** The heuristic headline and summary only repeat the priority labels. */
export function showBriefingText(briefing: OpsBriefing): boolean {
  return briefing.quiet || briefing.source === 'llm' || briefing.priorities.length === 0
}
