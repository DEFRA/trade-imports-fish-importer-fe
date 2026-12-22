import { validateState } from '#/server/auth/state.js'
import { getSignOutUrl } from '#/server/auth/get-sign-out-url.js'
import { verifyToken } from '#/server/auth/verify-token.js'
import { authController } from './controller.js'

vi.mock('#/server/auth/state.js')
vi.mock('#/server/auth/get-sign-out-url.js')
vi.mock('#/server/auth/verify-token.js')

describe('#authController', () => {
  let h, request

  const profile = {
    sessionId: 's1',
    organisationId: 'o1',
    roles: ['r'],
    crn: 'c'
  }

  beforeEach(() => {
    h = {
      redirect: vi.fn((url) => ({ redirectedTo: url })),
      view: vi.fn((v) => ({ view: v }))
    }
    request = {
      auth: {
        isAuthenticated: true,
        credentials: {
          profile,
          token: 't',
          refreshToken: 'rt',
          idToken: 'id-t',
          sessionId: 's1'
        },
        artifacts: { id_token: 'id-t' }
      },
      query: {},
      logger: { error: vi.fn() },
      yar: { get: vi.fn(), clear: vi.fn() },
      cookieAuth: { set: vi.fn(), clear: vi.fn() },
      server: { app: { cache: { set: vi.fn(), drop: vi.fn() } } }
    }
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  describe('signIn', () => {
    test('redirects to the home page', () => {
      expect(authController.signIn(request, h)).toEqual({ redirectedTo: '/' })
    })
  })

  describe('signInOidc', () => {
    test('shows the unauthorised view when Bell auth failed', async () => {
      request.auth = { isAuthenticated: false, error: new Error('bell') }

      const result = await authController.signInOidc(request, h)

      expect(result).toEqual({ view: 'auth/unauthorised' })
      expect(request.logger.error).toHaveBeenCalled()
      expect(request.cookieAuth.set).not.toHaveBeenCalled()
    })

    test('rejects a profile without an organisationId', async () => {
      request.auth.credentials.profile = {
        ...profile,
        organisationId: undefined
      }

      const result = await authController.signInOidc(request, h)

      expect(result).toEqual({ view: 'auth/unauthorised' })
      expect(verifyToken).not.toHaveBeenCalled()
    })

    test('rejects when token verification fails', async () => {
      verifyToken.mockRejectedValue(new Error('bad token'))

      const result = await authController.signInOidc(request, h)

      expect(result).toEqual({ view: 'auth/unauthorised' })
      expect(request.server.app.cache.set).not.toHaveBeenCalled()
      expect(request.cookieAuth.set).not.toHaveBeenCalled()
    })

    test('caches the session, sets the cookie and redirects to the saved destination', async () => {
      verifyToken.mockResolvedValue()
      request.yar.get.mockReturnValue('/consignments')

      const result = await authController.signInOidc(request, h)

      expect(verifyToken).toHaveBeenCalledWith('t')
      expect(request.server.app.cache.set).toHaveBeenCalledWith('s1', {
        isAuthenticated: true,
        ...profile,
        scope: profile.roles,
        token: 't',
        refreshToken: 'rt',
        idToken: 'id-t'
      })
      expect(request.cookieAuth.set).toHaveBeenCalledWith({ sessionId: 's1' })
      expect(request.yar.clear).toHaveBeenCalledWith('redirect')
      expect(result).toEqual({ redirectedTo: '/consignments' })
    })

    test('redirects home when no destination was saved', async () => {
      verifyToken.mockResolvedValue()

      expect(await authController.signInOidc(request, h)).toEqual({
        redirectedTo: '/'
      })
    })
  })

  describe('signOut', () => {
    test('redirects home when not authenticated', async () => {
      request.auth.isAuthenticated = false

      expect(await authController.signOut(request, h)).toEqual({
        redirectedTo: '/'
      })
      expect(getSignOutUrl).not.toHaveBeenCalled()
    })

    test('clears the session and redirects to the Defra ID sign-out URL', async () => {
      getSignOutUrl.mockResolvedValue('http://idp/logout')

      const result = await authController.signOut(request, h)

      expect(getSignOutUrl).toHaveBeenCalledWith(request, 'id-t')
      expect(request.server.app.cache.drop).toHaveBeenCalledWith('s1')
      expect(request.cookieAuth.clear).toHaveBeenCalled()
      expect(result).toEqual({ redirectedTo: 'http://idp/logout' })
    })
  })

  describe('signOutOidc', () => {
    test('validates the state when present', async () => {
      request.query.state = 'abc'

      await authController.signOutOidc(request, h)

      expect(validateState).toHaveBeenCalledWith(request, 'abc')
    })

    test('does not validate state when absent', async () => {
      await authController.signOutOidc(request, h)

      expect(validateState).not.toHaveBeenCalled()
    })

    test('propagates an invalid state error without clearing the session', async () => {
      request.query.state = 'bad'
      validateState.mockImplementation(() => {
        throw new Error('Invalid state')
      })

      await expect(authController.signOutOidc(request, h)).rejects.toThrow(
        'Invalid state'
      )
      expect(request.cookieAuth.clear).not.toHaveBeenCalled()
    })

    test('clears an authenticated session and redirects home', async () => {
      expect(await authController.signOutOidc(request, h)).toEqual({
        redirectedTo: '/'
      })
      expect(request.server.app.cache.drop).toHaveBeenCalledWith('s1')
    })

    test('just redirects home when not authenticated', async () => {
      request.auth.isAuthenticated = false

      expect(await authController.signOutOidc(request, h)).toEqual({
        redirectedTo: '/'
      })
      expect(request.cookieAuth.clear).not.toHaveBeenCalled()
    })
  })

  describe('organisation', () => {
    test('redirects to the saved destination', () => {
      request.yar.get.mockReturnValue('/dashboard')

      expect(authController.organisation(request, h)).toEqual({
        redirectedTo: '/dashboard'
      })
    })
  })
})
