/** Clean technician-facing WhatsApp ticket descriptions and classify follow-ups. */

const PHOTO_PLACEHOLDER = /(?:📷\s*)?תמונה(?:\s*[—\-–:]\s*)?/gi
const LEADING_GREETING =
  /^(?:shavuah tov|שבוע טוב|hello|hi|hey|bonjour|שלום|היי|בוקר טוב)[.,!\s]*/i

export function sanitizeTicketDescriptionForTechnician(description: string): string {
  let text = description.replace(PHOTO_PLACEHOLDER, ' ')
  text = text.replace(LEADING_GREETING, '')
  text = text.replace(/\s*[—\-–]\s*[—\-–]\s*/g, ' — ')
  text = text.replace(/\s{2,}/g, ' ').replace(/^[—\-–\s]+|[—\-–\s]+$/g, '').trim()
  return text
}

export function isShortAckFollowUp(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[!?.…,]/g, '')
  if (!t || t.length > 40) return false
  return /^(?:תודה(?: רבה)?|thanks|thank you|ty|merci|ok|okay|אוקיי|סבבה|מעולה)$/i.test(t)
}

const ISSUE_FAMILIES: Array<{ id: string; pattern: RegExp }> = [
  { id: 'sewage', pattern: /ביוב|sewage|ריח/i },
  { id: 'leak', pattern: /נזיל|דליפ|leak|מים על/i },
  { id: 'light', pattern: /תאור|אור|light|timer|טיימר/i },
  { id: 'elevator', pattern: /מעלית|elevator|lift/i },
  { id: 'door', pattern: /דלת|door|שער/i },
  { id: 'lock', pattern: /מנעול|lock|אינטרקום/i },
]

export function issueFamilyId(text: string): string | null {
  for (const family of ISSUE_FAMILIES) {
    if (family.pattern.test(text)) return family.id
  }
  return null
}

export function isLikelyNewIssue(followUp: string, existingDescription: string): boolean {
  const next = issueFamilyId(followUp)
  const prev = issueFamilyId(existingDescription)
  if (next && prev && next !== prev) return true
  if (/בעניין אחר|נושא אחר|another (?:issue|matter)|different (?:issue|problem)/i.test(followUp)) {
    return true
  }
  return false
}
