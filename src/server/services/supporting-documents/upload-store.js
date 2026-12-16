import { randomUUID } from 'node:crypto'

import { createLogger } from '#/server/common/helpers/logging/logger.js'

const maxAttempts = 5

// One EVAL, so no WATCH state is shared on the connection and it works on a cluster.
const compareAndSetScript = `
if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then
  return 0
end
redis.call('PSETEX', KEYS[1], ARGV[3], ARGV[2])
return 1
`

export class UploadStoreContentionError extends Error {
  constructor(draftId) {
    super(`Supporting document uploads changed concurrently for ${draftId}`)
    this.name = 'UploadStoreContentionError'
  }
}

function redisBackend(redisClient) {
  return {
    read: (key) => redisClient().get(key),
    async compareAndSet(key, expected, value, ttl) {
      const set = await redisClient().eval(
        compareAndSetScript,
        1,
        key,
        expected ?? '',
        value,
        ttl
      )
      return set === 1
    }
  }
}

function memoryBackend() {
  const entries = new Map()
  return {
    read(key) {
      const entry = entries.get(key)
      return entry && entry.expiresAt > Date.now() ? entry.raw : null
    },
    compareAndSet(key, expected, value, ttl) {
      if ((this.read(key) ?? null) !== (expected ?? null)) {
        return false
      }
      clearTimeout(entries.get(key)?.timer)
      const timer = setTimeout(() => entries.delete(key), ttl).unref()
      entries.set(key, { raw: value, expiresAt: Date.now() + ttl, timer })
      return true
    }
  }
}

// Older instances read and write whole Catbox records under this key.
const legacySegment = 'supporting-document-uploads'
const stateSegment = 'supporting-document-upload-state'
// Catbox rejects a record without `stored`, so an older instance fails before it can write.
const fence = JSON.stringify({ movedTo: stateSegment })
// Older instances stay locked out for as long as the moved records can live.
const fenceGraceMs = 60000

function liveEnvelope(raw) {
  let envelope
  try {
    envelope = raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
  return envelope?.stored && envelope.stored + envelope.ttl > Date.now()
    ? envelope
    : null
}

// Catbox treats a record without an item as missing, so only these can hold older writes.
const legacyRecord = (raw) => {
  const envelope = liveEnvelope(raw)
  return envelope?.item == null ? null : envelope
}

function keysOf(draftId) {
  const id = encodeURIComponent(draftId)
  return { state: `${stateSegment}:${id}`, legacy: `${legacySegment}:${id}` }
}

function stateValue(item, ttl, origin) {
  return JSON.stringify({
    item,
    revision: randomUUID(),
    stored: Date.now(),
    ttl,
    ...(origin && { origin })
  })
}

function migrationValue(state, legacy, ttl) {
  // Take an older write only when it beat every newer change.
  if (!state || state.origin === 'legacy') {
    return stateValue(legacy.item, ttl, 'legacy')
  }
  // Otherwise neither copy is trustworthy. Reset once so the caller restores from the BE.
  return state.origin === 'reset' ? null : stateValue(null, ttl, 'reset')
}

async function readDraft(backend, keys) {
  const raw = (await backend.read(keys.state)) ?? null
  const legacyRaw = (await backend.read(keys.legacy)) ?? null
  return {
    raw,
    legacyRaw,
    legacy: legacyRecord(legacyRaw),
    state: liveEnvelope(raw)
  }
}

// Returns the current state once no live older record sits beside it.
async function settle(backend, draftId, ttl) {
  const keys = keysOf(draftId)
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { raw, legacyRaw, state, legacy } = await readDraft(backend, keys)
    if (!legacy) {
      return { raw, item: state?.item ?? null }
    }
    const next = migrationValue(state, legacy, ttl)
    if (next) {
      if (!(await backend.compareAndSet(keys.state, raw, next, ttl))) {
        continue
      }
      if (state && state.origin !== 'legacy') {
        createLogger().warn(
          { draftId },
          'An older instance overwrote newer supporting document uploads, so they are restored from the BE'
        )
      }
    }
    await backend.compareAndSet(
      keys.legacy,
      legacyRaw,
      fence,
      ttl + fenceGraceMs
    )
  }
  throw new UploadStoreContentionError(draftId)
}

/**
 * Per-draft supporting document upload records.
 * update() applies a pure change to the latest records and writes it only if nothing else
 * wrote since it read them, re-running the change on conflict.
 * Records still under the older Catbox key are moved on first read, and that key is fenced so
 * older instances fail rather than overwrite during a rolling deployment.
 */
export function createUploadStore(ttl, redisClient) {
  const backend = redisClient ? redisBackend(redisClient) : memoryBackend()

  async function fenceLegacy(draftId) {
    const { legacy } = keysOf(draftId)
    const raw = (await backend.read(legacy)) ?? null
    return (
      !legacyRecord(raw) &&
      backend.compareAndSet(legacy, raw, fence, ttl + fenceGraceMs)
    )
  }

  async function write(draftId, change) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const { raw, item: current } = await settle(backend, draftId, ttl)
      const next = change(current, raw)
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return current
      }
      // Fence first, so no older instance can start from the old key once this state exists.
      if (!(await fenceLegacy(draftId))) {
        continue
      }
      const value = stateValue(next, ttl)
      if (await backend.compareAndSet(keysOf(draftId).state, raw, value, ttl)) {
        return JSON.parse(value).item
      }
    }
    throw new UploadStoreContentionError(draftId)
  }

  return {
    async get(draftId) {
      return (await settle(backend, draftId, ttl)).item
    },
    // The token changes on every write, so a caller can tell whether its read is still current.
    async snapshot(draftId) {
      const { raw, item } = await settle(backend, draftId, ttl)
      return { records: item, token: raw }
    },
    update: write,
    set: (draftId, records) => write(draftId, () => records)
  }
}
