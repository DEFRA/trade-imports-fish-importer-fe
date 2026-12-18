import convict from 'convict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import convictFormatWithValidator from 'convict-format-with-validator'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const fourHoursMs = 14400000
const oneWeekMs = 604800000

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'
const isDevelopment = process.env.NODE_ENV === 'development'

const cdpEnvironments = [
  'local',
  'infra-dev',
  'management',
  'dev',
  'test',
  'perf-test',
  'ext-test',
  'prod'
]
const cdpEnvironment = process.env.ENVIRONMENT ?? 'local'
const isLocal = cdpEnvironment === 'local'

// Inside CDP, services call each other directly on their internal domain
function defaultNotificationApiUrl() {
  if (cdpEnvironment === 'local') {
    return 'http://localhost:8085'
  }
  return `https://trade-imports-fish-be.${cdpEnvironment}.cdp-int.defra.cloud`
}

convict.addFormats(convictFormatWithValidator)

export const config = convict({
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind.',
    format: 'port',
    default: 3000,
    env: 'PORT'
  },
  staticCacheTimeout: {
    doc: 'Static cache timeout in milliseconds',
    format: Number,
    default: oneWeekMs,
    env: 'STATIC_CACHE_TIMEOUT'
  },
  serviceName: {
    doc: 'Applications Service Name',
    format: String,
    default: 'trade-imports-fish-importer-fe'
  },
  insServiceName: {
    doc: 'Import notification service display name',
    format: String,
    default: 'Import notification service'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in, injected by the platform',
    format: cdpEnvironments,
    default: 'local',
    env: 'ENVIRONMENT'
  },
  notificationApiUrl: {
    doc: 'Base URL for the fish notification backend, derived from ENVIRONMENT unless set',
    format: 'url',
    default: defaultNotificationApiUrl(),
    env: 'NOTIFICATION_API_URL'
  },
  referenceDataApiUrl: {
    doc: 'Base URL for the commodity reference data API',
    format: String,
    default: '',
    env: 'REFERENCE_DATA_API_URL'
  },
  commoditiesPath: {
    doc: 'Path for the commodity reference data API',
    format: String,
    default: '',
    env: 'COMMODITIES_PATH'
  },
  root: {
    doc: 'Project root',
    format: String,
    default: path.resolve(dirname, '../..')
  },
  assetPath: {
    doc: 'Asset path',
    format: String,
    default: '/public',
    env: 'ASSET_PATH'
  },
  isProduction: {
    doc: 'If this application running in the production environment',
    format: Boolean,
    default: isProduction
  },
  isDevelopment: {
    doc: 'If this application running in the development environment',
    format: Boolean,
    default: isDevelopment
  },
  isTest: {
    doc: 'If this application running in the test environment',
    format: Boolean,
    default: isTest
  },
  log: {
    enabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: process.env.NODE_ENV !== 'test',
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in.',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers.referer',
        'res.headers'
      ],
      env: 'LOG_REDACT'
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  isSecureContextEnabled: {
    doc: 'Enable Secure Context',
    format: Boolean,
    default: isProduction,
    env: 'ENABLE_SECURE_CONTEXT'
  },
  auth: {
    cookieName: {
      doc: 'Importer authentication cookie, distinct from other services on localhost',
      format: String,
      default: 'trade-imports-fish-importer-fe_auth',
      env: 'AUTH_SESSION_COOKIE_NAME'
    }
  },
  defraId: {
    wellKnownUrl: {
      doc: 'Defra ID OpenID Connect discovery document',
      format: String,
      default: isLocal
        ? 'http://localhost:3007/idphub/b2c/b2c_1a_cui_cpdev_signupsigninsfi/.well-known/openid-configuration'
        : '',
      env: 'DEFRA_ID_WELL_KNOWN_URL'
    },
    clientId: {
      doc: 'Defra ID client and expected token audience',
      format: String,
      default: isLocal ? 'trade-imports-fish-importer-fe' : '',
      env: 'DEFRA_ID_CLIENT_ID'
    },
    clientSecret: {
      doc: 'Defra ID client secret. The local stub only requires a non-empty value.',
      format: String,
      sensitive: true,
      default: isLocal ? randomUUID() : '',
      env: 'DEFRA_ID_CLIENT_SECRET'
    },
    serviceId: {
      doc: 'Importer service registered with Defra ID',
      format: String,
      default: isLocal ? 'trade-imports-fish-importer-frontend' : '',
      env: 'DEFRA_ID_SERVICE_ID'
    },
    policy: {
      doc: 'Defra ID sign-in policy',
      format: String,
      default: 'b2c_1a_cui_cpdev_signupsigninsfi',
      env: 'DEFRA_ID_POLICY'
    },
    redirectUrl: {
      doc: 'Importer callback after sign-in',
      format: String,
      default: isLocal ? 'http://localhost:3000/auth/sign-in-oidc' : '',
      env: 'DEFRA_ID_REDIRECT_URL'
    },
    signOutRedirectUrl: {
      doc: 'Importer callback after Defra ID sign-out',
      format: String,
      default: isLocal ? 'http://localhost:3000/auth/sign-out-oidc' : '',
      env: 'DEFRA_ID_SIGN_OUT_REDIRECT_URL'
    },
    refreshTokens: {
      doc: 'Renew expired Defra ID tokens while the application session is valid',
      format: Boolean,
      default: true,
      env: 'DEFRA_ID_REFRESH_TOKENS'
    }
  },
  session: {
    cache: {
      engine: {
        doc: 'backend cache is written to',
        format: ['redis', 'memory'],
        default: isProduction ? 'redis' : 'memory',
        env: 'SESSION_CACHE_ENGINE'
      },
      name: {
        doc: 'server side session cache name',
        format: String,
        default: 'session',
        env: 'SESSION_CACHE_NAME'
      },
      ttl: {
        doc: 'server side session cache ttl',
        format: Number,
        default: fourHoursMs,
        env: 'SESSION_CACHE_TTL'
      }
    },
    cookie: {
      ttl: {
        doc: 'Session cookie ttl',
        format: Number,
        default: fourHoursMs,
        env: 'SESSION_COOKIE_TTL'
      },
      password: {
        doc: 'session cookie password',
        format: String,
        default: 'the-password-must-be-at-least-32-characters-long',
        env: 'SESSION_COOKIE_PASSWORD',
        sensitive: true
      },
      secure: {
        doc: 'set secure flag on cookie',
        format: Boolean,
        default: isProduction,
        env: 'SESSION_COOKIE_SECURE'
      }
    }
  },
  redis: {
    host: {
      doc: 'Redis cache host',
      format: String,
      default: '127.0.0.1',
      env: 'REDIS_HOST'
    },
    username: {
      doc: 'Redis cache username',
      format: String,
      default: '',
      env: 'REDIS_USERNAME'
    },
    password: {
      doc: 'Redis cache password',
      format: '*',
      default: '',
      sensitive: true,
      env: 'REDIS_PASSWORD'
    },
    keyPrefix: {
      doc: 'Redis cache key prefix name used to isolate the cached results across multiple clients',
      format: String,
      default: 'trade-imports-fish-importer-fe:',
      env: 'REDIS_KEY_PREFIX'
    },
    useSingleInstanceCache: {
      doc: 'Connect to a single instance of redis instead of a cluster.',
      format: Boolean,
      default: !isProduction,
      env: 'USE_SINGLE_INSTANCE_CACHE'
    },
    useTLS: {
      doc: 'Connect to redis using TLS',
      format: Boolean,
      default: isProduction,
      env: 'REDIS_TLS'
    }
  },
  nunjucks: {
    watch: {
      doc: 'Reload templates when they are changed.',
      format: Boolean,
      default: isDevelopment
    },
    noCache: {
      doc: 'Use a cache and recompile templates each time',
      format: Boolean,
      default: isDevelopment
    }
  },
  tracing: {
    header: {
      doc: 'Which header to track',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  cookieConsent: {
    name: {
      doc: 'Name of cookie that stores the user consent preference',
      format: String,
      default: `${encodeURIComponent('trade-imports-fish-importer-fe')}_policy`
    },
    policy: {
      clearInvalid: {
        doc: 'Clear the cookie if it fails validation (e.g. bad JSON)',
        format: Boolean,
        default: true
      },
      encoding: {
        doc: 'Hapi cookie encoding — base64json automatically serialises objects',
        format: String,
        default: 'base64json'
      },
      isSameSite: {
        doc: 'SameSite attribute — Lax allows the cookie on top-level navigations',
        format: String,
        default: 'Lax'
      },
      isSecure: {
        doc: 'Secure flag — only send cookie over HTTPS in production',
        format: Boolean,
        default: isProduction
      }
    },
    config: {
      ttl: {
        doc: 'Cookie time-to-live in milliseconds (1 year)',
        format: 'nat',
        default: 1000 * 60 * 60 * 24 * 365
      }
    }
  },
  googleAnalytics: {
    googleTagManagerKey: {
      doc: 'Google Tag Manager container ID (e.g. GTM-XXXXXXXX)',
      format: String,
      default: '',
      env: 'GOOGLE_TAG_MANAGER_KEY'
    }
  }
})

config.validate({ allowed: 'strict' })
