import type { CSSProperties } from 'react'
import { theme } from '@/app/components/ui/theme'
import { managerV2 } from '@/app/components/ui/manager-v2-surface'

export function chipStyle(active: boolean): CSSProperties {
  return {
    ...managerV2.filterChip,
    border: `1px solid ${active ? theme.colors.primary : theme.colors.border}`,
    ...(active ? { background: theme.colors.blueSoft, color: theme.colors.primary } : {}),
  }
}

export const ui: Record<string, CSSProperties> = {
  stack: { display: 'flex', flexDirection: 'column', gap: 16 },
  row: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  between: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  title: { margin: 0, fontSize: 15, fontWeight: 650, color: theme.colors.textPrimary },
  muted: { margin: 0, fontSize: 13, lineHeight: 1.5, color: theme.colors.textMuted },
  label: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, fontWeight: 600, color: theme.colors.textSecondary, minWidth: 0 },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    minHeight: 40,
    padding: '8px 10px',
    borderRadius: 8,
    border: `1px solid ${theme.colors.border}`,
    background: theme.colors.surface,
    color: theme.colors.textPrimary,
    fontFamily: 'inherit',
    fontSize: 14,
  },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 },
  item: { padding: '14px 0', borderTop: `1px solid ${theme.colors.borderSubtle}` },
  list: { listStyle: 'none', margin: 0, padding: 0 },
  chip: {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 600,
    background: theme.colors.neutralMuted,
    color: theme.colors.neutral,
  },
  check: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: theme.colors.textPrimary },
  link: { color: theme.colors.textLink, fontSize: 13, fontWeight: 600 },
  code: {
    direction: 'ltr',
    textAlign: 'left',
    overflowWrap: 'anywhere',
    padding: '8px 10px',
    borderRadius: 8,
    background: theme.colors.surfaceInset,
    fontSize: 13,
    color: theme.colors.textPrimary,
  },
}
