import Blankie from 'blankie'
import { config } from '#/config/config.js'
import { isCredentialFreeHttpUrl } from '#/server/common/helpers/is-credential-free-http-url.js'

import { config } from '#/config/config.js'

const defraIdOrigin = new URL(config.get('defraId.wellKnownUrl')).origin

/**
 * Manage content security policies.
 * @satisfies {import('@hapi/hapi').Plugin}
 */
const contentSecurityPolicy = {
  plugin: Blankie,
  options: {
    defaultSrc: ['self'],
    connectSrc: [
      'self',
      'wss',
      'data:',
      'https://www.google.com',
      'https://*.google-analytics.com',
      'https://*.analytics.google.com',
      'https://*.googletagmanager.com'
    ],
    imgSrc: ['self', 'data:'],
    mediaSrc: ['self'],
    frameSrc: ['https://www.googletagmanager.com'],
    fontSrc: ['self', 'data:'],
    objectSrc: ['none'],
    scriptSrc: [
      'self',
      "'sha256-GUQ5ad8JK5KmEWmROf3LZd9ge94daqNvd8xy9YS1iDw='",
      'https://*.googletagmanager.com',
      'https://*.google-analytics.com'
    ],
    styleSrc: ['self'],
    frameAncestors: ['none'],
    formAction: ['self', defraIdOrigin],
    manifestSrc: ['self'],
    generateNonces: true
  }
}

// Deployed environments route /upload-and-scan through this host, so only the local uploader needs its own origin.
function getUploadFormCspOptions() {
  const { options } = contentSecurityPolicy
  if (config.get('cdpEnvironment') !== 'local') {
    return options
  }
  const uploader = URL.parse(config.get('cdpUploaderUrl'))
  if (!isCredentialFreeHttpUrl(uploader)) {
    return options
  }
  return {
    ...options,
    formAction: [...options.formAction, uploader.origin]
  }
}

export { contentSecurityPolicy, getUploadFormCspOptions }
