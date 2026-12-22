import { config } from '#/config/config.js'
import { getOidcConfig } from '#/server/auth/get-oidc-config.js'
import { validateSession } from '#/server/auth/session-validation.js'
import { buildProfile } from '#/server/auth/profile.js'
import { AUTH_STRATEGIES } from '#/server/common/constants/auth-strategies.js'
import { ROLES } from '#/server/common/constants/roles.js'
import { authPlugin, getBellOptions, getCookieOptions } from './auth.js'

vi.mock('#/server/auth/profile.js')
vi.mock('#/server/auth/get-oidc-config.js', () => ({ getOidcConfig: vi.fn() }))

const oidcConfig = {
  authorization_endpoint: 'http://idp/authorize',
  token_endpoint: 'http://idp/token'
}

describe('#authPlugin', () => {
  test('registers the session and Defra ID strategies and default auth', async () => {
    vi.mocked(getOidcConfig).mockResolvedValue(oidcConfig)
    const server = { auth: { strategy: vi.fn(), default: vi.fn() } }

    await authPlugin.plugin.register(server)

    expect(authPlugin.plugin.name).toBe('auth')
    expect(server.auth.strategy).toHaveBeenNthCalledWith(
      1,
      AUTH_STRATEGIES.SESSION,
      'cookie',
      expect.objectContaining({ validate: validateSession })
    )
    expect(server.auth.default).toHaveBeenCalledWith({
      strategy: AUTH_STRATEGIES.SESSION,
      access: { scope: [ROLES.COMPETENT_AUTHORITY] }
    })
    expect(server.auth.strategy).toHaveBeenNthCalledWith(
      2,
      AUTH_STRATEGIES.DEFRA_ID,
      'bell',
      expect.objectContaining({
        provider: expect.objectContaining({
          auth: oidcConfig.authorization_endpoint
        })
      })
    )
  })
})

describe('#getCookieOptions', () => {
  test('configures the session cookie', () => {
    const options = getCookieOptions()

    expect(options.cookie).toMatchObject({
      name: config.get('auth.cookieName'),
      path: '/',
      isSameSite: 'Strict'
    })
    expect(options.validate).toBe(validateSession)
  })

  test('follows the session cookie secure setting rather than NODE_ENV', () => {
    vi.spyOn(config, 'get').mockImplementation((key) =>
      key === 'session.cookie.secure' ? false : undefined
    )

    expect(getCookieOptions().cookie.isSecure).toBe(false)
    expect(getBellOptions(oidcConfig).isSecure).toBe(false)

    vi.restoreAllMocks()
  })

  test('redirects unauthenticated requests to sign-in with the encoded target', () => {
    const request = { url: { pathname: '/consignments/1', search: '?a=b&c=d' } }

    expect(getCookieOptions().redirectTo(request)).toBe(
      `/auth/sign-in?redirect=${encodeURIComponent('/consignments/1?a=b&c=d')}`
    )
  })
})

describe('#getBellOptions', () => {
  const options = getBellOptions(oidcConfig)

  test('uses the OIDC endpoints and client config', () => {
    expect(options.provider).toMatchObject({
      name: AUTH_STRATEGIES.DEFRA_ID,
      protocol: 'oauth2',
      auth: oidcConfig.authorization_endpoint,
      token: oidcConfig.token_endpoint
    })
    expect(options.provider.scope).toEqual([
      'openid',
      'offline_access',
      config.get('defraId.clientId')
    ])
    expect(options.clientId).toBe(config.get('defraId.clientId'))
  })

  test('profile builds the profile from the token', () => {
    vi.mocked(buildProfile).mockReturnValue({ crn: '1' })
    const credentials = { token: 'jwt' }

    options.provider.profile(credentials)

    expect(buildProfile).toHaveBeenCalledWith('jwt')
    expect(credentials.profile).toEqual({ crn: '1' })
  })

  describe('providerParams', () => {
    test('returns base params for sign-in', () => {
      expect(
        options.providerParams({ path: '/auth/sign-in', query: {} })
      ).toEqual({
        serviceId: config.get('defraId.serviceId'),
        p: config.get('defraId.policy'),
        response_mode: 'query'
      })
    })

    test('forces reselection on the organisation path', () => {
      expect(
        options.providerParams({ path: '/auth/organisation', query: {} })
      ).toMatchObject({
        forceReselection: true
      })
    })

    test('passes the chosen organisation as relationshipId', () => {
      const params = options.providerParams({
        path: '/auth/organisation',
        query: { organisationId: 'o1' }
      })

      expect(params.relationshipId).toBe('o1')
    })
  })

  describe('location', () => {
    test('stores a safe redirect in the session and returns the redirect URL', () => {
      const request = {
        query: { redirect: '/consignments' },
        yar: { set: vi.fn() }
      }

      expect(options.location(request)).toBe(config.get('defraId.redirectUrl'))
      expect(request.yar.set).toHaveBeenCalledWith('redirect', '/consignments')
    })

    test('does not store an unsafe redirect as-is', () => {
      const request = {
        query: { redirect: 'http://evil.com' },
        yar: { set: vi.fn() }
      }

      options.location(request)

      expect(request.yar.set).toHaveBeenCalledWith(
        'redirect',
        expect.not.stringContaining('evil')
      )
    })

    test('does nothing to the session without a redirect', () => {
      const request = { query: {}, yar: { set: vi.fn() } }

      options.location(request)

      expect(request.yar.set).not.toHaveBeenCalled()
    })
  })
})
