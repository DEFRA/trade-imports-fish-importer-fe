import Wreck from '@hapi/wreck'

import { config } from '#/config/config.js'
import { refreshTokens } from './refresh-tokens.js'
import { getOidcConfig } from './get-oidc-config.js'

vi.mock('./get-oidc-config.js')

describe('#refreshTokens', () => {
  beforeEach(() => {
    vi.mocked(getOidcConfig).mockResolvedValue({
      token_endpoint: 'http://idp/token'
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('posts a refresh_token grant to the token endpoint and returns the payload', async () => {
    const tokens = { access_token: 'a', refresh_token: 'r' }
    const post = vi.spyOn(Wreck, 'post').mockResolvedValue({ payload: tokens })

    await expect(refreshTokens('old-refresh')).resolves.toBe(tokens)

    const [url, options] = post.mock.calls[0]
    const body = new URLSearchParams(options.payload)
    expect(url).toBe('http://idp/token')
    expect(options).toMatchObject({
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      json: true,
      timeout: 3000
    })
    expect(Object.fromEntries(body)).toEqual({
      client_id: config.get('defraId.clientId'),
      client_secret: config.get('defraId.clientSecret'),
      grant_type: 'refresh_token',
      scope: `openid offline_access ${config.get('defraId.clientId')}`,
      refresh_token: 'old-refresh',
      redirect_uri: config.get('defraId.redirectUrl')
    })
  })

  test('propagates token endpoint failures', async () => {
    vi.spyOn(Wreck, 'post').mockRejectedValue(new Error('invalid_grant'))

    await expect(refreshTokens('old-refresh')).rejects.toThrow('invalid_grant')
  })
})
