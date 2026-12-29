import { describe, expect, it } from 'vitest'
import { dueAtFromSchedule, scheduleFromDueAt } from '@/lib/maintenance/maintenance-schedule'

describe('dueAtFromSchedule', () => {
  it('picks the next weekly weekday at the chosen time', () => {
    const now = new Date(2026, 11, 29, 15, 0, 0) // Tuesday
    const due = new Date(
      dueAtFromSchedule(
        'weekly',
        { weekday: '3', monthDay: '1', time: '09:00', date: '2026-12-29' },
        now
      )
    )
    expect(due.getDay()).toBe(3)
    expect(due.getHours()).toBe(9)
    expect(due.getDate()).toBe(30)
  })

  it('reads weekday and time back from a due date', () => {
    const schedule = scheduleFromDueAt(new Date(2026, 11, 30, 9, 0, 0).toISOString())
    expect(schedule.weekday).toBe('3')
    expect(schedule.time).toBe('09:00')
  })
})
