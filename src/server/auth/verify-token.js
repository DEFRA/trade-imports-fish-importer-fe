import { createPublicKey } from 'node:crypto'
import Wreck from '@hapi/wreck'
import Jwt from '@hapi/jwt'
import { getOidcConfig, OIDC_DOCUMENT_TIMEOUT_MS } from './get-oidc-config.js'
import { config } from '#/config/config.js'

async function verifyToken(token) {
  const oidcConfig = await getOidcConfig()
  const { jwks_uri: uri, issuer } = oidcConfig

  const { payload } = await Wreck.get(uri, {
    json: true,
    timeout: OIDC_DOCUMENT_TIMEOUT_MS
  })

  const decoded = Jwt.token.decode(token)
  const jwk = payload.keys.find(({ kid }) => kid === decoded.decoded.header.kid)

  if (!jwk) {
    throw new Error('No signing key found for token')
  }

  const pem = createPublicKey({ key: jwk, format: 'jwk' }).export({
    type: 'spki',
    format: 'pem'
  })

  Jwt.token.verify(
    decoded,
    { key: pem, algorithm: 'RS256' },
    { aud: config.get('defraId.clientId'), iss: issuer }
  )
}

export { verifyToken }
