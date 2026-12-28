export const TRADES: Array<{ key: string; label: string; hints: string[] }> = [
  { key: 'lighting', label: 'תאורה', hints: ['תאור', 'חשמל'] },
  { key: 'plumbing', label: 'אינסטלציה', hints: ['אינסטל', 'שרברב', 'ביוב'] },
  { key: 'elevator', label: 'מעלית', hints: ['מעלית', 'מעליות'] },
  { key: 'hvac', label: 'מיזוג', hints: ['מזגן', 'מיזוג'] },
  { key: 'electrical', label: 'חשמל', hints: ['חשמל'] },
  { key: 'door_gate', label: 'דלת / שער', hints: ['מנעול', 'אינטרקום', 'דלת', 'שער', 'מסגר'] },
  { key: 'cleaning', label: 'ניקיון', hints: ['ניקיון', 'נקיון'] },
]

export const TRADE_KEYS = TRADES.map((t) => t.key)

export function tradeMatches(topic: string | null, trade: string | null | undefined): boolean {
  if (!topic || !trade) return false
  if (trade === topic) return true
  return Boolean(TRADES.find((t) => t.key === topic)?.hints.some((h) => trade.includes(h)))
}
