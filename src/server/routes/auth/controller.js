import { randomUUID } from 'node:crypto'
import Boom from '@hapi/boom'
import { config } from '#/config/config.js'
import { withAuthCache } from '#/server/auth/session.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { isSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'

function retrySignIn(request, h) {
  request.server.logger.warn('Defra ID sign-in could not be verified')
  return h
    .view('auth/retry', {
      pageTitle: 'We could not sign you in',
      // An incomplete callback is rejected before Crumb's onPostAuth hook.
      crumb:
        request.state.crumb ?? request.server.plugins.crumb.generate(request, h)
    })
    .code(statusCodes.unauthorized)
    .header('Referrer-Policy', 'no-referrer')
}

export const authController = {
  checkSignInResponse(request, h) {
    const cookie = `${config.get('auth.cookieName')}_oidc`
    const { code, state, error } = request.query
    // Without a code or the original cookie Bell would start or replay sign-in.
    if (
      error ||
      typeof code !== 'string' ||
      !code ||
      !state ||
      state !== request.state[cookie]?.nonce
    ) {
      h.unstate(cookie)
      return retrySignIn(request, h).takeover()
    }
    return h.continue
  },

  async signInOidc(request, h) {
    if (!request.auth.isAuthenticated) {
      return retrySignIn(request, h)
    }
    const { query, profile } = request.auth.credentials
    const previousId = request.state[config.get('auth.cookieName')]?.sessionId
    const sessionId = randomUUID()
    const sessionExpiresAt = Date.now() + config.get('session.cache.ttl')
    await withAuthCache(request, async (cache) => {
      await cache.set(sessionId, {
        ...profile,
        sessionId,
        sessionExpiresAt,
        authorisationId: sessionId
      })
      if (previousId) {
        await cache.drop(previousId)
      }
    })
    request.yar.reset()
    request.cookieAuth.set({ sessionId })
    return h
      .redirect(isSafeRedirect(query.returnTo) ? query.returnTo : '/')
      .code(statusCodes.seeOther)
      .header('Referrer-Policy', 'no-referrer')
      .header('Cache-Control', 'no-store')
  },

  async signOut(request, h) {
    const { defraId } = request.server.app
    const { sessionId, idToken } = request.auth.credentials
    await withAuthCache(request, (cache) => cache.drop(sessionId))
    request.cookieAuth.clear()
    request.yar.reset()

    const state = randomUUID()
    request.yar.set('signOutState', state)
    const url = new URL(defraId.end_session_endpoint)
    url.searchParams.set(
      'post_logout_redirect_uri',
      config.get('defraId.signOutRedirectUrl')
    )
    url.searchParams.set('id_token_hint', idToken)
    url.searchParams.set('state', state)
    return h
      .redirect(url.href)
      .code(statusCodes.seeOther)
      .header('Cache-Control', 'no-store')
  },

  signOutOidc(request, h) {
    const expected = request.yar.get('signOutState', true)
    if (!expected || request.query.state !== expected) {
      throw Boom.badRequest('Invalid Defra ID sign-out return')
    }
    return h
      .redirect('/')
      .code(statusCodes.seeOther)
      .header('Referrer-Policy', 'no-referrer')
      .header('Cache-Control', 'no-store')
  },

  identity(request, h) {
    const {
      userId,
      name,
      roles,
      organisationId,
      organisationName,
      identitySource
    } = request.auth.credentials
    return h.view('auth/identity', {
      pageTitle: 'Your Defra ID details',
      userId,
      name,
      roles: roles.join(', ') || 'None',
      organisationId,
      organisationName,
      identitySource
    })
  }
}
