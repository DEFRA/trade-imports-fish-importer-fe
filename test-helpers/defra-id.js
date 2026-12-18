import { generateKeyPairSync } from 'node:crypto'
import Jwt from '@hapi/jwt'
import Wreck from '@hapi/wreck'
import { vi } from 'vitest'
import { cookieHeader, receiveCookies } from './notification-journey.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048
})
const kid = 'test-signing-key'

export function providerTokens(claims = {}) {
  const token = Jwt.token.generate(
    {
      iss: 'http://localhost:3007/issuer',
      aud: 'trade-imports-fish-importer-fe',
      exp: Math.floor(Date.now() / 1000) + 3600,
      contactId: 1234567890,
      firstName: 'Test',
      lastName: 'Importer',
      currentRelationshipId: 'alder',
      relationships: [
        'birch:200:Birch Foods Ltd:1:External:0',
        'alder:100:Alder Foods Ltd:1:External:0'
      ],
      roles: ['birch:Agent:3', 'alder:Notifier:3', 'alder:Viewer:3'],
      ...claims
    },
    { key: privateKey, algorithm: 'RS256' },
    { header: { kid } }
  )
  return {
    access_token: token,
    refresh_token: 'test-refresh',
    id_token: 'test-id-hint'
  }
}

export async function visit(server, jar, url, payload, headers = {}) {
  const response = await server.inject({
    url,
    method: payload ? 'POST' : 'GET',
    headers: { ...headers, cookie: cookieHeader(jar) },
    payload
  })
  receiveCookies(jar, response)
  return response
}

function mockSigningKeys() {
  Wreck.get.mockResolvedValueOnce({
    res: { statusCode: 200 },
    payload: { keys: [{ kid, ...publicKey.export({ format: 'jwk' }) }] }
  })
}

export function mockRefresh(tokens) {
  mockSigningKeys()
  return vi
    .spyOn(Wreck, 'post')
    .mockClear()
    .mockImplementationOnce(async () => {
      return { res: { statusCode: 200 }, payload: await tokens }
    })
}

export async function signIn(server, jar, tokens, url = '/auth/sign-in') {
  const start = await visit(server, jar, url)
  const { searchParams } = new URL(start.headers.location)
  const callback = new URL(searchParams.get('redirect_uri'))
  callback.searchParams.set('state', searchParams.get('state'))
  callback.searchParams.set('code', 'test-code')
  vi.spyOn(Wreck, 'post').mockResolvedValueOnce({
    res: { statusCode: 200 },
    payload: Buffer.from(JSON.stringify(tokens))
  })
  mockSigningKeys()
  return visit(server, jar, callback.pathname + callback.search)
}
