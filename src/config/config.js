import convict from 'convict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import convictFormatWithValidator from 'convict-format-with-validator'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const fourHoursMs = 14400000
const oneWeekMs = 604800000
const oneYearMs = 31536000000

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

// Inside CDP, services call each other directly on their internal domain
function defaultNotificationApiUrl() {
  if (cdpEnvironment === 'local') {
    return 'http://localhost:8085'
  }
  return `https://trade-imports-fish-be.${cdpEnvironment}.cdp-int.defra.cloud`
}

convict.addFormats(convictFormatWithValidator)

export const uploadFormats = {
  'application/pdf': { name: 'PDF', extensions: ['.pdf'] },
  'image/jpeg': { name: 'JPEG', extensions: ['.jpg', '.jpeg'] },
  'image/png': { name: 'PNG', extensions: ['.png'] }
}

convict.addFormat({
  name: 'upload-mime-types',
  coerce: (value) => value.split(',').map((type) => type.trim()),
  validate(value) {
    if (
      !Array.isArray(value) ||
      !value.length ||
      !value.every((type) => Object.hasOwn(uploadFormats, type))
    ) {
      throw new Error('Specify at least one supported upload MIME type')
    }
  }
})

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
  cdpUploaderUrl: {
    doc: 'Base URL for the CDP Uploader',
    format: String,
    default: '',
    env: 'CDP_UPLOADER_URL'
  },
  cdpDocumentsBucket: {
    doc: 'S3 bucket used by the CDP Uploader',
    format: String,
    default: '',
    env: 'CDP_DOCUMENTS_BUCKET'
  },
  cdpUploaderMaxFileSize: {
    doc: 'Maximum supporting document size in bytes',
    format: 'nat',
    default: 10000000,
    env: 'CDP_UPLOADER_MAX_FILE_SIZE'
  },
  cdpUploaderMimeTypes: {
    doc: 'Comma-separated supporting document MIME types',
    format: 'upload-mime-types',
    default: Object.keys(uploadFormats),
    env: 'CDP_UPLOADER_MIME_TYPES'
  },
  uploadMaxFilesPerSelection: {
    doc: 'Maximum number of supporting documents in one selection',
    format: 'nat',
    default: 20,
    env: 'UPLOAD_MAX_FILES_PER_SELECTION'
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
    testUserSignInEnabled: {
      doc: 'Enable test user sign-in only in the local, dev and test environments',
      format: Boolean,
      default: false,
      env: 'TEST_USER_SIGN_IN_ENABLED'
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
        default: oneYearMs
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
