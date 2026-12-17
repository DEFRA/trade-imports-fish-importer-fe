import { createJourneyStore } from './journey-store.js'

const ttl = 60000

describe('#createJourneyStore', () => {
  describe('with Redis', () => {
    let redis
    let store

    beforeEach(() => {
      redis = { get: vi.fn(), set: vi.fn(), eval: vi.fn() }
      store = createJourneyStore(ttl, () => redis)
    })

    test('reads the current journey from the session key', async () => {
      const current = { id: 'draft-1', organisationId: 'org', saved: true }
      redis.get.mockResolvedValue(
        JSON.stringify({ current, started: { 'draft-1': true } })
      )

      await expect(store.get('session-1')).resolves.toEqual(current)
      expect(redis.get).toHaveBeenCalledWith('notification-journey:session-1')
    })

    test('returns null when the session has no journey', async () => {
      redis.get.mockResolvedValue(null)

      await expect(store.get('session-1')).resolves.toBeNull()
    })

    test('initialises the journey only if the session key does not exist', async () => {
      const current = { id: 'draft-1', organisationId: 'org', saved: true }

      await store.initialize('session-1', current, ['draft-1'])

      expect(redis.set).toHaveBeenCalledWith(
        'notification-journey:session-1',
        JSON.stringify({ current, started: { 'draft-1': true } }),
        'PX',
        ttl,
        'NX'
      )
    })

    test.each([
      [1, true],
      [0, false]
    ])(
      'atomically starts a draft and reports %s from Redis as %s',
      async (result, started) => {
        redis.eval.mockResolvedValue(result)

        await expect(store.start('session-1', 'draft-1', 'org')).resolves.toBe(
          started
        )
        expect(redis.eval).toHaveBeenCalledWith(
          expect.any(String),
          1,
          'notification-journey:session-1',
          'draft-1',
          'org',
          ttl
        )
      }
    )
  })

  describe('in memory', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    test('forgets a journey once its time to live has passed', async () => {
      vi.useFakeTimers()
      const store = createJourneyStore(ttl)

      await expect(store.start('session-1', 'draft-1', 'org')).resolves.toBe(
        true
      )
      await expect(store.start('session-1', 'draft-1', 'org')).resolves.toBe(
        false
      )

      vi.advanceTimersByTime(ttl)

      await expect(store.get('session-1')).resolves.toBeNull()
      await expect(store.start('session-1', 'draft-1', 'org')).resolves.toBe(
        true
      )
    })
  })
})
