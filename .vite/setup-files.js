import { vi } from 'vitest'
import createFetchMock from 'vitest-fetch-mock'

const fetchMock = createFetchMock(vi)

fetchMock.enableMocks()
global.fetch = fetchMock

vi.mock('ioredis')

vi.mock('#/server/auth/get-oidc-config.js', () => ({
  getOidcConfig: vi.fn().mockResolvedValue({
    authorization_endpoint: 'http://localhost/authorize',
    token_endpoint: 'http://localhost/token',
    end_session_endpoint: 'http://localhost/signout'
  }),
  OIDC_DOCUMENT_TIMEOUT_MS: 1000
}))
