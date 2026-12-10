import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import {
  getCached,
  setCached,
  evictOldEntries,
  clearCache,
  MAX_AGE,
  NOOP_MAX_AGE,
  LRU_TOUCH_INTERVAL,
} from './cache'

describe('cache', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2025-01-01'))
    await clearCache()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('should return undefined for uncached text', async () => {
    expect(await getCached('hello', 'zh')).toBeUndefined()
  })

  it('should return cached translation', async () => {
    await setCached('hello', 'zh', '你好')
    expect(await getCached('hello', 'zh')).toBe('你好')
  })

  it('should separate cache by target language', async () => {
    await setCached('hello', 'zh', '你好')
    await setCached('hello', 'ja', 'こんにちは')
    expect(await getCached('hello', 'zh')).toBe('你好')
    expect(await getCached('hello', 'ja')).toBe('こんにちは')
  })

  it('should return undefined for expired entries', async () => {
    await setCached('hello', 'zh', '你好')
    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000)
    expect(await getCached('hello', 'zh')).toBeUndefined()
  })

  it('should evict expired entries by timestamp index', async () => {
    await setCached('old1', 'zh', '旧1')
    await setCached('old2', 'zh', '旧2')

    vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000)
    await setCached('new1', 'zh', '新1')

    await evictOldEntries()

    expect(await getCached('old1', 'zh')).toBeUndefined()
    expect(await getCached('old2', 'zh')).toBeUndefined()
    expect(await getCached('new1', 'zh')).toBe('新1')
  })

  it('should keep fresh entries when evicting', async () => {
    await setCached('a', 'zh', '甲')
    await setCached('b', 'zh', '乙')
    await evictOldEntries()
    expect(await getCached('a', 'zh')).toBe('甲')
    expect(await getCached('b', 'zh')).toBe('乙')
  })

  it('expires noop entries after NOOP_MAX_AGE (24h) while regular entries survive up to MAX_AGE (30d)', async () => {
    await setCached('same', 'zh', 'same', { noop: true })
    await setCached('hello', 'zh', '你好')

    vi.advanceTimersByTime(NOOP_MAX_AGE - 1000)
    expect(await getCached('same', 'zh')).toBe('same')
    expect(await getCached('hello', 'zh')).toBe('你好')

    vi.advanceTimersByTime(2000)
    expect(await getCached('same', 'zh')).toBeUndefined()
    expect(await getCached('hello', 'zh')).toBe('你好')

    vi.advanceTimersByTime(MAX_AGE - NOOP_MAX_AGE - 2000)
    expect(await getCached('hello', 'zh')).toBe('你好')

    // Regular entry was touched when read above, so let's verify a fresh untouched
    // regular entry expires right after MAX_AGE.
    await setCached('untouched', 'zh', '未触碰')
    vi.advanceTimersByTime(MAX_AGE + 1)
    expect(await getCached('untouched', 'zh')).toBeUndefined()
  })

  it('refreshes ts for regular entries hit after LRU_TOUCH_INTERVAL so they survive eviction', async () => {
    await setCached('hot', 'zh', '热门')
    vi.advanceTimersByTime(10 * 60 * 1000)
    await setCached('cold', 'zh', '冷门')

    // Advance past LRU_TOUCH_INTERVAL from 'hot' creation and read 'hot'
    vi.advanceTimersByTime(LRU_TOUCH_INTERVAL)
    expect(await getCached('hot', 'zh')).toBe('热门')

    // Evict down to 1 entry: 'cold' (older ts) should be evicted while 'hot' survives
    await evictOldEntries(1)
    expect(await getCached('hot', 'zh')).toBe('热门')
    expect(await getCached('cold', 'zh')).toBeUndefined()
  })

  it('does not rewrite ts when regular entry is hit within LRU_TOUCH_INTERVAL', async () => {
    await setCached('first', 'zh', '第一')
    vi.advanceTimersByTime(10 * 60 * 1000)
    await setCached('second', 'zh', '第二')

    // Hit 'first' before LRU_TOUCH_INTERVAL has elapsed since its creation
    vi.advanceTimersByTime(LRU_TOUCH_INTERVAL - 20 * 60 * 1000)
    expect(await getCached('first', 'zh')).toBe('第一')

    // Because 'first' was not refreshed, its ts is still older than 'second'
    await evictOldEntries(1)
    expect(await getCached('first', 'zh')).toBeUndefined()
    expect(await getCached('second', 'zh')).toBe('第二')
  })

  it('does not extend noop entry expiry when hit after LRU_TOUCH_INTERVAL', async () => {
    await setCached('noop-key', 'zh', 'noop-key', { noop: true })

    // Hit well after LRU_TOUCH_INTERVAL (at 12h)
    vi.advanceTimersByTime(12 * 60 * 60 * 1000)
    expect(await getCached('noop-key', 'zh')).toBe('noop-key')

    // Advance another 12h + 1ms (24h + 1ms from creation, only 12h + 1ms from hit)
    vi.advanceTimersByTime(12 * 60 * 60 * 1000 + 1)
    expect(await getCached('noop-key', 'zh')).toBeUndefined()
  })

  it('clears noop flag when a key is later overwritten with a regular translation', async () => {
    await setCached('word', 'zh', 'word', { noop: true })
    await setCached('word', 'zh', '词')

    vi.advanceTimersByTime(NOOP_MAX_AGE + 1000)
    expect(await getCached('word', 'zh')).toBe('词')
  })

  it('evicts expired noop entries (>24h) before older valid regular entries when over maxEntries', async () => {
    const DAY = 24 * 60 * 60 * 1000
    // Regular entry created at t=0 (will be 10d old and still valid)
    await setCached('old-regular', 'zh', '旧翻译')

    // Noop entry created at t=8d (will be 2d old > NOOP_MAX_AGE and expired)
    vi.advanceTimersByTime(8 * DAY)
    await setCached('expired-noop', 'zh', 'expired-noop', { noop: true })

    // Recent regular entry created at t=10d
    vi.advanceTimersByTime(2 * DAY)
    await setCached('recent-regular', 'zh', '新翻译')

    // Over maxEntries=2: expired 2d-old noop must be swept first so 10d-old valid regular survives
    await evictOldEntries(2)
    expect(await getCached('old-regular', 'zh')).toBe('旧翻译')
    expect(await getCached('recent-regular', 'zh')).toBe('新翻译')
    expect(await getCached('expired-noop', 'zh')).toBeUndefined()

    // Also verify fallback eviction by ts when count is still > maxEntries after sweeping expired noops
    await clearCache()
    vi.setSystemTime(new Date('2025-02-01'))
    await setCached('old-regular', 'zh', '旧翻译')
    vi.advanceTimersByTime(8 * DAY)
    await setCached('expired-noop', 'zh', 'expired-noop', { noop: true })
    vi.advanceTimersByTime(2 * DAY)
    await setCached('recent-regular', 'zh', '新翻译')

    await evictOldEntries(1)
    expect(await getCached('recent-regular', 'zh')).toBe('新翻译')
    expect(await getCached('old-regular', 'zh')).toBeUndefined()
    expect(await getCached('expired-noop', 'zh')).toBeUndefined()
  })

  it('atomic LRU touch does not resurrect cleared entries or overwrite newer setCached writes', async () => {
    // Case 1: concurrent clearCache must not be resurrected by fire-and-forget LRU touch
    await setCached('cleared', 'zh', '已清除')
    vi.advanceTimersByTime(LRU_TOUCH_INTERVAL + 1000)
    const [hit] = await Promise.all([getCached('cleared', 'zh'), clearCache()])
    expect(hit).toBe('已清除')
    expect(await getCached('cleared', 'zh')).toBeUndefined()

    // Case 2: concurrent setCached must not be overwritten by stale LRU touch
    await setCached('updated', 'zh', '旧值')
    vi.advanceTimersByTime(LRU_TOUCH_INTERVAL + 1000)
    const [oldHit] = await Promise.all([
      getCached('updated', 'zh'),
      setCached('updated', 'zh', '新值'),
    ])
    expect(oldHit).toBe('旧值')
    expect(await getCached('updated', 'zh')).toBe('新值')
  })
})
