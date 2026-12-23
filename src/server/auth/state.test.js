import { createState, validateState } from './state.js'

const createRequest = (stored) => {
  const store = new Map(stored ? [['state', stored]] : [])

  return {
    yar: {
      set: vi.fn((key, value) => store.set(key, value)),
      get: vi.fn((key) => store.get(key)),
      clear: vi.fn((key) => store.delete(key))
    }
  }
}

describe('#state', () => {
  describe('createState', () => {
    test('returns a base64 encoded JSON state with an id and stores it in the session', () => {
      const request = createRequest()

      const state = createState(request)

      const decoded = JSON.parse(Buffer.from(state, 'base64').toString())
      expect(decoded.id).toEqual(expect.any(String))
      expect(request.yar.set).toHaveBeenCalledWith('state', state)
    })

    test('creates a different state each time', () => {
      expect(createState(createRequest())).not.toBe(
        createState(createRequest())
      )
    })
  })

  describe('validateState', () => {
    test('accepts the stored state and clears it', () => {
      const request = createRequest('abc')

      expect(() => validateState(request, 'abc')).not.toThrow()
      expect(request.yar.clear).toHaveBeenCalledWith('state')
    })

    test('rejects a state that does not match and still clears the stored value', () => {
      const request = createRequest('abc')

      expect(() => validateState(request, 'different')).toThrow(
        'Invalid state, possible CSRF attack'
      )
      expect(request.yar.clear).toHaveBeenCalledWith('state')
    })

    test('rejects a missing state when nothing is stored', () => {
      expect(() => validateState(createRequest(), 'abc')).toThrow(
        'Invalid state'
      )
    })

    test('can only be used once', () => {
      const request = createRequest('abc')
      validateState(request, 'abc')

      expect(() => validateState(request, 'abc')).toThrow('Invalid state')
    })
  })
})
