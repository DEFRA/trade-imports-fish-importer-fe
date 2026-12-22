import { config } from '#/config/config.js'
import { getOidcConfig } from '#/server/auth/get-oidc-config.js'
import { getSafeRedirect } from '#/server/auth/get-safe-redirect.js'
import { buildProfile } from '#/server/auth/profile.js'
import { validateSession } from '#/server/auth/session-validation.js'
import { AUTH_STRATEGIES } from '#/server/common/constants/auth-strategies.js'
import { ROLES } from '#/server/common/constants/roles.js'

const SIGN_IN_PATH = '/auth/sign-in'
const ORGANISATION_PATH = '/auth/organisation'

export const authPlugin = {
  plugin: {
    name: 'auth',
    register: async (server) => {
      server.auth.strategy(
        AUTH_STRATEGIES.SESSION,
        'cookie',
        getCookieOptions()
      )

      server.auth.default({
        strategy: AUTH_STRATEGIES.SESSION,
        access: { scope: [ROLES.AGENT, ROLES.IMPORTER] }
      })

      const oidcConfig = await getOidcConfig()
      server.auth.strategy(
        AUTH_STRATEGIES.DEFRA_ID,
        'bell',
        getBellOptions(oidcConfig)
      )
    }
  }
}

export function getBellOptions(oidcConfig) {
  return {
    provider: {
      name: AUTH_STRATEGIES.DEFRA_ID,
      protocol: 'oauth2',
      useParamsAuth: true,
      auth: oidcConfig.authorization_endpoint,
      token: oidcConfig.token_endpoint,
      scope: ['openid', 'offline_access', config.get('defraId.clientId')],
      profile: (credentials) => {
        credentials.profile = buildProfile(credentials.token)
      }
    },
    clientId: config.get('defraId.clientId'),
    clientSecret: config.get('defraId.clientSecret'),
    password: config.get('session.cookie.password'),
    isSecure: config.get('session.cookie.secure'),
    isSameSite: 'Lax',
    location: resolveRedirectUrl,
    providerParams: buildProviderParams
  }
}

export function getCookieOptions() {
  return {
    cookie: {
      name: config.get('auth.cookieName'),
      password: config.get('session.cookie.password'),
      path: '/',
      isSecure: config.get('session.cookie.secure'),
      isSameSite: 'Strict'
    },
    redirectTo: buildSignInRedirect,
    validate: validateSession
  }
}

function buildProviderParams(request) {
  const params = {
    serviceId: config.get('defraId.serviceId'),
    p: config.get('defraId.policy'),
    response_mode: 'query'
  }

  if (request.path === ORGANISATION_PATH) {
    params.forceReselection = true

    if (request.query.organisationId) {
      params.relationshipId = request.query.organisationId
    }
  }

  return params
}

function resolveRedirectUrl(request) {
  if (request.query.redirect) {
    request.yar.set('redirect', getSafeRedirect(request.query.redirect))
  }

  return config.get('defraId.redirectUrl')
}

function buildSignInRedirect(request) {
  const target = `${request.url.pathname}${request.url.search}`
  return `${SIGN_IN_PATH}?redirect=${encodeURIComponent(target)}`
}
