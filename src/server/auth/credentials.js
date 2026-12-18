import { createPublicKey } from 'node:crypto'
import Jwt from '@hapi/jwt'
import Wreck from '@hapi/wreck'

import { config } from '#/config/config.js'

const stubOrigins = {
  local: 'http://localhost:3007',
  dev: 'https://trade-imports-defra-id-stub.dev.cdp-int.defra.cloud',
  test: 'https://trade-imports-defra-id-stub.test.cdp-int.defra.cloud'
}

async function verifyToken(discovery, token) {
  const decoded = Jwt.token.decode(token)
  const { kid } = decoded.decoded.header
  const { res, payload } = await Wreck.get(discovery.jwks_uri, {
    json: true,
    timeout: 3000
  })
  const jwk = payload?.keys?.find((key) => key.kid === kid)
  if (res.statusCode !== 200 || !kid || !jwk) {
    throw new Error('Defra ID signing key not available')
  }
  Jwt.token.verify(
    decoded,
    { key: createPublicKey({ key: jwk, format: 'jwk' }), algorithm: 'RS256' },
    { iss: discovery.issuer, aud: config.get('defraId.clientId') }
  )
  const claims = decoded.decoded.payload
  if (!Number.isFinite(claims.exp)) {
    throw new Error('Missing Defra ID token expiry')
  }
  return claims
}

function matchingEntries(entries, id) {
  if (!Array.isArray(entries) || typeof id !== 'string' || !id.trim()) {
    return []
  }
  return entries
    .filter((entry) => typeof entry === 'string')
    .map((entry) => entry.split(':'))
    .filter(([relationshipId]) => relationshipId === id)
}

export async function createCredentials(discovery, tokens) {
  const claims = await verifyToken(discovery, tokens.access_token)
  const { contactId, firstName, lastName, currentRelationshipId } = claims
  if (
    !(
      Number.isSafeInteger(contactId) ||
      (typeof contactId === 'string' && contactId.trim())
    ) ||
    !tokens.id_token
  ) {
    throw new Error('Missing Defra ID identity')
  }

  const matches = matchingEntries(claims.relationships, currentRelationshipId)
  const selected =
    matches.length === 1 && matches[0][2]?.trim() ? matches[0] : null
  const roles = matchingEntries(claims.roles, selected?.[0])
    .filter(
      (entry) => entry.length === 3 && entry[1].trim() && entry[2] === '3'
    )
    .map(([, role]) => role)
  const stubOrigin = stubOrigins[config.get('cdpEnvironment')]

  // TEMPORARY FISB-260: The stub gives importer test users Notifier, but
  // declaration and submission expect importer. Never use this in production.
  // Remove this mapping once Defra ID roles are confirmed and the stub matches.
  const role =
    stubOrigin &&
    new URL(config.get('defraId.wellKnownUrl')).origin === stubOrigin &&
    new URL(claims.iss).origin === stubOrigin &&
    roles.includes('Notifier')
      ? 'importer'
      : undefined

  return {
    identitySource: 'Defra ID',
    userId: String(contactId),
    name: [firstName, lastName].filter(Boolean).join(' '),
    organisationId: selected?.[0],
    organisationName: selected?.[2],
    roles,
    role,
    scope: role ? [role] : [],
    token: tokens.access_token,
    expiresAt: claims.exp * 1000,
    refreshToken: tokens.refresh_token,
    idToken: tokens.id_token
  }
}

export async function refreshCredentials(discovery, session) {
  const { clientId, clientSecret, redirectUrl } = config.get('defraId')
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    scope: `openid offline_access ${clientId}`,
    refresh_token: session.refreshToken,
    redirect_uri: redirectUrl
  })
  const { res, payload } = await Wreck.post(discovery.token_endpoint, {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    payload: body.toString(),
    json: true,
    timeout: 3000
  })
  if (res.statusCode !== 200) {
    throw new Error('Defra ID token renewal failed')
  }
  return createCredentials(discovery, {
    ...payload,
    id_token: payload.id_token ?? session.idToken
  })
}
