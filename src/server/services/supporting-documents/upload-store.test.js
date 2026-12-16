import { randomUUID } from 'node:crypto'

import CatboxRedis from '@hapi/catbox-redis'
import { Redis } from 'ioredis'

import {
  createUploadStore,
  UploadStoreContentionError
} from './upload-store.js'

const ttl = 60000
const segment = 'supporting-document-uploads'
const legacyKey = (draftId) => `${segment}:${draftId}`
const stateKey = (draftId) => `supporting-document-upload-state:${draftId}`

async function expectStaleRestoreToBeIgnored(store) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
  try {
    const draftId = 'same-millisecond'
    await store.set(draftId, [])
    const { token } = await store.snapshot(draftId)
    await store.set(draftId, [{ uploadId: 'removed' }])
    await store.set(draftId, [])

    await expect(
      store.update(draftId, (records, currentToken) =>
        currentToken === token ? [{ uploadId: 'stale' }] : records
      )
    ).resolves.toEqual([])
  } finally {
    clock.mockRestore()
  }
}

// Emulates the commands the store and catbox-redis use, so the Redis path runs without a server.
function fakeRedis() {
  const values = new Map()
  return {
    values,
    get: async (name) => values.get(name) ?? null,
    psetex: async (name, _ms, value) => values.set(name, value),
    eval: async (_script, _keys, name, expected, value) => {
      if ((values.get(name) ?? '') !== expected) {
        return 0
      }
      values.set(name, value)
      return 1
    }
  }
}

// An instance from before this store, which reads and writes whole Catbox records.
async function olderInstance(client) {
  const catbox = new CatboxRedis.Engine({ client })
  await catbox.start()
  return {
    get: async (draftId) => (await catbox.get({ segment, id: draftId }))?.item,
    set: (draftId, records) =>
      catbox.set({ segment, id: draftId }, records, ttl)
  }
}

describe('upload store', () => {
  describe.each([
    ['memory', () => createUploadStore(ttl)],
    [
      'redis client',
      () => {
        const client = fakeRedis()
        return createUploadStore(ttl, () => client)
      }
    ]
  ])('%s', (_name, createStore) => {
    test('applies each change to the latest records', async () => {
      const store = createStore()
      await store.set('draft-1', [{ uploadId: 'upload-1' }])

      await store.update('draft-1', (records) => [
        ...records,
        { uploadId: 'upload-2' }
      ])

      expect(await store.get('draft-1')).toEqual([
        { uploadId: 'upload-1' },
        { uploadId: 'upload-2' }
      ])
      expect(await store.get('draft-2')).toBeNull()
    })

    test('changes the token on every write but not on a no-op change', async () => {
      const store = createStore()
      await store.set('draft-1', [])
      const { token } = await store.snapshot('draft-1')

      await store.update('draft-1', (records) => records)
      expect((await store.snapshot('draft-1')).token).toBe(token)

      await store.update('draft-1', () => [{ uploadId: 'upload-1' }])
      expect((await store.snapshot('draft-1')).token).not.toBe(token)
    })

    test('ignores a stale restore after same-millisecond writes', async () => {
      await expectStaleRestoreToBeIgnored(createStore())
    })

    test('keeps every change from overlapping updates', async () => {
      const store = createStore()
      await store.set('draft-1', [])

      await Promise.all(
        ['upload-1', 'upload-2', 'upload-3'].map((uploadId) =>
          store.update('draft-1', (records) => [...records, { uploadId }])
        )
      )

      expect(
        (await store.get('draft-1')).map(({ uploadId }) => uploadId).sort()
      ).toEqual(['upload-1', 'upload-2', 'upload-3'])
    })
  })

  describe('memory', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    test('forgets records after the ttl', async () => {
      vi.useFakeTimers()
      const store = createUploadStore(ttl)
      await store.set('draft-1', [{ uploadId: 'upload-1' }])

      vi.advanceTimersByTime(ttl)

      expect(await store.get('draft-1')).toBeNull()
    })
  })

  describe('redis client', () => {
    test('moves a record from an older instance and stops older instances using it', async () => {
      const client = fakeRedis()
      const older = await olderInstance(client)
      await older.set('draft-1', [{ uploadId: 'upload-1' }])
      const store = createUploadStore(ttl, () => client)

      await store.update('draft-1', (records) => [
        ...records,
        { uploadId: 'upload-2' }
      ])

      expect(await store.get('draft-1')).toEqual([
        { uploadId: 'upload-1' },
        { uploadId: 'upload-2' }
      ])
      await expect(older.get('draft-1')).rejects.toThrow(
        'Incorrect envelope structure'
      )
    })

    test('stops older instances using a draft from its first write', async () => {
      const client = fakeRedis()
      const older = await olderInstance(client)

      await createUploadStore(ttl, () => client).set('draft-1', [
        { uploadId: 'upload-1' }
      ])

      await expect(older.get('draft-1')).rejects.toThrow(
        'Incorrect envelope structure'
      )
    })

    test('keeps an older write that lands after the move when nothing newer was written', async () => {
      const client = fakeRedis()
      const older = await olderInstance(client)
      await older.set('draft-1', [{ uploadId: 'upload-1' }])
      const store = createUploadStore(ttl, () => client)
      const staleRead = await older.get('draft-1')
      expect(await store.get('draft-1')).toEqual(staleRead)

      // The older request read before the move, then removed a pending file.
      await older.set('draft-1', [
        { uploadId: 'upload-1', removedFileIds: ['file-1'] }
      ])

      expect(await store.get('draft-1')).toEqual([
        { uploadId: 'upload-1', removedFileIds: ['file-1'] }
      ])
      await expect(older.get('draft-1')).rejects.toThrow(
        'Incorrect envelope structure'
      )
    })

    test('drops both copies when an older write lands over a newer change', async () => {
      const client = fakeRedis()
      const older = await olderInstance(client)
      const saved = [
        { uploadId: 'upload-1', saved: true, files: [{ fileId: 'file-1' }] },
        { uploadId: 'upload-2', saved: true, files: [{ fileId: 'file-2' }] }
      ]
      await older.set('draft-1', saved)
      const store = createUploadStore(ttl, () => client)
      const staleRead = await older.get('draft-1')
      // A newer instance removes file-1 after deleting it in the BE.
      await store.update('draft-1', (records) =>
        records.filter(({ uploadId }) => uploadId !== 'upload-1')
      )

      // The older request read before the move and writes its whole snapshot back.
      await older.set('draft-1', staleRead)

      // Neither copy can be trusted, so the caller restores from the BE.
      const { records, token } = await store.snapshot('draft-1')
      expect(records).toBeNull()
      await expect(older.get('draft-1')).rejects.toThrow(
        'Incorrect envelope structure'
      )

      await older.set('draft-1', staleRead)
      expect(await store.get('draft-1')).toBeNull()

      await store.update('draft-1', (latest, latestToken) =>
        latestToken === token ? [{ uploadId: 'restored' }] : latest
      )
      expect(await store.get('draft-1')).toEqual([{ uploadId: 'restored' }])
    })

    test('ignores an expired envelope', async () => {
      const client = fakeRedis()
      client.values.set(
        legacyKey('draft-1'),
        JSON.stringify({
          item: [{ uploadId: 'upload-1' }],
          stored: Date.now() - ttl,
          ttl
        })
      )

      expect(await createUploadStore(ttl, () => client).get('draft-1')).toBe(
        null
      )
    })

    test('retries a contended write on the latest records', async () => {
      const client = fakeRedis()
      const store = createUploadStore(ttl, () => client)
      const competitor = createUploadStore(ttl, () => client)
      await store.set('draft-1', [])
      const compareAndSet = client.eval
      let competed = false
      client.eval = async (...args) => {
        if (!competed) {
          competed = true
          await competitor.update('draft-1', (records) => [
            ...records,
            { uploadId: 'upload-2' }
          ])
        }
        return compareAndSet(...args)
      }

      await store.update('draft-1', (records) => [
        ...records,
        { uploadId: 'upload-1' }
      ])

      expect(await store.get('draft-1')).toEqual([
        { uploadId: 'upload-2' },
        { uploadId: 'upload-1' }
      ])
    })

    test('gives up after bounded retries without overwriting the competing write', async () => {
      const client = fakeRedis()
      const store = createUploadStore(ttl, () => client)
      await store.set('draft-1', [])
      const compareAndSet = client.eval
      let competitorWrites = 0
      client.eval = async (script, keys, name, expected, value, ms) => {
        if (
          name === stateKey('draft-1') &&
          JSON.parse(value).item.some((r) => r.uploadId === 'upload-1')
        ) {
          competitorWrites++
          await compareAndSet(
            script,
            keys,
            name,
            expected,
            JSON.stringify({
              item: [{ uploadId: `competitor-${competitorWrites}` }],
              stored: Date.now(),
              ttl
            }),
            ms
          )
        }
        return compareAndSet(script, keys, name, expected, value, ms)
      }

      await expect(
        store.update('draft-1', (records) => [
          ...records,
          { uploadId: 'upload-1' }
        ])
      ).rejects.toBeInstanceOf(UploadStoreContentionError)

      expect(competitorWrites).toBe(5)
      expect(await store.get('draft-1')).toEqual([{ uploadId: 'competitor-5' }])
    })
  })

  // Needs a real Redis server, for example REDIS_TEST_HOST=127.0.0.1.
  describe.skipIf(!process.env.REDIS_TEST_HOST)('real redis', () => {
    const keyPrefix = `upload-store-test-${randomUUID()}:`
    const clients = []
    const connect = () => {
      const client = new Redis({
        host: process.env.REDIS_TEST_HOST,
        port: Number(process.env.REDIS_TEST_PORT ?? 6379),
        keyPrefix
      })
      clients.push(client)
      return client
    }

    afterAll(async () => {
      const keys = await clients[0].keys(`${keyPrefix}*`)
      await Promise.all(
        keys.map((name) => clients[0].del(name.slice(keyPrefix.length)))
      )
      await Promise.all(clients.map((client) => client.quit()))
    })

    test('ignores a stale restore after same-millisecond writes', async () => {
      const client = connect()
      await expectStaleRestoreToBeIgnored(createUploadStore(ttl, () => client))
    })

    test('instances on separate connections keep both overlapping changes', async () => {
      const first = connect()
      const second = connect()
      const store = createUploadStore(ttl, () => first)
      const competitor = createUploadStore(ttl, () => second)
      await store.set('draft-1', [])
      const compareAndSet = first.eval.bind(first)
      let competed = false
      first.eval = async (...args) => {
        if (!competed) {
          competed = true
          await competitor.update('draft-1', (records) => [
            ...records,
            { uploadId: 'upload-2' }
          ])
        }
        return compareAndSet(...args)
      }

      await store.update('draft-1', (records) => [
        ...records,
        { uploadId: 'upload-1' }
      ])

      expect(await competitor.get('draft-1')).toEqual([
        { uploadId: 'upload-2' },
        { uploadId: 'upload-1' }
      ])
      expect(await second.pttl(stateKey('draft-1'))).toBeGreaterThan(0)
      // Older instances stay locked out for at least as long as the records live.
      expect(await second.pttl(legacyKey('draft-1'))).toBeGreaterThan(
        await second.pttl(stateKey('draft-1'))
      )
    })

    test('many concurrent instances each keep their change', async () => {
      const stores = Array.from({ length: 4 }, () => {
        const client = connect()
        return createUploadStore(ttl, () => client)
      })
      await stores[0].set('draft-2', [])

      await Promise.all(
        stores.map((store, index) =>
          store.update('draft-2', (records) => [
            ...records,
            { uploadId: `upload-${index}` }
          ])
        )
      )

      expect(
        (await stores[0].get('draft-2')).map(({ uploadId }) => uploadId).sort()
      ).toEqual(['upload-0', 'upload-1', 'upload-2', 'upload-3'])
    })

    test('moves catbox-redis records and locks out an older instance on another connection', async () => {
      const older = await olderInstance(connect())
      await older.set('draft-3', [{ uploadId: 'old' }])
      const store = createUploadStore(ttl, () => connect())

      await store.update('draft-3', (records) => [
        ...records,
        { uploadId: 'new' }
      ])

      expect(await store.get('draft-3')).toEqual([
        { uploadId: 'old' },
        { uploadId: 'new' }
      ])
      await expect(older.get('draft-3')).rejects.toThrow(
        'Incorrect envelope structure'
      )
    })

    test('drops both copies when an older instance overwrites a newer change', async () => {
      const older = await olderInstance(connect())
      await older.set('draft-4', [
        { uploadId: 'upload-1' },
        { uploadId: 'upload-2' }
      ])
      const store = createUploadStore(ttl, () => connect())
      const staleRead = await older.get('draft-4')
      await store.update('draft-4', (records) => records.slice(1))

      await older.set('draft-4', staleRead)

      expect(await store.get('draft-4')).toBeNull()
      await expect(older.get('draft-4')).rejects.toThrow(
        'Incorrect envelope structure'
      )
    })
  })
})
