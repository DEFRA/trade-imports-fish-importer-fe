import { vi } from 'vitest'
import Wreck from '@hapi/wreck'
import createFetchMock from 'vitest-fetch-mock'

const fetchMock = createFetchMock(vi)

fetchMock.enableMocks()
global.fetch = fetchMock

vi.mock('ioredis')

Wreck.get = vi.fn(async (url) => {
  if (!url.endsWith('/.well-known/openid-configuration')) {
    throw new Error(`Unexpected request to ${url}`)
  }
  const { origin } = new URL(url)
  return {
    res: { statusCode: 200 },
    payload: {
      issuer: `${origin}/issuer`,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/token`,
      jwks_uri: `${origin}/keys`,
      end_session_endpoint: `${origin}/signout`
    }
  }
})
