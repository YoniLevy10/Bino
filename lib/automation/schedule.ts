import { uiCountry, uiTimeZone } from '@/lib/i18n/runtime'
const TZ = 'Asia/Jerusalem'

export function israelParts(now = new Date(), timeZone = uiTimeZone()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    weekday: days.indexOf(get('weekday')),
  }
}

const HOLIDAYS: Record<string, number[]> = {
  Tishri: [1, 2, 10, 15, 22],
  Nisan: [15, 21],
  Sivan: [6],
}

function hebrewDate(d: Date) {
  const parts = new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: TZ, month: 'long', day: 'numeric' }).formatToParts(d)
  return {
    month: parts.find((p) => p.type === 'month')?.value ?? '',
    day: Number(parts.find((p) => p.type === 'day')?.value),
  }
}

/** Jewish holidays observed in Israel, plus Independence Day. */
export function isIsraeliHoliday(d: Date): boolean {
  const { month, day } = hebrewDate(d)
  if (HOLIDAYS[month]?.includes(day)) return true
  if (month === 'Iyar') {
    const wd = israelParts(d).weekday
    // Independence Day moves off Friday, Saturday and Monday.
    if (day === 5 && ![5, 6, 1].includes(wd)) return true
    if (day === 4 && wd === 4) return true
    if (day === 3 && wd === 4) return true
    if (day === 6 && wd === 2) return true
  }
  return false
}

/**
 * Automatic messages go out 08:00-20:00 Israel time, until 13:00 on Friday and
 * holiday eves, and never on Saturday or holidays.
 */
export function isMessagingWindow(now = new Date()): boolean {
  const { hour, weekday } = israelParts(now)
  if (uiCountry() === 'US') return weekday >= 1 && weekday <= 5 && hour >= 9 && hour < 19
  if (weekday === 6 || hour < 8 || hour >= 20 || isIsraeliHoliday(now)) return false
  const eve = weekday === 5 || isIsraeliHoliday(new Date(now.getTime() + 86_400_000))
  return !eve || hour < 13
}

export function nextMessagingWindow(now = new Date()): Date {
  let t = new Date(now)
  for (let i = 0; i < 24 * 14; i++) {
    if (isMessagingWindow(t)) return t
    t = new Date(Math.floor(t.getTime() / 3_600_000 + 1) * 3_600_000)
  }
  return t
}

/** Convert an Israel wall-clock time to a Date. */
export function israelTime(date: string, hour: number, minute = 0): Date {
  const guess = new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`)
  const p = israelParts(guess)
  const shown = Date.parse(`${p.date}T${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:00Z`)
  return new Date(guess.getTime() - (shown - guess.getTime()))
}

export function formatIsraelSlot(d: Date | string): string {
  // Canonical Hebrew; outbound messages localize it per recipient.
  return new Date(d).toLocaleString('he-IL', {
    timeZone: uiTimeZone(),
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
