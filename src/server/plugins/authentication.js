import Bell from '@hapi/bell'
import Cookie from '@hapi/cookie'

import { config } from '#/config/config.js'
import { createCredentials } from '#/server/auth/credentials.js'
import { getOidcConfig } from '#/server/auth/get-oidc-config.js'
import { getAuthSession } from '#/server/auth/session.js'
import { isSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'

function redirectToSignIn(request) {
  if (request.method !== 'get') {
    return ''
  }

  const returnTo = `${request.path}${request.url.search}`
  return isSafeRedirect(returnTo)
    ? `/auth/sign-in?returnTo=${encodeURIComponent(returnTo)}`
    : '/auth/sign-in'
}

async function loadAuthSession(request, h, authCookieName) {
  const auth = request.server.auth.lookup(request.route)
  const session = request.state[authCookieName]
  if (
    !auth?.strategies?.includes('session') ||
    request.auth.credentials ||
    typeof session?.sessionId !== 'string'
  ) {
    return h.continue
  }

  request.app.authSession = await getAuthSession(request, session.sessionId)

  return h.continue
}

export const authentication = {
  plugin: {
    name: 'authentication',
    async register(server) {
      await server.register([Cookie, Bell])
      const defraId = config.get('defraId')
      const discovery = await getOidcConfig(defraId.wellKnownUrl)
      server.app.defraId = discovery

      server.app.authCache = server.cache({
        cache: config.get('session.cache.name'),
        segment: 'auth-sessions',
        expiresIn: config.get('session.cache.ttl')
      })
      server.app.authRenewals = new Map()

      const authCookieName = config.get('auth.cookieName')
      const { password, secure, ttl } = config.get('session.cookie')

      server.auth.strategy('defra-id', 'bell', {
        provider: {
          name: 'defra-id',
          protocol: 'oauth2',
          useParamsAuth: true,
          auth: discovery.authorization_endpoint,
          token: discovery.token_endpoint,
          scope: ['openid', 'offline_access', defraId.clientId],
          async profile(credentials, tokens) {
            credentials.profile = await createCredentials(discovery, tokens)
          }
        },
        clientId: defraId.clientId,
        clientSecret: defraId.clientSecret,
        password,
        cookie: `${authCookieName}_oidc`,
        isSecure: secure,
        isSameSite: 'Lax',
        location: () => defraId.redirectUrl,
        providerParams: {
          serviceId: defraId.serviceId,
          p: defraId.policy,
          response_mode: 'query'
        }
      })

      server.auth.strategy('session', 'cookie', {
        cookie: {
          name: authCookieName,
          password,
          ttl,
          path: '/',
          isSecure: secure,
          isHttpOnly: true,
          isSameSite: 'Strict',
          clearInvalid: true
        },
        redirectTo: redirectToSignIn,
        validate(request, session) {
          const credentials = request.app.authSession
          return {
            isValid:
              credentials?.identitySource === 'Defra ID' &&
              credentials.sessionId === session.sessionId,
            credentials
          }
        }
      })

      server.auth.default({
        strategy: 'session',
        access: { scope: ['importer'] }
      })

      // Keep cache failures outside @hapi/cookie's invalid-session handling.
      server.ext('onPreAuth', (request, h) =>
        loadAuthSession(request, h, authCookieName)
      )
    }
  }
}
