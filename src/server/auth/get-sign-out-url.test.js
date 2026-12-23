import { config } from '#/config/config.js'
import { getSignOutUrl } from './get-sign-out-url.js'
import { getOidcConfig } from './get-oidc-config.js'
import { createState } from './state.js'

vi.mock('./get-oidc-config.js')
vi.mock('./state.js')

describe('#getSignOutUrl', () => {
  const request = { yar: {} }

  beforeEach(() => {
    vi.mocked(getOidcConfig).mockResolvedValue({
      end_session_endpoint: 'http://idp/signout?existing=1'
    })
    vi.mocked(createState).mockReturnValue('state-value')
  })

  test('builds the end session URL with the redirect, token hint and state', async () => {
    const url = new URL(await getSignOutUrl(request, 'id-token'))

    expect(`${url.origin}${url.pathname}`).toBe('http://idp/signout')
    expect(url.searchParams.get('existing')).toBe('1')
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe(
      config.get('defraId.signOutRedirectUrl')
    )
    expect(url.searchParams.get('id_token_hint')).toBe('id-token')
    expect(url.searchParams.get('state')).toBe('state-value')
    expect(createState).toHaveBeenCalledWith(request)
  })

  test('omits the id token hint when there is no ID token', async () => {
    const url = new URL(await getSignOutUrl(request, undefined))

    expect(url.searchParams.has('id_token_hint')).toBe(false)
  })

  test('encodes values that contain reserved characters', async () => {
    const result = await getSignOutUrl(request, 'a b&c=d')

    expect(new URL(result).searchParams.get('id_token_hint')).toBe('a b&c=d')
    expect(result).not.toContain('a b&c=d')
  })
})
