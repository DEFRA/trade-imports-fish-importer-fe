import { EventEmitter } from 'node:events'

import { vi } from 'vitest'

import { Cluster, Redis } from 'ioredis'

import { config } from '#/config/config.js'
import { createLogger } from './logging/logger.js'
import { buildRedisClient } from './redis-client.js'

vi.mock('ioredis', () => ({
  ...vi.importActual('ioredis'),
  Cluster: vi.fn(function () {
    return new EventEmitter()
  }),
  Redis: vi.fn(function () {
    return new EventEmitter()
  })
}))

vi.mock('./logging/logger.js', () => {
  const logger = { info: vi.fn(), error: vi.fn() }
  return { createLogger: () => logger }
})

describe('#buildRedisClient', () => {
  describe('When Redis Single InstanceCache is requested', () => {
    beforeEach(() => {
      buildRedisClient(config.get('redis'))
    })

    test('Should instantiate a single Redis client', () => {
      expect(Redis).toHaveBeenCalledWith({
        db: 0,
        enableReadyCheck: false,
        host: '127.0.0.1',
        keyPrefix: 'trade-imports-fish-importer-fe:',
        port: 6379
      })
    })
  })

  describe('When a Redis Cluster is requested', () => {
    beforeEach(() => {
      buildRedisClient({
        ...config.get('redis'),
        useSingleInstanceCache: false,
        useTLS: true,
        username: 'user',
        password: 'pass'
      })
    })

    test('Should instantiate a Redis Cluster client', () => {
      expect(Cluster).toHaveBeenCalledWith(
        [{ host: '127.0.0.1', port: 6379 }],
        {
          dnsLookup: expect.any(Function),
          keyPrefix: 'trade-imports-fish-importer-fe:',
          redisOptions: {
            db: 0,
            enableReadyCheck: false,
            password: 'pass',
            tls: {},
            username: 'user'
          },
          slotsRefreshTimeout: 10000
        }
      )
    })

    test('Should resolve cluster node addresses without a DNS lookup', () => {
      const { dnsLookup } = vi.mocked(Cluster).mock.calls[0][1]
      const callback = vi.fn()

      dnsLookup('cluster.example.cache.amazonaws.com', callback)

      expect(callback).toHaveBeenCalledWith(
        null,
        'cluster.example.cache.amazonaws.com'
      )
    })
  })

  test('Should log when the client connects and when a connection error occurs', () => {
    const client = buildRedisClient(config.get('redis'))
    const logger = createLogger()

    client.emit('connect')
    client.emit('error', new Error('ECONNREFUSED'))

    expect(logger.info).toHaveBeenCalledWith('Connected to Redis server')
    expect(logger.error).toHaveBeenCalledWith(
      'Redis connection error Error: ECONNREFUSED'
    )
  })
})
