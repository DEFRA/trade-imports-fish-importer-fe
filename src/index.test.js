import process from 'node:process'

import { startServer } from '#/server/common/helpers/start-server.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'

vi.mock('#/server/common/helpers/start-server.js', () => ({
  startServer: vi.fn()
}))
vi.mock('#/server/common/helpers/logging/logger.js', () => {
  const logger = { info: vi.fn(), error: vi.fn() }
  return { createLogger: () => logger }
})

describe('#index', () => {
  const initialExitCode = process.exitCode
  let rejectionHandler

  async function startEntryPoint() {
    const processOn = vi.spyOn(process, 'on')
    try {
      vi.resetModules()
      await import('./index.js')
      rejectionHandler = processOn.mock.calls.find(
        ([event]) => event === 'unhandledRejection'
      )?.[1]
    } finally {
      processOn.mockRestore()
    }
  }

  afterEach(() => {
    process.removeListener('unhandledRejection', rejectionHandler)
    process.exitCode = initialExitCode
  })

  test('starts the server', async () => {
    await startEntryPoint()

    expect(startServer).toHaveBeenCalledOnce()
  })

  test('logs an unhandled rejection and marks the process as failed', async () => {
    const error = new Error('Unexpected failure')
    await startEntryPoint()

    rejectionHandler(error)

    const logger = createLogger()
    expect(logger.info).toHaveBeenCalledWith('Unhandled rejection')
    expect(logger.error).toHaveBeenCalledWith(error)
    expect(process.exitCode).toBe(1)
  })
})
