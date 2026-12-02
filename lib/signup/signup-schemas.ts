import { z } from 'zod'

export const SIGNUP_INTENTS = ['management_company', 'building_vaad'] as const
export type SignupIntent = (typeof SIGNUP_INTENTS)[number]

export const SIGNUP_DOC_TYPES = [
  'company_registration',
  'id_card',
  'contract',
  'other',
] as const
export type SignupDocType = (typeof SIGNUP_DOC_TYPES)[number]

export const signupPostBodySchema = z.object({
  companyName: z.string().trim().min(2, 'שם חברה קצר מדי').max(120),
  adminEmail: z.string().trim().email('אימייל לא תקין').max(200),
  phone: z.string().trim().max(32).optional().nullable(),
  signupIntent: z.enum(SIGNUP_INTENTS),
  consent: z.literal(true, { message: 'יש לאשר את תנאי השימוש' }),
  /** Honeypot — must stay empty; bots often fill hidden URL fields. */
  companyUrl: z.string().max(500).optional(),
})

export type SignupPostBody = z.infer<typeof signupPostBodySchema>

export const activationPatchBodySchema = z.object({
  status: z.enum(['active', 'needs_info', 'rejected']),
  notes: z.string().trim().max(2000).optional().nullable(),
  seedTicketsHubNav: z.boolean().optional(),
})