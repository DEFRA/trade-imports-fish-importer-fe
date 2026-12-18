import { createServer } from '#/server/server.js'

describe('#contentSecurityPolicy', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  test('allows form redirects only to this service and the Defra ID browser origin', async () => {
    // Use a public page to test the CSP header without requiring authentication.
    const resp = await server.inject({
      method: 'GET',
      url: '/cookies'
    })

    const directives = resp.headers['content-security-policy'].split(/;\s*/)
    expect(directives.find((value) => value.startsWith('form-action'))).toBe(
      "form-action 'self' http://localhost:3007"
    )
    expect(
      directives.filter((value) => value.includes('localhost:3007'))
    ).toHaveLength(1)
  })
})
