import { validateState } from '#/server/auth/state.js'
import { getSafeRedirect } from '#/server/auth/get-safe-redirect.js'
import { getSignOutUrl } from '#/server/auth/get-sign-out-url.js'
import { verifyToken } from '#/server/auth/verify-token.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

const UNAUTHORISED_VIEW = 'auth/unauthorised'
const DEFAULT_REDIRECT = '/'

function rejectSignIn(request, h, logContext, message) {
  request.logger.error(logContext, message)
  return h.view(UNAUTHORISED_VIEW).code(statusCodes.forbidden)
}

function redirectToSavedDestination(request, h) {
  const destination = request.yar.get('redirect') ?? DEFAULT_REDIRECT
  request.yar.clear('redirect')

  return h.redirect(getSafeRedirect(destination))
}

async function clearSession(request) {
  const sessionId = request.auth.credentials?.sessionId

  if (sessionId) {
    await request.server.app.cache.drop(sessionId)
  }

  request.cookieAuth.clear()
}

export const authController = {
  signIn: (_request, h) => h.redirect(DEFAULT_REDIRECT),

  async signInOidc(request, h) {
    if (!request.auth.isAuthenticated) {
      return rejectSignIn(
        request,
        h,
        { err: request.auth.error },
        'Bell auth failed for /auth/sign-in-oidc'
      )
    }

    const { profile, token, refreshToken } = request.auth.credentials
    const idToken = request.auth.artifacts?.id_token

    if (!profile.organisationId) {
      return rejectSignIn(
        request,
        h,
        {},
        'Sign-in rejected: missing organisationId in Defra ID token'
      )
    }

    try {
      await verifyToken(token)
    } catch (err) {
      return rejectSignIn(
        request,
        h,
        { err },
        'Token verification failed for /auth/sign-in-oidc'
      )
    }

    await request.server.app.cache.set(profile.sessionId, {
      isAuthenticated: true,
      ...profile,
      scope: profile.roles,
      token,
      refreshToken,
      idToken
    })

    // The cookie strategy authenticates all subsequent requests
    request.cookieAuth.set({ sessionId: profile.sessionId })

    return redirectToSavedDestination(request, h)
  },

  async signOut(request, h) {
    if (!request.auth.isAuthenticated) {
      return h.redirect(DEFAULT_REDIRECT)
    }

    const { idToken } = request.auth.credentials
    await clearSession(request)

    return h.redirect(await getSignOutUrl(request, idToken))
  },

  async signOutOidc(request, h) {
    if (request.query.state) {
      validateState(request, request.query.state)
    }

    if (request.auth.isAuthenticated) {
      await clearSession(request)
    }

    return h.redirect(DEFAULT_REDIRECT)
  },

  organisation: (request, h) => redirectToSavedDestination(request, h)
}
