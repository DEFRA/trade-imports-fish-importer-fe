import Wreck from '@hapi/wreck'
import { config } from '#/config/config.js'

const OIDC_DOCUMENT_TIMEOUT_MS = 1000

async function getOidcConfig() {
  const { payload } = await Wreck.get(config.get('defraId.wellKnownUrl'), {
    json: true,
    timeout: OIDC_DOCUMENT_TIMEOUT_MS
  })

  return payload
}

export { getOidcConfig, OIDC_DOCUMENT_TIMEOUT_MS }
