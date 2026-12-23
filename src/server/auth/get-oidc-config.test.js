import Wreck from '@hapi/wreck'

import { config } from '#/config/config.js'

// The global test setup mocks this module, so load the real implementation
const { getOidcConfig, OIDC_DOCUMENT_TIMEOUT_MS } = await vi.importActual(
  './get-oidc-config.js'
)

describe('#getOidcConfig', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('fetches the well-known document with a timeout and returns its payload', async () => {
    const document = { token_endpoint: 'http://idp/token' }
    const get = vi.spyOn(Wreck, 'get').mockResolvedValue({ payload: document })

    await expect(getOidcConfig()).resolves.toBe(document)
    expect(get).toHaveBeenCalledWith(config.get('defraId.wellKnownUrl'), {
      json: true,
      timeout: OIDC_DOCUMENT_TIMEOUT_MS
    })
  })

  test('propagates fetch failures', async () => {
    vi.spyOn(Wreck, 'get').mockRejectedValue(new Error('timeout'))

    await expect(getOidcConfig()).rejects.toThrow('timeout')
  })
})
