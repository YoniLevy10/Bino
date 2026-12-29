import { describe, expect, it } from 'vitest'
import { findForeignAddress } from '@/lib/whatsapp-ai-chat/address-guard'
import { matchResidentBuilding } from '@/lib/whatsapp-ai-chat/multi-building'

const p = (id: string, address: string) => ({ id, name: address, address, project_code: id })
const own = [p('a', 'מקור חיים 40א')]
const others = [p('b', 'מקור חיים 37'), p('c', 'חלץ 12')]

describe('findForeignAddress', () => {
  it('foreign: bare address read by the model or asked for', () => {
    expect(findForeignAddress({ text: 'דיזנגוף 50', own, others, modelAddress: 'דיזנגוף 50' })).toBeTruthy()
    expect(findForeignAddress({ text: 'דיזנגוף 50', own, others, askedForBuilding: true })).toBeTruthy()
  })
  it.each(['מקור חיים 50', 'יש נזילה בלובי ברחוב דיזנגוף 50', 'המעלית במקור חיים 37 תקועה', 'תקלה בחלץ 12 בלובי'])('foreign: %s', (text) => {
    expect(findForeignAddress({ text, own, others })).toBeTruthy()
  })
  it.each([
    'מקור חיים 40', 'במקור חיים 40א', 'קומה 3', 'בקומה 3', 'דירה 12', 'חניה 14', 'מעלית 2',
    'הנורה בקומה 3 ליד דירה 12 לא עובדת', 'המעלית תקועה כבר 3 ימים', 'floor 3', 'apartment 12',
    'בחניון 2', 'במסדרון 3', 'מפלס 2', 'גנרטור 1', 'תיבת דואר 12', 'הכניסה 2', 'בית 40', 'garage 2',
  ])('not foreign: %s', (text) => {
    expect(findForeignAddress({ text, own, others })).toBeNull()
  })
  it('ignores model addresses that are floors or invented', () => {
    expect(findForeignAddress({ text: 'אין אור בקומה 3', own, modelAddress: 'קומה 3', modelSaysOther: true })).toBeNull()
    expect(findForeignAddress({ text: 'אין אור כבר 3 ימים', own, modelAddress: 'הרצל 8', modelSaysOther: true })).toBeNull()
  })
  it('accepts a transliteration of the own address', () => {
    expect(findForeignAddress({ text: 'leak at Mekor Haim 40', own, others, modelAddress: 'Mekor Haim 40', modelSaysOther: false })).toBeNull()
    expect(findForeignAddress({ text: 'leak at Dizengoff 40', own, others, modelAddress: 'Dizengoff 40', modelSaysOther: true })).toBeTruthy()
  })
  it('multi-building choice rejects another number on the same street', () => {
    expect(matchResidentBuilding('מקור חיים 41', [own[0], others[1]], true)).toBeNull()
    expect(matchResidentBuilding('מקור חיים 40', [own[0], others[1]], true)?.project.id).toBe('a')
  })
})
