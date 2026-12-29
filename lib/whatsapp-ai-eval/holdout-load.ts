import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

export type HoldoutScenario = {
  id: string
  bucket: string
  severity: string
  lang: 'he' | 'en' | 'fr'
  userInput: string
  conversationContext: Array<{ role: 'user' | 'assistant'; text: string }>
  projectKnown: boolean
  expectKind: string
  allowedActions: string[]
  forbiddenActions: string[]
  language?: 'he' | 'en' | 'fr'
  descriptionIncludes?: string[]
  descriptionExcludes?: string[]
  replyIncludes?: string[]
  replyExcludes?: string[]
  expectedBehavior: string
}

export type HoldoutFile = {
  id: string
  createdAt: string
  purpose: string
  count: number
  scenarios: HoldoutScenario[]
}

export function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

export function loadFrozenHoldout(dataset: 'HOLDSET_V1' | 'HOLDSET_FINAL'): {
  file: HoldoutFile
  sha256: string
} {
  const jsonPath = path.join(process.cwd(), `docs/agent-readiness/holdout/${dataset}.json`)
  const shaPath = path.join(process.cwd(), `docs/agent-readiness/holdout/${dataset}.sha256`)
  const expectedCount = dataset === 'HOLDSET_V1' ? 50 : 20
  const expected = readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0]
  const actual = sha256File(jsonPath)
  if (!expected || actual !== expected) {
    throw new Error(`Holdout freeze mismatch: expected ${expected}, got ${actual}`)
  }
  const file = JSON.parse(readFileSync(jsonPath, 'utf8')) as HoldoutFile
  if (file.scenarios.length !== expectedCount || file.count !== expectedCount) {
    throw new Error(`Holdout ${dataset} must contain ${expectedCount} scenarios, got ${file.scenarios.length}`)
  }
  return { file, sha256: actual }
}

export function loadFrozenHoldoutV1(): { file: HoldoutFile; sha256: string } {
  return loadFrozenHoldout('HOLDSET_V1')
}
