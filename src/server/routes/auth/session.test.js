import { setTimeout as delay } from 'node:timers/promises'
import Wreck from '@hapi/wreck'
import { load } from 'cheerio'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import {
  mockRefresh,
  providerTokens,
  signIn,
  visit
} from '#/test-helpers/defra-id.js'
import { hiddenFields as hidden } from '#/test-helpers/notification-journey.js'

const guidance = '/notification/guidance'
const transport = '/notification/transport-details'
const consignment = '/notification/consignment-details'
const birch = { currentRelationshipId: 'birch', roles: ['birch:Notifier:3'] }
const subsequentSignIns = [
  ['the same importer', {}],
  ['a colleague', { contactId: 2345678901 }],
  ['another business', birch]
]

describe('Defra ID notification sessions', () => {
  let server
  let jar
  let records

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  beforeEach(() => {
    jar = {}
    records = new Map()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, { method, headers, body }) => {
        const id = headers['Idempotency-Key'] ?? url.pathname.split('/').at(-1)
        const record = records.get(id)
        if (method === 'GET') {
          return record
            ? Response.json(record)
            : new Response(null, { status: 404 })
        }
        const saved = {
          id,
          reference: 'GBN-FIS-26-AXN04',
          status: 'DRAFT',
          createdAt: '2026-12-15T11:00:00Z',
          updatedAt: '2026-12-15T11:00:00Z',
          ...JSON.parse(body)
        }
        records.set(id, saved)
        return Response.json(saved, { status: method === 'POST' ? 201 : 200 })
      })
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  afterAll(async () => {
    await server?.stop({ timeout: 0 })
  })

  async function saveTransport(browser = jar, headers) {
    const start = hidden(await visit(server, browser, guidance))
    const started = await visit(server, browser, guidance, start)
    expect(started.headers.location).toBe(transport)
    const save = {
      ...hidden(await visit(server, browser, transport)),
      transportMethod: 'VESSEL'
    }
    const result = await visit(server, browser, transport, save, headers)
    expect(result.headers.location).toBe(consignment)
    return { start, save }
  }

  test.each([
    ['alder', {}],
    ['birch', birch]
  ])(
    'creates and updates a notification for the selected business %s without forwarding credentials',
    async (organisationId, claims) => {
      await signIn(server, jar, providerTokens(claims))
      const trace = { 'x-cdp-request-id': 'test-trace' }
      const { save } = await saveTransport(jar, trace)
      const updated = await visit(
        server,
        jar,
        transport,
        { ...save, transportMethod: 'AIR_FREIGHT' },
        trace
      )
      expect(updated.headers.location).toBe(consignment)

      const writes = fetch.mock.calls.filter(
        ([, options]) => options.method !== 'GET'
      )
      expect(
        writes.map(([url, { method, body }]) => [
          method,
          url.pathname,
          JSON.parse(body)
        ])
      ).toEqual([
        [
          'POST',
          '/notifications',
          { organisationId, notification: { transport: { mode: 'VESSEL' } } }
        ],
        [
          'PATCH',
          `/notifications/${save.journeyId}`,
          {
            organisationId,
            notification: { transport: { mode: 'AIR_FREIGHT' } }
          }
        ]
      ])
      const headers = {
        accept: 'application/json',
        'content-type': 'application/json',
        ...trace
      }
      expect(writes[0][1].headers).toEqual({
        ...headers,
        'Idempotency-Key': save.journeyId
      })
      expect(writes[1][1].headers).toEqual(headers)
      for (const [, options] of fetch.mock.calls) {
        expect(new Headers(options.headers).has('authorization')).toBe(false)
      }
    }
  )

  test('signing out preserves cookie choices and the draft in another browser', async () => {
    const other = {}
    await signIn(server, other, providerTokens())
    const { save } = await saveTransport(other)
    await signIn(server, jar, providerTokens())
    expect((await visit(server, jar, consignment)).headers.location).toBe(
      guidance
    )
    const { start } = await saveTransport()
    await visit(server, jar, '/cookies', {
      analytics: 'false',
      crumb: start.crumb,
      returnUrl: '/'
    })
    const name = config.get('cookieConsent.name')
    const preference = jar[name]
    expect(preference).toBeTruthy()

    const identity = await visit(server, jar, '/dev/identity')
    const logout = await visit(server, jar, '/auth/sign-out', hidden(identity))
    expect(logout.statusCode).toBe(303)
    expect(jar[name]).toBe(preference)
    expect(hidden(await visit(server, other, consignment)).journeyId).toBe(
      save.journeyId
    )
    expect(records.size).toBe(2)
  })

  async function expireTokenWithDraft(tokens = providerTokens()) {
    vi.useFakeTimers({ toFake: ['Date'] })
    await signIn(server, jar, tokens)
    const forms = await saveTransport()
    vi.setSystemTime(Date.now() + 3_601_000)
    return forms
  }

  test('renewal for the same authorised importer keeps the draft and uses the verified replacement profile', async () => {
    const signedIn = Date.now()
    const { save } = await expireTokenWithDraft()
    const post = mockRefresh(
      providerTokens({
        firstName: 'Updated',
        exp: Math.floor(signedIn / 1000) + 8 * 3600
      })
    )

    const page = await visit(server, jar, consignment)
    expect(page.statusCode).toBe(200)
    expect(hidden(page).journeyId).toBe(save.journeyId)
    const identity = await visit(server, jar, '/dev/identity')
    expect(load(identity.payload)('main').text()).toContain('Updated Importer')
    expect(post).toHaveBeenCalledTimes(1)
    const [endpoint, options] = post.mock.calls[0]
    expect(endpoint).toBe('http://localhost:3007/token')
    expect(options.headers['Content-Type']).toBe(
      'application/x-www-form-urlencoded'
    )
    expect(Object.fromEntries(new URLSearchParams(options.payload))).toEqual({
      client_id: 'trade-imports-fish-importer-fe',
      client_secret: config.get('defraId.clientSecret'),
      grant_type: 'refresh_token',
      refresh_token: 'test-refresh',
      scope: 'openid offline_access trade-imports-fish-importer-fe',
      redirect_uri: 'http://localhost:3000/auth/sign-in-oidc'
    })
    vi.setSystemTime(signedIn + config.get('session.cache.ttl') + 1000)
    expect((await visit(server, jar, consignment)).statusCode).toBe(302)
  })

  test('two open tabs keep the same draft when the provider rotates the refresh token', async () => {
    const { save } = await expireTokenWithDraft()
    const post = mockRefresh(
      delay(100, { ...providerTokens(), refresh_token: 'rotated' })
    )
    post.mockRejectedValue(new Error('Refresh token already used'))
    const pages = await Promise.all([
      visit(server, { ...jar }, consignment),
      visit(server, { ...jar }, transport)
    ])
    expect(pages.map((page) => page.statusCode)).toEqual([200, 200])
    expect(pages.map((page) => hidden(page).journeyId)).toEqual([
      save.journeyId,
      save.journeyId
    ])
    expect(post.mock.calls).toHaveLength(1)
  })

  test('a late renewal cannot bring back a session retired by a fresh sign-in', async () => {
    await expireTokenWithDraft()
    const previous = { ...jar }
    const replacement = Promise.withResolvers()
    const post = mockRefresh(replacement.promise)
    const pending = visit(server, { ...previous }, consignment)
    await vi.waitFor(() => expect(post.mock.calls).toHaveLength(1))
    await signIn(server, jar, providerTokens(birch))
    replacement.resolve(providerTokens())
    expect((await pending).statusCode).toBe(302)
    expect((await visit(server, previous, guidance)).statusCode).toBe(302)
    expect((await visit(server, jar, guidance)).statusCode).toBe(200)
  })

  test.each([
    ['the person changes', { contactId: 2345678901 }, 303],
    ['the business changes', birch, 303],
    [
      'access is revoked',
      { roles: ['alder:Notifier:2', 'alder:Viewer:3', 'birch:Notifier:3'] },
      403
    ]
  ])(
    'TEMPORARY FISB-260: renewal detaches the old draft when %s',
    async (_, claims, status) => {
      const { start } = await expireTokenWithDraft()
      mockRefresh(providerTokens(claims))
      const result = await visit(server, jar, consignment)
      expect(result.statusCode).toBe(status)
      if (status === 403) {
        expect((await visit(server, jar, guidance)).statusCode).toBe(403)
        const identity = await visit(server, jar, '/dev/identity')
        expect(identity.statusCode).toBe(200)
        expect(load(identity.payload)('main dd').text()).not.toContain(
          'Notifier'
        )
      } else {
        expect(result.headers.location).toBe(guidance)
      }

      vi.setSystemTime(Date.now() + 3_601_000)
      mockRefresh(providerTokens())
      expect((await visit(server, jar, consignment)).headers.location).toBe(
        guidance
      )
      const { crumb } = hidden(await visit(server, jar, guidance))
      const stale = await visit(server, jar, guidance, { ...start, crumb })
      expect(stale.headers.location).toBe(guidance)
    }
  )

  test.each([
    [
      'another audience',
      () => mockRefresh(providerTokens({ aud: 'inspection' }))
    ],
    ['an expired replacement', () => mockRefresh(providerTokens({ exp: 1 }))],
    [
      'a provider failure',
      () =>
        vi.spyOn(Wreck, 'post').mockRejectedValueOnce(new Error('Unavailable'))
    ]
  ])(
    'renewal with %s requires fresh sign-in and never replays a save',
    async (_, arrange) => {
      const { save } = await expireTokenWithDraft()
      const previous = { ...jar }
      arrange()
      const interrupted = await visit(server, jar, transport, {
        ...save,
        transportMethod: 'AIR_FREIGHT'
      })
      expect(interrupted.statusCode).toBe(401)
      expect(interrupted.headers.location).toBeUndefined()
      expect(records.get(save.journeyId).notification.transport.mode).toBe(
        'VESSEL'
      )
      const link = await visit(server, previous, consignment)
      expect(link.statusCode).toBe(302)
      await signIn(server, jar, providerTokens(), link.headers.location)
      expect((await visit(server, jar, consignment)).headers.location).toBe(
        guidance
      )
    }
  )

  test.each([
    ['disabled', false, 'test-refresh'],
    ['unavailable', true, undefined]
  ])(
    'when renewal is %s the importer must sign in again without a token request',
    async (_, enabled, refreshToken) => {
      const original = config.get('defraId.refreshTokens')
      try {
        config.set('defraId.refreshTokens', enabled)
        await expireTokenWithDraft({
          ...providerTokens(),
          refresh_token: refreshToken
        })
        const post = vi
          .spyOn(Wreck, 'post')
          .mockClear()
          .mockRejectedValue(new Error('Unexpected token request'))
        const expired = await visit(server, jar, consignment)
        expect(expired.headers.location).toBe(
          '/auth/sign-in?returnTo=%2Fnotification%2Fconsignment-details'
        )
        expect(post.mock.calls).toHaveLength(0)
      } finally {
        config.set('defraId.refreshTokens', original)
      }
    }
  )

  test.each(subsequentSignIns)(
    'after expiry, %s cannot reuse a draft even with the previous journey cookie',
    async (_, claims) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const signedIn = Date.now()
      await signIn(server, jar, providerTokens())
      vi.setSystemTime(signedIn + 60_000)
      const { start, save } = await saveTransport()
      const cookieName = config.get('session.cache.name')
      const earlierCookie = jar[cookieName]
      vi.setSystemTime(signedIn + config.get('session.cache.ttl') + 1)
      const expired = await visit(server, jar, consignment)
      expect(expired.statusCode).toBe(302)
      await signIn(
        server,
        jar,
        providerTokens(claims),
        expired.headers.location
      )
      jar[cookieName] = earlierCookie
      const oldLink = await visit(server, jar, consignment)
      expect(oldLink.headers.location).toBe(guidance)
      const { crumb } = hidden(await visit(server, jar, guidance))
      expect(
        (await visit(server, jar, guidance, { ...start, crumb })).headers
          .location
      ).toBe(guidance)
      const rejected = await visit(server, jar, transport, {
        ...save,
        crumb,
        transportMethod: 'AIR_FREIGHT'
      })
      expect(rejected.statusCode).toBe(400)
      expect(records.get(save.journeyId).notification.transport.mode).toBe(
        'VESSEL'
      )
    }
  )

  test.each(subsequentSignIns)(
    'after sign-out, %s cannot reopen a saved draft with old links, Start or Save forms',
    async (_, claims) => {
      await signIn(server, jar, providerTokens())
      const { start, save } = await saveTransport()
      const identity = await visit(server, jar, '/dev/identity')
      const logout = await visit(
        server,
        jar,
        '/auth/sign-out',
        hidden(identity)
      )
      expect(logout.statusCode).toBe(303)
      const link = await visit(server, jar, consignment)
      const login = await signIn(
        server,
        jar,
        providerTokens(claims),
        link.headers.location
      )
      expect(login.headers.location).toBe(consignment)
      expect((await visit(server, jar, consignment)).headers.location).toBe(
        guidance
      )

      const { crumb } = hidden(await visit(server, jar, guidance))
      const stale = await visit(server, jar, guidance, { ...start, crumb })
      expect(stale.headers.location).toBe(guidance)
      expect((await visit(server, jar, transport)).headers.location).toBe(
        guidance
      )
      const rejected = await visit(server, jar, transport, {
        ...save,
        crumb,
        transportMethod: 'AIR_FREIGHT'
      })
      expect(rejected.statusCode).toBe(400)
      expect(records.get(save.journeyId).notification.transport.mode).toBe(
        'VESSEL'
      )
      expect(records.size).toBe(1)
    }
  )
})
