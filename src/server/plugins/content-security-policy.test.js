import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'

describe('#contentSecurityPolicy', () => {
  let server
  const originalUploaderUrl = config.get('cdpUploaderUrl')

  beforeAll(async () => {
    config.set('cdpUploaderUrl', 'https://uploader.example.test')
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    config.set('cdpUploaderUrl', originalUploaderUrl)
    await server.stop({ timeout: 0 })
  })

  test('Should set the CSP policy header', async () => {
    // Use a public page to test the CSP header without requiring authentication.
    const resp = await server.inject({
      method: 'GET',
      url: '/cookies'
    })

    expect(resp.headers['content-security-policy'].split(';')).toContain(
      "form-action 'self'"
    )
  })
})
