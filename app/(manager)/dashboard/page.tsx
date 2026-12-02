import { PostActivationBanner } from '@/app/components/dashboard/PostActivationBanner'
import { DashboardGate } from './dashboard-gate'
import { DashboardShell } from './dashboard-shell'

export default function DashboardPage() {
  return (
    <div className="kiss-home">
      <PostActivationBanner />
      <DashboardShell />
      <DashboardGate />
    </div>
  )
}
