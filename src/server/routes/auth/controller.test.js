import { load } from 'cheerio'
import Wreck from '@hapi/wreck'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { providerTokens, signIn, visit } from '#/test-helpers/defra-id.js'
import { cookieHeader } from '#/test-helpers/notification-journey.js'

describe('Defra ID', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server?.stop({ timeout: 0 })
  })

  test('opening guidance anonymously starts Defra ID sign-in for the importer', async () => {
    const page = await server.inject('/notification/guidance?from=home')
    expect(page.statusCode).toBe(302)
    const start = await server.inject(page.headers.location)
    expect(start.statusCode).toBe(302)
    const provider = new URL(start.headers.location)
    expect(provider.origin + provider.pathname).toBe(
      'http://localhost:3007/authorize'
    )
    expect(Object.fromEntries(provider.searchParams)).toMatchObject({
      response_type: 'code',
      response_mode: 'query',
      redirect_uri: 'http://localhost:3000/auth/sign-in-oidc',
      serviceId: 'trade-imports-fish-importer-frontend',
      client_id: 'trade-imports-fish-importer-fe',
      p: 'b2c_1a_cui_cpdev_signupsigninsfi',
      state: expect.any(String)
    })
  })

  test('refuses to start when discovery omits the expected issuer', async () => {
    Wreck.get.mockResolvedValueOnce({
      res: { statusCode: 200 },
      payload: {
        authorization_endpoint: 'http://localhost:3007/authorize',
        token_endpoint: 'http://localhost:3007/token',
        jwks_uri: 'http://localhost:3007/keys',
        end_session_endpoint: 'http://localhost:3007/signout'
      }
    })
    await expect(createServer()).rejects.toThrow(/issuer/)
  })

  test('returns to the requested page and shows the verified profile for the selected business', async () => {
    const jar = {}
    const url = '/dev/identity?from=home&organisationId=birch'
    const page = await visit(server, jar, url)
    const login = await signIn(
      server,
      jar,
      providerTokens(),
      page.headers.location
    )
    expect(login.statusCode).toBe(303)
    expect(login.headers.location).toBe(url)
    const { states } = await server.states.parse(cookieHeader(jar))
    const session = states[config.get('auth.cookieName')]
    expect(session).toEqual({ sessionId: expect.any(String) })
    const identity = await visit(server, jar, url)
    const $ = load(identity.payload)
    expect(identity.statusCode).toBe(200)
    expect(identity.headers['cache-control']).toBe('no-store')
    expect($('main h1').text()).toBe('Your Defra ID details')
    expect(
      $('main dd')
        .map((_, row) => $(row).text().trim())
        .get()
    ).toEqual([
      '1234567890',
      'Test Importer',
      'Notifier, Viewer',
      'Alder Foods Ltd',
      'alder',
      'Defra ID'
    ])
    expect(identity.payload).not.toContain(session.sessionId)
    expect(identity.payload).not.toContain('test-id-hint')
    expect(identity.payload).not.toContain('test-refresh')
  })

  test.each([
    ['another audience', { aud: 'another-service' }],
    ['another issuer', { iss: 'https://another.example/issuer' }],
    ['an expired token', { exp: 1 }],
    ['no expiry', { exp: undefined }],
    ['an invalid signature', {}]
  ])(
    'offers a clean retry instead of a session for %s',
    async (reason, claims) => {
      const jar = {}
      const tokens = providerTokens(claims)
      if (reason === 'an invalid signature') {
        tokens.access_token = tokens.access_token.replace(
          /\.[^.]+$/,
          '.invalid'
        )
      }
      const login = await signIn(server, jar, tokens)
      const $ = load(login.payload)
      expect(login.statusCode).toBe(401)
      expect($('main h1').text()).toBe('We could not sign you in')
      expect($('main a').attr('href')).toBe('/auth/sign-in')
      expect($('input[name="returnUrl"]').val()).toBe('/auth/sign-in')
      expect(login.payload).not.toContain('test-code')
      expect((await visit(server, jar, '/dev/identity')).statusCode).toBe(302)
    }
  )

  test.each(['/cookies', '/health'])(
    'keeps %s public without creating a login or Yar session',
    async (url) => {
      const response = await server.inject(url)
      expect(response.statusCode).toBe(200)
      const cookies = response.headers['set-cookie'] ?? []
      for (const name of ['auth.cookieName', 'session.cache.name']) {
        expect(
          cookies.some((cookie) => cookie.startsWith(`${config.get(name)}=`))
        ).toBe(false)
      }
    }
  )

  test.each([
    '?error=access_denied&error_description=callback-data',
    '?error=temporarily_unavailable',
    '?code=callback-data&state=unrecognised',
    '?code=callback-data',
    ''
  ])(
    'requires a complete, matching sign-in response before continuing: %s',
    async (query) => {
      const result = await server.inject(`/auth/sign-in-oidc${query}`)
      const $ = load(result.payload)
      expect(result.statusCode).toBe(401)
      expect($('main a').attr('href')).toBe('/auth/sign-in')
      expect(result.payload).not.toContain('callback-data')
      expect(result.headers.location).toBeUndefined()
    }
  )

  test('a visitor can change cookie preferences on the retry page without returning to a callback', async () => {
    const jar = {}
    const retry = await visit(
      server,
      jar,
      '/auth/sign-in-oidc?error=access_denied'
    )
    const $ = load(retry.payload)
    const response = await visit(server, jar, '/cookies', {
      crumb: $('input[name="crumb"]').val(),
      returnUrl: $('input[name="returnUrl"]').val(),
      analytics: 'false'
    })
    expect(response.statusCode).toBe(302)
    expect(response.headers.location).toBe('/auth/sign-in')
  })

  test('keeps favicon and asset requests public before sign-in', async () => {
    const favicon = await server.inject('/favicon.ico')
    expect(favicon.statusCode).toBe(204)
    const missingAsset = await server.inject(
      `${config.get('assetPath')}/missing-asset.css`
    )
    expect(missingAsset.statusCode).toBe(404)
    expect(missingAsset.headers.location).toBeUndefined()
  })

  test('denies protected POSTs without redirecting', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/notification/guidance',
      payload: {}
    })
    expect(response.statusCode).toBe(401)
    expect(response.headers.location).toBeUndefined()
  })

  test.each([
    ['active for Alder', {}, 200],
    [
      'active for Birch',
      { currentRelationshipId: 'birch', roles: ['birch:Notifier:3'] },
      200
    ],
    ['inspector', { roles: ['alder:CompetentAuthority:3'] }, 403],
    ['inactive', { roles: ['alder:Notifier:2'] }, 403],
    ['missing roles', { roles: undefined }, 403],
    [
      'other business only',
      { roles: ['birch:Notifier:3', 'alder:Agent:3'] },
      403
    ],
    ['similar ID', { roles: ['alder2:Notifier:3'] }, 403],
    ['extra role fields', { roles: ['alder:Notifier:3:4'] }, 403],
    ['missing selection', { currentRelationshipId: undefined }, 403],
    ['missing relationship', { relationships: [] }, 403],
    [
      'ambiguous selection',
      {
        relationships: [
          'alder:100:Alder:1:External:0',
          'alder:200:Other:1:External:0'
        ]
      },
      403
    ]
  ])(
    'TEMPORARY FISB-260: only an active Notifier for the selected business can use importer pages (%s)',
    async (_, claims, expected) => {
      const jar = {}
      const page = await visit(server, jar, '/notification/guidance?step=1')
      const login = await signIn(
        server,
        jar,
        providerTokens(claims),
        page.headers.location
      )
      expect(login.headers.location).toBe('/notification/guidance?step=1')
      for (const path of [login.headers.location, '/', '/about']) {
        const result = await visit(server, jar, path)
        expect(result.statusCode).toBe(expected)
        expect(result.headers.location).toBeUndefined()
      }
      expect((await visit(server, jar, '/dev/identity')).statusCode).toBe(200)
    }
  )

  test.each([
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/\t/example.com'
  ])('rejects unsafe return destinations: %j', async (returnTo) => {
    const response = await server.inject(
      `/auth/sign-in?returnTo=${encodeURIComponent(returnTo)}`
    )
    expect(response.statusCode).toBe(400)
    expect(response.headers.location).toBeUndefined()
  })

  test.each(['Notifier', 'CompetentAuthority'])(
    '%s can end the local session and return once from Defra ID sign-out',
    async (role) => {
      const jar = {}
      const login = await signIn(
        server,
        jar,
        providerTokens({ roles: [`alder:${role}:3`] })
      )
      expect(login.headers.location).toBe('/')
      const identity = await visit(server, jar, '/dev/identity')
      const $ = load(identity.payload)
      const form = $('main form')
      expect(form.attr('method')).toBe('post')
      expect(form.attr('action')).toBe('/auth/sign-out')
      const previous = { ...jar }
      const logout = await visit(server, jar, form.attr('action'), {
        crumb: form.find('input[name="crumb"]').val()
      })
      expect(logout.statusCode).toBe(303)
      const provider = new URL(logout.headers.location)
      expect(provider.origin + provider.pathname).toBe(
        'http://localhost:3007/signout'
      )
      expect(provider.searchParams.get('id_token_hint')).toBe('test-id-hint')
      expect(provider.searchParams.get('post_logout_redirect_uri')).toBe(
        'http://localhost:3000/auth/sign-out-oidc'
      )
      expect(jar[config.get('auth.cookieName')]).toBeFalsy()
      expect((await visit(server, previous, '/dev/identity')).statusCode).toBe(
        302
      )
      const state = provider.searchParams.get('state')
      expect(state).toBeTruthy()
      const callback = `/auth/sign-out-oidc?state=${encodeURIComponent(state)}`
      const returned = await visit(server, jar, callback)
      expect(returned.statusCode).toBe(303)
      expect(returned.headers.location).toBe('/')
      expect((await visit(server, jar, callback)).statusCode).toBe(400)
    }
  )

  test('a fresh sign-in invalidates the previous session in this browser only', async () => {
    const jar = {}
    const other = {}
    const tokens = providerTokens()
    await signIn(server, jar, tokens)
    await signIn(server, other, tokens)
    const previous = { ...jar }
    await signIn(server, jar, tokens)
    const cookie = config.get('auth.cookieName')
    expect(jar[cookie]).not.toBe(previous[cookie])
    expect((await visit(server, previous, '/')).statusCode).toBe(302)
    expect((await visit(server, jar, '/')).statusCode).toBe(200)
    expect((await visit(server, other, '/')).statusCode).toBe(200)
  })

  test('sign-out requires a signed-in POST with a valid crumb', async () => {
    const jar = {}
    expect((await visit(server, jar, '/auth/sign-out', {})).statusCode).toBe(
      401
    )
    await signIn(server, jar, providerTokens())
    expect((await visit(server, jar, '/auth/sign-out')).statusCode).toBe(404)
    for (const payload of [{}, { crumb: 'incorrect' }]) {
      const response = await visit(server, jar, '/auth/sign-out', payload)
      expect(response.statusCode).toBe(403)
    }
    expect((await visit(server, jar, '/dev/identity')).statusCode).toBe(200)
  })

  test.each(['', '?state=incorrect'])(
    'rejects a sign-out return without matching state: %s',
    async (query) => {
      const jar = {}
      await signIn(server, jar, providerTokens())
      const identity = await visit(server, jar, '/dev/identity')
      const $ = load(identity.payload)
      const logout = await visit(server, jar, '/auth/sign-out', {
        crumb: $('main input[name="crumb"]').val()
      })
      expect(logout.statusCode).toBe(303)
      const result = await visit(server, jar, `/auth/sign-out-oidc${query}`)
      expect(result.statusCode).toBe(400)
      expect(result.headers.location).toBeUndefined()
    }
  )

  test('a cache outage returns 503 without turning a valid session into a sign-in loop', async () => {
    const jar = {}
    await signIn(server, jar, providerTokens())
    const outage = vi
      .spyOn(server.app.authCache, 'get')
      .mockRejectedValue(new Error('Authentication cache unavailable'))
    try {
      for (const url of ['/health', '/cookies', '/favicon.ico']) {
        expect((await visit(server, jar, url)).statusCode).toBeLessThan(300)
      }
      const result = await visit(server, jar, '/')
      expect(result.statusCode).toBe(503)
      expect(result.headers.location).toBeUndefined()
      expect(result.payload).not.toContain('Authentication cache unavailable')
    } finally {
      outage.mockRestore()
    }
    expect((await visit(server, jar, '/')).statusCode).toBe(200)
  })

  test('a failed session write returns 503, not a sign-in failure', async () => {
    const jar = {}
    const outage = vi
      .spyOn(server.app.authCache, 'set')
      .mockRejectedValueOnce(new Error('Authentication cache unavailable'))
    try {
      const result = await signIn(server, jar, providerTokens())
      expect(result.statusCode).toBe(503)
      expect(result.headers.location).toBeUndefined()
      expect(jar[config.get('auth.cookieName')]).toBeFalsy()
    } finally {
      outage.mockRestore()
    }
  })

  test.each([
    ['dev', 'trade-imports-defra-id-stub.dev.cdp-int.defra.cloud', 200, 200],
    ['test', 'trade-imports-defra-id-stub.test.cdp-int.defra.cloud', 200, 200],
    ['dev', 'identity.example.org', 403, 200],
    ['prod', 'trade-imports-defra-id-stub.dev.cdp-int.defra.cloud', 403, 404],
    ['perf-test', 'identity.example.org', 403, 404]
  ])(
    'TEMPORARY FISB-260: %s only trusts its configured Trade Imports stub (%s)',
    async (environment, provider, access, identity) => {
      const settings = {
        cdpEnvironment: environment,
        'session.cookie.secure': true,
        'defraId.wellKnownUrl': `https://${provider}/.well-known/openid-configuration`,
        'defraId.redirectUrl': `https://importer.${environment}.example.org/auth/sign-in-oidc`,
        'defraId.signOutRedirectUrl': `https://importer.${environment}.example.org/auth/sign-out-oidc`
      }
      const original = Object.fromEntries(
        Object.keys(settings).map((key) => [key, config.get(key)])
      )
      let deployed
      try {
        for (const [key, value] of Object.entries(settings)) {
          config.set(key, value)
        }
        deployed = await createServer()
        await deployed.initialize()
        const jar = {}
        const login = await signIn(
          deployed,
          jar,
          providerTokens({ iss: `https://${provider}/issuer` })
        )
        expect(login.statusCode).toBe(303)
        expect(
          login.headers['set-cookie'].find((cookie) =>
            cookie.startsWith(`${config.get('auth.cookieName')}=`)
          )
        ).toContain('; Secure')
        const result = await visit(deployed, jar, '/notification/guidance')
        expect(result.statusCode).toBe(access)
        expect((await visit(deployed, jar, '/dev/identity')).statusCode).toBe(
          identity
        )
        const cookies = await deployed.inject('/cookies')
        expect(cookies.headers['content-security-policy']).toContain(
          `form-action 'self' https://${provider}`
        )
      } finally {
        for (const [key, value] of Object.entries(original)) {
          config.set(key, value)
        }
        await deployed?.stop({ timeout: 0 })
      }
    }
  )
})
