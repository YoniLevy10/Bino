export type KnownPayer = {
  resident_id: string
  payer_key: string
}

const NOISE = new Set([
  'העברה', 'העברת', 'העברות', 'מבנק', 'בנק', 'מחשבון', 'לחשבון', 'חשבון', 'זיכוי',
  'הוראת', 'קבע', 'הוק', 'תשלום', 'ועד', 'בית', 'מאת', 'מ', 'של', 'עבור', 'באמצעות',
  'אינטרנט', 'מסב', 'transfer', 'from', 'payment', 'bank',
])

/** Normalize a sender name so word order, punctuation and bank boilerplate do not matter. */
export function payerTokens(raw: string | null | undefined): string[] {
  const cleaned = (raw || '')
    .toLowerCase()
    .replace(/["'׳״`]/g, '')
    .replace(/[^\p{L}\s]/gu, ' ')
  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2 && !NOISE.has(t))
  return [...new Set(tokens)]
}

export function payerKey(raw: string | null | undefined): string | null {
  const tokens = payerTokens(raw)
  if (tokens.length === 0) return null
  const key = [...tokens].sort().join(' ')
  return key.length >= 3 ? key : null
}

/** Best guess for the sender name shown to the manager. */
export function suggestPayerName(tx: {
  counterparty?: string | null
  description?: string | null
}): string | null {
  const source = payerTokens(tx.counterparty).length ? tx.counterparty : tx.description
  const tokens = payerTokens(source)
  return tokens.length ? tokens.join(' ') : null
}

/**
 * Residents linked to the sender of a transaction.
 * An exact counterparty match wins; otherwise every token of a known payer
 * must appear in the transaction text.
 */
export function findKnownPayerResidents(
  tx: { counterparty?: string | null; description?: string | null },
  payers: KnownPayer[]
): string[] {
  if (payers.length === 0) return []
  const exact = payerKey(tx.counterparty)
  if (exact) {
    const hits = payers.filter((p) => p.payer_key === exact)
    if (hits.length) return [...new Set(hits.map((p) => p.resident_id))]
  }
  const present = new Set([...payerTokens(tx.counterparty), ...payerTokens(tx.description)])
  if (present.size === 0) return []
  const hits = payers.filter((p) => {
    const tokens = p.payer_key.split(' ')
    // A single token inside free text is too weak to identify a payer.
    return tokens.length >= 2 && tokens.every((t) => present.has(t))
  })
  return [...new Set(hits.map((p) => p.resident_id))]
}
