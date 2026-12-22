import path from 'node:path'
import hapi from '@hapi/hapi'
import Scooter from '@hapi/scooter'
import Cookie from '@hapi/cookie'
import Bell from '@hapi/bell'

import { router } from './plugins/router.js'
import { config } from '#/config/config.js'
import { pulse } from './plugins/pulse.js'
import { catchAll } from './common/helpers/errors.js'
import { nunjucksConfig } from '#/config/nunjucks/nunjucks.js'
import { requestTracing } from './plugins/request-tracing.js'
import { requestLogger } from './plugins/request-logger.js'
import { sessionCache } from './plugins/session-cache.js'
import { getCacheEngine } from './common/helpers/session-cache/cache-engine.js'
import { secureContext } from '@defra/hapi-secure-context'
import { contentSecurityPolicy } from './plugins/content-security-policy.js'
import { metrics } from '@defra/cdp-metrics'
import { cookieConsent } from '#/server/plugins/cookie-consent.js'
import { csrf } from '#/server/plugins/csrf.js'
import { createJourneyStore } from './services/notifications/journey-store.js'
import { createUploadStore } from './services/supporting-documents/upload-store.js'
import { authPlugin } from '#/server/plugins/auth.js'

export async function createServer() {
  const cacheType = config.get('session.cache.engine')
  const cacheName = config.get('session.cache.name')
  const cacheEngine = getCacheEngine(cacheType)
  const server = hapi.server({
    host: config.get('host'),
    port: config.get('port'),
    routes: {
      validate: {
        options: {
          abortEarly: false
        }
      },
      files: {
        relativeTo: path.resolve(config.get('root'), '.public')
      },
      security: {
        hsts: {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: false
        },
        xss: 'enabled',
        noSniff: true,
        xframe: true
      }
    },
    router: {
      stripTrailingSlash: true
    },
    cache: [
      {
        name: cacheName,
        engine: cacheEngine
      }
    ],
    state: {
      strictHeader: false
    }
  })
  await server.register([
    requestLogger,
    requestTracing,
    metrics,
    secureContext,
    pulse,
    contentSecurityPolicy,
    sessionCache,
    nunjucksConfig,
    Scooter,
    csrf,
    Cookie,
    Bell,
    cookieConsent,
    authPlugin,
    router // Register all the controllers/routes defined in src/server/router.js
  ])

  server.app.cache = server.cache({
    segment: 'auth-sessions',
    cache: cacheName,
    expiresIn: config.get('session.cache.ttl')
  })

  configureDraftStores(server, cacheName, cacheType, cacheEngine)
  server.ext('onPreResponse', catchAll)

  return server
}

function configureDraftStores(server, cacheName, cacheType, cacheEngine) {
  const cacheTtl = config.get('session.cache.ttl')
  server.app.savedNotificationDrafts = server.cache({
    cache: cacheName,
    segment: 'saved-notification-drafts',
    expiresIn: cacheTtl
  })
  // Catbox attaches the Redis client when Hapi initializes its caches.
  const redisClient =
    cacheType === 'redis' ? () => cacheEngine.client : undefined
  server.app.supportingDocumentUploads = createUploadStore(
    cacheTtl,
    redisClient
  )
  server.app.notificationJourneyStore = createJourneyStore(
    cacheTtl,
    redisClient
  )
}
