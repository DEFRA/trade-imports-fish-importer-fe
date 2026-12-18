import { randomUUID } from 'node:crypto'
import Boom from '@hapi/boom'
import { config } from '#/config/config.js'
import { refreshCredentials } from './credentials.js'

export async function withAuthCache(request, operation) {
  try {
    return await operation(request.server.app.authCache)
  } catch (error) {
    request.server.logger.error(
      { error: error.name },
      'Authentication session cache unavailable'
    )
    throw Boom.serverUnavailable('Unable to verify the authentication session')
  }
}

async function renew(request, session) {
  if (!config.get('defraId.refreshTokens') || !session.refreshToken) {
    request.logger.info('Defra ID token renewal is disabled or unavailable')
    return null
  }
  try {
    return await refreshCredentials(request.server.app.defraId, session)
  } catch (error) {
    request.logger.warn(
      { error: error.name },
      'Defra ID token renewal could not be verified'
    )
    return null
  }
}

export async function getAuthSession(request, sessionId) {
  const session = await withAuthCache(request, (cache) => cache.get(sessionId))
  if (
    session?.sessionId !== sessionId ||
    session.sessionExpiresAt <= Date.now()
  ) {
    return null
  }
  if (session.expiresAt > Date.now()) {
    return session
  }

  // The stub rotates refresh tokens. Concurrent tabs must share the exchange.
  const { authRenewals } = request.server.app
  if (!authRenewals.has(sessionId)) {
    authRenewals.set(
      sessionId,
      renewSession(request, session).finally(() =>
        authRenewals.delete(sessionId)
      )
    )
  }
  return authRenewals.get(sessionId)
}

async function renewSession(request, session) {
  const { sessionId, sessionExpiresAt } = session
  const profile = await renew(request, session)
  // Sign-in, sign-out or another instance may have replaced the session meanwhile.
  const current = await withAuthCache(request, (cache) => cache.get(sessionId))
  if (!current || current.token !== session.token) {
    return current
  }
  const remaining = sessionExpiresAt - Date.now()
  if (!profile || remaining <= 0) {
    await withAuthCache(request, (cache) => cache.drop(sessionId))
    return null
  }
  // Restoring a previous permission must not restore a previous draft.
  const sameAccess =
    profile.userId === session.userId &&
    profile.organisationId === session.organisationId &&
    profile.role === session.role
  const renewed = {
    ...profile,
    sessionId,
    sessionExpiresAt,
    authorisationId: sameAccess ? session.authorisationId : randomUUID()
  }
  await withAuthCache(request, (cache) =>
    cache.set(sessionId, renewed, remaining)
  )
  return renewed
}
