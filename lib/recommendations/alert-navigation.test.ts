import { describe, expect, it } from 'vitest'
import type { OpsBriefing } from '@/lib/ops-context/synthesize-briefing'
import { bellPriorities, needsFullNavigation, showBriefingText } from './alert-navigation'

const briefing: OpsBriefing = {
  headline: 'h',
  summary: 's',
  domains: ['tickets'],
  quiet: false,
  source: 'heuristic',
  priorities: [
    { label: 'a', href: '/tickets', urgency: 'high', domain: 'tickets' },
    { label: 'b', href: '/tasks', urgency: 'medium', domain: 'maintenance' },
  ],
}

describe('alert navigation', () => {
  it('forces a reload only for filtered links within /tickets', () => {
    expect(needsFullNavigation('/tickets?worker=UNASSIGNED', '/tickets')).toBe(true)
    expect(needsFullNavigation('/tickets?worker=UNASSIGNED', '/dashboard')).toBe(false)
    expect(needsFullNavigation('/tickets', '/tickets')).toBe(false)
    expect(needsFullNavigation('/collections?status=sent', '/collections')).toBe(false)
  })

  it('drops priorities already shown as cards', () => {
    expect(bellPriorities(briefing, [{ reason: 'a' }]).map((p) => p.label)).toEqual(['b'])
    expect(bellPriorities(null, [])).toEqual([])
  })

  it('hides repeated heuristic text', () => {
    expect(showBriefingText(briefing)).toBe(false)
    expect(showBriefingText({ ...briefing, source: 'llm' })).toBe(true)
    expect(showBriefingText({ ...briefing, quiet: true, priorities: [] })).toBe(true)
  })
})
