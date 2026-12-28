import { NextResponse } from 'next/server'
import { expenseUploadBodySchema } from '@/lib/api-body-schemas'
import { isBuildingFinancePlatformEnabled } from '@/lib/building-finance/platform-gate'
import { ingestExpenseDocument } from '@/lib/automation/expense-inbox'
import { automationError, automationWrite } from '@/lib/automation/route'
import { projectBelongsToClient } from '@/lib/automation/store'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request) {
  const auth = await automationWrite(req, 'automation-expense-upload', expenseUploadBodySchema)
  if (!auth.ok) return auth.response
  if (!isBuildingFinancePlatformEnabled()) return automationError('הנהלת חשבונות בניין כבויה', 503)
  const { admin, clientId } = auth.ctx
  const body = auth.body
  if (!(await projectBelongsToClient(admin, clientId, body.project_id))) return automationError('הבניין לא נמצא', 404)
  try {
    const result = await ingestExpenseDocument(admin, {
      clientId,
      projectId: body.project_id,
      channel: 'upload',
      bytes: Buffer.from(body.content_base64, 'base64'),
      fileName: body.filename,
      subject: body.subject,
      sender: body.vendor_name,
      vendorName: body.vendor_name,
    })
    if (result.status === 'rejected') return automationError('הקובץ אינו נתמך או גדול מדי')
    return NextResponse.json({ ok: true, result })
  } catch {
    return automationError('קליטת ההוצאה נכשלה', 500)
  }
}
