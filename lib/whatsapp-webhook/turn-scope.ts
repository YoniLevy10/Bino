/**
 * Per-message scope for the inbound WhatsApp fast path.
 *
 * Memoizes identical reads for the lifetime of one inbound message (held under
 * the phone lock) and drops them on any write to the same table. Also holds
 * work that may finish after the reply but before the lock is released.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getLogger } from '@/lib/shared/logging'

/** `WHATSAPP_FAST_PATH=false` restores the sequential path. */
export function isWhatsAppFastPathEnabled(): boolean {
  return process.env.WHATSAPP_FAST_PATH !== 'false'
}

const CACHED_TABLES = new Set([
  'sessions', 'residents', 'projects', 'tickets', 'pending_selections', 'whatsapp_conversations',
  'whatsapp_messages', 'client_whatsapp_ai_chat', 'automation_messages', 'whatsapp_templates',
  'resident_portal_memberships',
])
/** Not written by the post-insert work; any write here still invalidates. */
const KEPT_AFTER_INSERT = new Set(['whatsapp_templates', 'residents'])
/** Only these conversation reads survive inbox-mirror writes. */
const TAKEOVER_READS = new Set(['id, manager_takeover_until', 'manager_takeover_until'])
const MIRROR_COLUMNS = new Set(['client_id', 'phone', 'resident_id', 'updated_at', 'last_message_at', 'last_message_preview'])
const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string | symbol, any>
type Result = { data?: unknown; error?: unknown }

export type TurnTiming = { startedAt: number; marks: Record<string, number>; dbCalls: number; cacheHits: number; fast: boolean }

export function newTurnTiming(startedAt = Date.now()): TurnTiming {
  return { startedAt, marks: {}, dbCalls: 0, cacheHits: 0, fast: isWhatsAppFastPathEnabled() }
}

/** Records the first offset (ms since receipt) for a stage. */
export function markTiming(t: TurnTiming | undefined, name: string): void {
  if (t && t.marks[name] === undefined) t.marks[name] = Date.now() - t.startedAt
}

/** One line per message. No content and no phone number. */
export function logTurnTiming(t: TurnTiming, requestId: string): void {
  getLogger().warn('WEBHOOK', 'wa_turn_timing', {
    requestId, fast: t.fast, ...t.marks, total: Date.now() - t.startedAt,
    ...(t.fast ? { dbCalls: t.dbCalls, cacheHits: t.cacheHits } : {}),
  })
}

export type TurnScope = {
  db: SupabaseClient
  /** Same client without cache invalidation, for writes known not to affect this sender. */
  quiet: SupabaseClient
  timing: TurnTiming
  /** Conversation id per storage phone. */
  conversations: Map<string, string>
  /** Storage phone whose inbound message this turn stored. */
  inboundStoredFor: string | null
  /** Valid language in the latest pending_selections row, when known. */
  storedLanguage: string | null
  /** Start a read early. Failures surface later on the real call. */
  prefetch(run: () => unknown): void
  defer(work: PromiseLike<unknown>): void
  flush(): Promise<void>
  /** Serializes deferred writes that must land in order. */
  chain(work: () => Promise<unknown>): void
  clearCache(): void
  disableCache(): void
}

const scopes = new WeakMap<object, TurnScope>()

export function turnScopeOf(db: unknown): TurnScope | undefined {
  return db && typeof db === 'object' ? scopes.get(db) : undefined
}

export function createTurnScope(base: SupabaseClient, timing: TurnTiming = newTurnTiming()): TurnScope {
  const cache = new Map<string, Map<string, Promise<Result>>>()
  const writing = new Map<string, number>()
  const windows = new Map<string, number[]>()
  const deferred: Promise<unknown>[] = []
  let tail: Promise<unknown> = Promise.resolve()
  let enabled = true
  const invalidate = (table: string) => cache.delete(table)

  // Rolling time windows computed moments apart in the same turn share one entry.
  const keyPart = (table: string, method: string, args: unknown[]) => {
    if (method === 'gte' && typeof args[1] === 'string' && ISO.test(args[1])) {
      const at = Date.parse(args[1])
      const id = `${table}.${args[0]}`
      const seen = windows.get(id) ?? []
      windows.set(id, seen)
      let anchor = seen.find((s) => Math.abs(s - at) < 2000)
      if (anchor === undefined) seen.push((anchor = at))
      return `${method}${JSON.stringify([args[0], anchor])}`
    }
    return `${method}${JSON.stringify(args)}`
  }

  type State = { key: string; write: boolean; keep: boolean }

  function exec(table: string, state: State, run: () => PromiseLike<Result>): Promise<Result> {
    if (state.write) {
      timing.dbCalls++
      if (state.keep) return Promise.resolve(run())
      invalidate(table)
      writing.set(table, (writing.get(table) ?? 0) + 1)
      return Promise.resolve(run()).finally(() => {
        invalidate(table)
        writing.set(table, (writing.get(table) ?? 1) - 1)
      })
    }
    if ((!enabled && !KEPT_AFTER_INSERT.has(table)) || !CACHED_TABLES.has(table) || writing.get(table)) {
      timing.dbCalls++
      return Promise.resolve(run())
    }
    let entries = cache.get(table)
    if (!entries) cache.set(table, (entries = new Map()))
    const key = state.key
    let hit = entries.get(key)
    if (hit) timing.cacheHits++
    else {
      timing.dbCalls++
      const own = entries
      hit = Promise.resolve(run()).then(
        (r) => {
          if (r?.error) own.delete(key)
          return r
        },
        (e) => {
          own.delete(key)
          throw e
        }
      )
      entries.set(key, hit)
    }
    return hit.then((r) => (r && r.data != null ? { ...r, data: structuredClone(r.data) } : r))
  }

  function wrap(builder: AnyObj, table: string, state: State): AnyObj {
    const proxy: AnyObj = new Proxy(builder, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof prop !== 'string' || typeof value !== 'function') return value
        if (prop === 'then' || prop === 'catch' || prop === 'finally') {
          return (...args: unknown[]) => (exec(table, state, () => target as PromiseLike<Result>) as AnyObj)[prop](...args)
        }
        return (...args: unknown[]) => {
          if (WRITES.has(prop)) {
            state.write = true
            const row = args[0]
            state.keep =
              table === 'whatsapp_conversations' && (prop === 'update' || prop === 'upsert') &&
              !!row && typeof row === 'object' && !Array.isArray(row) &&
              Object.keys(row).every((k) => MIRROR_COLUMNS.has(k))
            if (table === 'pending_selections') scope.storedLanguage = null
            // A resident write may cascade; drop everything.
            if (table === 'residents' || table === 'automation_messages') cache.clear()
            if (!state.keep) invalidate(table)
          } else if (!state.write) {
            if (table === 'whatsapp_conversations' && prop === 'select' && !TAKEOVER_READS.has(String(args[0]))) {
              table = 'whatsapp_conversations#uncached'
            }
            state.key += '|' + keyPart(table, prop, args)
          }
          const next = value.apply(target, args)
          if (next === target) return proxy
          if (next instanceof Promise) return exec(table, state, () => next)
          if (next && typeof next === 'object') return wrap(next, table, state)
          return next
        }
      },
    })
    return proxy
  }

  const client = (caching: boolean): SupabaseClient =>
    new Proxy(base as unknown as AnyObj, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target)
        if (typeof value !== 'function') return value
        if (prop === 'from' && caching) {
          return (table: string, ...rest: unknown[]) => wrap(value.call(target, table, ...rest), table, { key: '', write: false, keep: false })
        }
        if (prop === 'rpc') {
          return (...args: unknown[]) => {
            cache.clear()
            timing.dbCalls++
            return value.apply(target, args)
          }
        }
        return value.bind(target)
      },
    }) as unknown as SupabaseClient

  const scope: TurnScope = {
    db: client(true),
    quiet: client(false),
    timing,
    conversations: new Map(),
    inboundStoredFor: null,
    storedLanguage: null,
    prefetch(run) {
      try {
        Promise.resolve(run()).catch(() => {})
      } catch { /* reported by the real call */ }
    },
    defer(work) {
      deferred.push(Promise.resolve(work).catch(() => {}))
    },
    chain(work) {
      tail = tail.then(work).catch(() => {})
      deferred.push(tail)
    },
    async flush() {
      while (deferred.length) await Promise.all(deferred.splice(0))
    },
    clearCache: () => cache.clear(),
    disableCache() {
      enabled = false
      for (const t of [...cache.keys()]) if (!KEPT_AFTER_INSERT.has(t)) cache.delete(t)
    },
  }
  scopes.set(scope.db, scope)
  return scope
}
