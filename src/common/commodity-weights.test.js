import {
  hasAtMostWeightDecimalPlaces,
  sumSpeciesWeights
} from './commodity-weights.js'

describe('#hasAtMostWeightDecimalPlaces', () => {
  test.each(['1.2340', '0.5000', '12.000'])(
    'ignores trailing zeros in entered weight %s',
    (weight) => {
      expect(hasAtMostWeightDecimalPlaces(weight)).toBe(true)
    }
  )

  test.each(['1.23450', '0.00040'])(
    'rejects entered weight %s with more than 3 significant decimal places',
    (weight) => {
      expect(hasAtMostWeightDecimalPlaces(weight)).toBe(false)
    }
  )
})

describe('#sumSpeciesWeights', () => {
  test('adds decimal weights exactly', () => {
    expect(
      sumSpeciesWeights([{ netWeightKg: 0.1 }, { netWeightKg: 0.2 }])
    ).toEqual({ totalNetWeightKg: 0.3 })
  })

  test('reports an overflow when the total is too large to represent', () => {
    expect(
      sumSpeciesWeights([
        { netWeightKg: Number.MAX_VALUE },
        { netWeightKg: Number.MAX_VALUE }
      ])
    ).toEqual({ error: 'overflow' })
  })
})
