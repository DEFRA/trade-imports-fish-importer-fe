import { config } from '#/config/config.js'
import { getUploadFormCspOptions } from '#/server/plugins/content-security-policy.js'
import { createServer } from '#/server/server.js'

describe('#contentSecurityPolicy', () => {
  const defraIdOrigin = new URL(config.get('defraId.wellKnownUrl')).origin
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
      `form-action 'self' ${defraIdOrigin}`
    )
  })

  describe('upload form policy', () => {
    const originalEnvironment = config.get('cdpEnvironment')

    afterEach(() => {
      config.set('cdpEnvironment', originalEnvironment)
    })

    test('allows forms to post to the local uploader origin', () => {
      config.set('cdpEnvironment', 'local')

      expect(getUploadFormCspOptions().formAction).toEqual([
        'self',
        defraIdOrigin,
        'https://uploader.example.test'
      ])
    })

    test.each(['dev', 'test', 'perf-test', 'prod'])(
      'keeps forms on the same origin in %s, where CDP routes uploads through this host',
      (environment) => {
        config.set('cdpEnvironment', environment)

        expect(getUploadFormCspOptions().formAction).toEqual([
          'self',
          defraIdOrigin
        ])
      }
    )
  })
})
