import { type DBSchema, openDB, deleteDB, type IDBPDatabase } from 'idb'

const DB_NAME = 'imp-translate'
const DB_VERSION = 1

export const MAX_ENTRIES = 10000
export const MAX_AGE = 30 * 24 * 60 * 60 * 1000
export const NOOP_MAX_AGE = 24 * 60 * 60 * 1000
export const LRU_TOUCH_INTERVAL = 60 * 60 * 1000

export interface SetCachedOptions {
  noop?: boolean
}

interface CacheEntry {
  key: string
  text: string
  ts: number
  noop?: boolean
}

interface CacheSchema extends DBSchema {
  translations: {
    key: string
    value: CacheEntry
    indexes: { ts: number }
  }
}

let dbPromise: Promise<IDBPDatabase<CacheSchema>> | undefined

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<CacheSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const store = db.createObjectStore('translations', { keyPath: 'key' })
        store.createIndex('ts', 'ts')
      },
    })
  }
  return dbPromise
}

function cacheKey(text: string, targetLang: string): string {
  return `${targetLang}:${text}`
}

async function touchEntry(
  db: IDBPDatabase<CacheSchema>,
  key: string,
  expectedTs: number,
  now: number,
): Promise<void> {
  const tx = db.transaction('translations', 'readwrite')
  const current = await tx.store.get(key)
  if (current && !current.noop && current.ts === expectedTs) {
    await tx.store.put({ ...current, ts: now })
  }
  await tx.done
}

export async function getCached(
  text: string,
  targetLang: string,
): Promise<string | undefined> {
  const db = await getDB()
  const key = cacheKey(text, targetLang)
  const entry = await db.get('translations', key)
  if (!entry) return undefined
  const now = Date.now()
  const maxAge = entry.noop ? NOOP_MAX_AGE : MAX_AGE
  if (now - entry.ts > maxAge) return undefined
  if (!entry.noop && now - entry.ts > LRU_TOUCH_INTERVAL) {
    void touchEntry(db, key, entry.ts, now).catch(() => {})
  }
  return entry.text
}

export async function setCached(
  text: string,
  targetLang: string,
  translated: string,
  options?: SetCachedOptions,
): Promise<void> {
  const db = await getDB()
  const entry: CacheEntry = {
    key: cacheKey(text, targetLang),
    text: translated,
    ts: Date.now(),
  }
  if (options?.noop) entry.noop = true
  await db.put('translations', entry)
}

export async function clearCache(): Promise<void> {
  const db = await getDB()
  await db.clear('translations')
}

export async function evictOldEntries(maxEntries = MAX_ENTRIES): Promise<void> {
  const db = await getDB()
  const now = Date.now()
  const cutoff = now - MAX_AGE
  const tx = db.transaction('translations', 'readwrite')
  const index = tx.store.index('ts')
  let cursor = await index.openCursor(IDBKeyRange.upperBound(cutoff))
  while (cursor) {
    await cursor.delete()
    cursor = await cursor.continue()
  }

  let count = await tx.store.count()
  if (count > maxEntries) {
    const noopCutoff = now - NOOP_MAX_AGE
    let noopCursor = await index.openCursor(IDBKeyRange.upperBound(noopCutoff))
    while (noopCursor) {
      if (noopCursor.value.noop === true) {
        await noopCursor.delete()
        count--
      }
      noopCursor = await noopCursor.continue()
    }

    if (count > maxEntries) {
      let excess = count - maxEntries
      let oldest = await index.openCursor()
      while (oldest && excess > 0) {
        await oldest.delete()
        excess--
        oldest = await oldest.continue()
      }
    }
  }

  await tx.done
  // Legacy DB from idb-keyval era; safe to remove once most users have upgraded
  await deleteDB('imp-translate-cache')
}
