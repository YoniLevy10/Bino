'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { theme } from '@/app/components/ui/theme'
import { managerV2 } from '@/app/components/ui/manager-v2-surface'
import { automationGet, formatMinutes } from './automation-api'
import { ui } from './automation-styles'

type Summary = { open_exceptions: number; active: boolean; last_30_days: { automatic_actions: number; minutes_saved: number } }

export function AutomationDashboardCard() {
  const [data, setData] = useState<Summary | null>(null)
  useEffect(() => {
    let live = true
    automationGet<Summary>('/api/automation?summary=1')
      .then((d) => {
        if (live) setData(d)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  if (!data) return null
  const open = data.open_exceptions
  const title = open
    ? `${open} חריגים ממתינים להחלטה שלכם`
    : data.active
      ? 'האוטומציה פועלת ואין חריגים'
      : 'תנו ל־BINO לטפל בשגרה'
  return (
    <Link href="/automation" style={{ ...managerV2.entityCard, ...ui.between, textDecoration: 'none', marginBottom: 18 }}>
      <div>
        <p style={ui.title}>{title}</p>
        <p style={ui.muted}>
          {data.active || data.last_30_days.automatic_actions
            ? `${data.last_30_days.automatic_actions} פעולות בוצעו אוטומטית ב־30 הימים האחרונים · נחסכו ${formatMinutes(data.last_30_days.minutes_saved)}`
            : 'שיוך תקלות, גבייה וקליטת הוצאות אוטומטית'}
        </p>
      </div>
      <span style={{ ...ui.link, color: open ? theme.colors.warning : theme.colors.textLink }}>למרכז האוטומציה</span>
    </Link>
  )
}
