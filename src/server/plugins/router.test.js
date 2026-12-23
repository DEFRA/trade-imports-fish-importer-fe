import { PassThrough } from 'node:stream'
import { createServer as createViteServer } from 'vite'

import { config } from '#/config/config.js'
import { router } from './router.js'

vi.mock('vite', () => ({
  createServer: vi.fn()
}))

describe('#router development assets', () => {
  let server
  const middlewares = vi.fn()
  const originalConfig = {
    isProduction: config.get('isProduction'),
    isTest: config.get('isTest')
  }

  beforeEach(async () => {
    config.set('isProduction', false)
    config.set('isTest', false)
    createViteServer.mockResolvedValue({ middlewares })
    server = {
      register: vi.fn().mockResolvedValue(undefined),
      ext: vi.fn()
    }

    await router.plugin.register(server)
  })

  afterEach(() => {
    config.set('isProduction', originalConfig.isProduction)
    config.set('isTest', originalConfig.isTest)
  })

  function getHook() {
    return server.ext.mock.calls.find(([event]) => event === 'onRequest')[1]
  }

  function buildRequest(path) {
    const res = new PassThrough()
    return {
      path,
      raw: { req: { url: path }, res },
      logger: { error: vi.fn() }
    }
  }

  const h = { continue: Symbol('continue'), abandon: Symbol('abandon') }

  test('registers Vite middleware as an onRequest hook', () => {
    expect(createViteServer).toHaveBeenCalledWith({
      server: { middlewareMode: true },
      appType: 'custom'
    })
    expect(server.ext).toHaveBeenCalledWith('onRequest', expect.any(Function))
  })

  test('ignores requests outside /public', async () => {
    expect(await getHook()(buildRequest('/consignments'), h)).toBe(h.continue)
    expect(middlewares).not.toHaveBeenCalled()
  })

  test('continues to Hapi when Vite calls next() without an error', async () => {
    middlewares.mockImplementation((_req, _res, next) => next())
    const request = buildRequest('/public/missing.js')

    expect(await getHook()(request, h)).toBe(h.continue)
    expect(request.raw.req.url).toBe('/public/missing.js')
  })

  test('rejects when Vite passes an error to next()', async () => {
    const error = new Error('transform failed')
    middlewares.mockImplementation((_req, _res, next) => next(error))
    const request = buildRequest('/public/app.js')

    await expect(getHook()(request, h)).rejects.toBe(error)
    expect(request.logger.error).toHaveBeenCalled()
    expect(request.raw.req.url).toBe('/public/app.js')
  })
})
