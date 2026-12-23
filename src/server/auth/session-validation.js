import Jwt from '@hapi/jwt'
import { config } from '#/config/config.js'
import { buildProfile } from '#/server/auth/profile.js'
import { refreshTokens } from '#/server/auth/refresh-tokens.js'
import { verifyToken } from '#/server/auth/verify-token.js'

const CLOCK_SKEW_TOLERANCE_SEC = 60

export async function validateSession(request, session) {
  const { cache } = request.server.app
  const userSession = await cache.get(session.sessionId)

  if (!userSession) {
    return { isValid: false }
  }

  if (isTokenExpired(userSession.token)) {
    const refreshed = await tryRefreshSession(
      request,
      session.sessionId,
      userSession
    )

    if (!refreshed) {
      return { isValid: false }
    }
  }

  return { isValid: true, credentials: userSession }
}

function isTokenExpired(token) {
  try {
    Jwt.token.verifyTime(Jwt.token.decode(token), {
      timeSkewSec: CLOCK_SKEW_TOLERANCE_SEC
    })
    return false
  } catch {
    return true
  }
}

async function tryRefreshSession(request, sessionId, userSession) {
  if (!config.get('defraId.refreshTokens')) {
    return false
  }

  try {
    const {
      access_token: token,
      refresh_token: refreshToken,
      id_token: idToken
    } = await refreshTokens(userSession.refreshToken)

    await verifyToken(token)

    // Rebuild the profile and scope so claims removed from the new token stop granting access
    const profile = buildProfile(token)

    if (!profile.organisationId) {
      throw new Error('Missing organisationId in refreshed token')
    }

    Object.assign(userSession, profile, {
      sessionId,
      scope: profile.roles,
      token,
      refreshToken,
      idToken: idToken ?? userSession.idToken
    })
    await request.server.app.cache.set(sessionId, userSession)
    return true
  } catch (err) {
    request.logger?.warn(
      { err },
      'Token refresh failed, session is no longer valid'
    )
    return false
  }
}
