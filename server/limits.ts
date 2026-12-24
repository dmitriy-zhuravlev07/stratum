/*
 * Keeping within each source's free limits. All counters are per proxy process, which is what the
 * sources see: one IP. A source that is over budget or resting is skipped and the chain moves on to
 * the next one; only the per-second gate makes a request wait, and only briefly.
 */

/** At most one request per `intervalMs`; callers queue for their slot, but only for so long. */
export class Gate {
  private next = 0
  private readonly intervalMs: number
  constructor(intervalMs: number) {
    this.intervalMs = intervalMs
  }
  /** waits for a slot and takes it; false (without waiting) if the slot is further than `maxWaitMs` away */
  async acquire(maxWaitMs: number) {
    const now = Date.now()
    const slot = Math.max(now, this.next)
    if (slot - now > maxWaitMs) return false
    this.next = slot + this.intervalMs
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now))
    return true
  }
}

/** At most `limit` requests in any 60 s, however they bunch up: for sources that count by the minute. */
export class PerMinute {
  private taken: number[] = []
  readonly limit: number
  constructor(limit: number) {
    this.limit = limit
  }
  has(now = Date.now()) {
    this.taken = this.taken.filter((t) => now - t < 60_000)
    return this.taken.length < this.limit
  }
  spend(now = Date.now()) {
    this.taken.push(now)
  }
}

/** Takes a slot in every one of them, or in none; false if one is full. */
export function takeAll(...limits: PerMinute[]) {
  if (!limits.every((l) => l.has())) return false
  for (const l of limits) l.spend()
  return true
}

/** A daily allowance that resets at 00:00 UTC. */
export class DailyQuota {
  private day = ''
  private used = 0
  readonly limit: number
  constructor(limit: number) {
    this.limit = limit
  }
  private roll() {
    const today = new Date().toISOString().slice(0, 10)
    if (today !== this.day) {
      this.day = today
      this.used = 0
    }
  }
  left() {
    this.roll()
    return this.limit - this.used
  }
  has(cost: number) {
    return this.left() >= cost
  }
  spend(cost: number) {
    this.roll()
    this.used += cost
  }
}

/** After a failure the source rests for a while; each failure in a row doubles the rest, up to 5 min. */
export class Backoff {
  private failures = 0
  private until = 0
  lastError = ''
  resting(now = Date.now()) {
    return now < this.until
  }
  restsFor(now = Date.now()) {
    return Math.max(0, this.until - now)
  }
  ok() {
    this.failures = 0
    this.until = 0
    this.lastError = ''
  }
  fail(reason: string, minMs = 10_000) {
    this.failures++
    this.lastError = reason
    this.until = Date.now() + Math.min(300_000, Math.max(minMs, 10_000 * 2 ** (this.failures - 1)))
  }
}

/** Remembers results for a while and merges identical requests that arrive while one is in flight. */
export class Cache<T> {
  private store = new Map<string, { value: T; at: number }>()
  private flying = new Map<string, Promise<T>>()
  private readonly max: number
  constructor(max = 200) {
    this.max = max
  }
  /** the stored value if younger than `ttlMs` */
  fresh(key: string, ttlMs: number) {
    const hit = this.store.get(key)
    return hit && Date.now() - hit.at < ttlMs ? hit : undefined
  }
  /** the stored value of any age: better than nothing when every source is down */
  any(key: string) {
    return this.store.get(key)
  }
  async get(key: string, ttlMs: number, load: () => Promise<T>): Promise<{ value: T; at: number }> {
    const hit = this.fresh(key, ttlMs)
    if (hit) return hit
    let p = this.flying.get(key)
    if (!p) {
      p = load().finally(() => this.flying.delete(key))
      this.flying.set(key, p)
    }
    const value = await p
    const entry = { value, at: Date.now() }
    this.store.set(key, entry)
    if (this.store.size > this.max) this.store.delete(this.store.keys().next().value!)
    return entry
  }
}

/**
 * At most `limit` requests a minute from one visitor. The app itself asks a few dozen times a
 * minute at most; this only stops a script from spending the whole day's upstream allowance for
 * everyone. Fixed one-minute windows: simple, and precise enough for that.
 */
export class PerClient {
  private windows = new Map<string, { start: number; n: number }>()
  private readonly limit: number
  constructor(limit: number) {
    this.limit = limit
  }
  /** counts the request; the seconds to wait if it is over the limit, else 0 */
  take(client: string, now = Date.now()) {
    let w = this.windows.get(client)
    if (!w || now - w.start >= 60_000) {
      if (this.windows.size > 10_000) this.sweep(now)
      w = { start: now, n: 0 }
      this.windows.set(client, w)
    }
    w.n++
    return w.n > this.limit ? Math.ceil((w.start + 60_000 - now) / 1000) : 0
  }
  private sweep(now: number) {
    for (const [k, w] of this.windows) if (now - w.start >= 60_000) this.windows.delete(k)
  }
}
