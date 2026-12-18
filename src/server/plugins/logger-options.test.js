import { getTraceId } from '@defra/hapi-tracing'

import { loggerOptions } from './logger-options.js'

vi.mock('@defra/hapi-tracing', () => ({ getTraceId: vi.fn() }))

describe('#loggerOptions', () => {
  test('adds the current request trace id to each log entry', () => {
    vi.mocked(getTraceId).mockReturnValue('trace-123')

    expect(loggerOptions.mixin()).toEqual({ trace: { id: 'trace-123' } })
  })

  test('omits trace details when logging outside a traced request', () => {
    vi.mocked(getTraceId).mockReturnValue(null)

    expect(loggerOptions.mixin()).toEqual({})
  })
})
