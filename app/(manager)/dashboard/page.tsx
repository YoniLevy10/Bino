import { PostActivationBanner } from '@/app/components/dashboard/PostActivationBanner'
import { isAutomationEnabled } from '@/lib/automation/flags'
import { DashboardGate } from './dashboard-gate'
import { DashboardShell } from './dashboard-shell'

export default function DashboardPage() {
  return (
    <div className="kiss-home">
      <PostActivationBanner />
      <DashboardShell />
      <DashboardGate automationEnabled={isAutomationEnabled()} />
    </div>
  )
}
