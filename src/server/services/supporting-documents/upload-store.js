import { randomUUID } from 'node:crypto'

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

const keyOf = (draftId) =>
  `supporting-document-upload-state:${encodeURIComponent(draftId)}`

// Each write stores a unique revision, so identical records written again still change the token.
function stateValue(item) {
  return JSON.stringify({ item, revision: randomUUID() })
}

function itemOf(raw) {
  try {
    return (raw && JSON.parse(raw).item) ?? null
  } catch {
    return null
  }
}

/**
 * Per-draft supporting document upload records.
 * update() applies a pure change to the latest records and writes it only if nothing else
 * wrote since it read them, re-running the change on conflict.
 */
export function createUploadStore(ttl, redisClient) {
  const backend = redisClient ? redisBackend(redisClient) : memoryBackend()

  async function read(draftId) {
    const raw = (await backend.read(keyOf(draftId))) ?? null
    return { raw, item: itemOf(raw) }
  }

  async function write(draftId, change) {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const { raw, item: current } = await read(draftId)
      const next = change(current, raw)
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return current
      }
      const value = stateValue(next)
      if (await backend.compareAndSet(keyOf(draftId), raw, value, ttl)) {
        return JSON.parse(value).item
      }
    }
    throw new UploadStoreContentionError(draftId)
  }

  return {
    async get(draftId) {
      return (await read(draftId)).item
    },
    // The token changes on every write, so a caller can tell whether its read is still current.
    async snapshot(draftId) {
      const { raw, item } = await read(draftId)
      return { records: item, token: raw }
    },
    update: write,
    set: (draftId, records) => write(draftId, () => records)
  }
}
