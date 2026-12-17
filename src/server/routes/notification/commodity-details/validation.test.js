import {
  resolveCommoditySelections,
  validateSubmittedCommodities
} from './validation.js'

const salmon = {
  commodityCode: '03021400',
  description: 'Fresh salmon',
  species: [
    {
      speciesCode: 'SAL',
      commonName: 'Atlantic salmon',
      scientificName: 'Salmo salar',
      netWeightKg: 500
    }
  ],
  totalNetWeightKg: 500
}
const referenceData = [
  {
    code: '03021400',
    name: 'Fresh salmon',
    species: [
      {
        faoCode: 'SAL',
        commonName: 'Atlantic salmon',
        scientificName: 'Salmo salar'
      }
    ]
  },
  {
    code: '03025100',
    name: 'Fresh cod',
    species: [
      { faoCode: 'COD', commonName: 'Atlantic cod', scientificName: null }
    ]
  }
]

describe('Commodity details validation', () => {
  test.each([
    ['malformed JSON', 'not json'],
    ['an empty list', '[]'],
    [
      'a total that does not match the species weights',
      JSON.stringify([{ ...salmon, totalNetWeightKg: 1 }])
    ],
    ['duplicate commodity codes', JSON.stringify([salmon, salmon])]
  ])('rejects %s', (_label, commodities) => {
    expect(() => validateSubmittedCommodities({ commodities })).toThrow(
      expect.objectContaining({ statusCode: 400 })
    )
  })

  test.each([
    [0.1, 0.2, 0.30000000000000004],
    [100_000_000_000_000, 0.001, 100_000_000_000_000]
  ])('rejects an inexact total for %s kg and %s kg', (first, second, total) => {
    const commodities = JSON.stringify([
      {
        ...salmon,
        species: [
          { ...salmon.species[0], netWeightKg: first },
          { speciesCode: 'COH', commonName: 'Coho salmon', netWeightKg: second }
        ],
        totalNetWeightKg: total
      }
    ])

    expect(() => validateSubmittedCommodities({ commodities })).toThrow(
      expect.objectContaining({ statusCode: 400 })
    )
  })

  test('accepts commodities already parsed from a JSON request body', () => {
    expect(validateSubmittedCommodities({ commodities: [salmon] })).toEqual([
      salmon
    ])
  })

  test('rejects a submission without commodities', () => {
    expect(() => validateSubmittedCommodities({})).toThrow(
      expect.objectContaining({ statusCode: 400 })
    )
  })

  function commodityWithWeight(netWeightKg) {
    return JSON.stringify([
      {
        ...salmon,
        species: [{ ...salmon.species[0], netWeightKg }],
        totalNetWeightKg: netWeightKg
      }
    ])
  }

  test.each([1, 1.2, 1.234, 0.001])(
    'accepts weight %s with no more than 3 decimal places',
    (netWeightKg) => {
      const [validated] = validateSubmittedCommodities({
        commodities: commodityWithWeight(netWeightKg)
      })

      expect(validated.species[0].netWeightKg).toBe(netWeightKg)
    }
  )

  test.each([1.2345, 0.0004])(
    'rejects weight %s with more than 3 decimal places',
    (netWeightKg) => {
      expect(() =>
        validateSubmittedCommodities({
          commodities: commodityWithWeight(netWeightKg)
        })
      ).toThrow(expect.objectContaining({ statusCode: 400 }))
    }
  )

  test('rejects duplicate species codes regardless of casing or whitespace', () => {
    const [species] = salmon.species
    const commodities = JSON.stringify([
      {
        ...salmon,
        species: [species, { ...species, speciesCode: ' sal ' }],
        totalNetWeightKg: species.netWeightKg * 2
      }
    ])

    expect(() => validateSubmittedCommodities({ commodities })).toThrow(
      expect.objectContaining({ statusCode: 400 })
    )
  })

  test('uses reference codes and names without changing the submitted weights', () => {
    const commodities = validateSubmittedCommodities({
      commodities: JSON.stringify([
        {
          ...salmon,
          commodityCode: ' 03021400 ',
          description: 'Submitted salmon description',
          species: [
            {
              ...salmon.species[0],
              speciesCode: ' sal ',
              commonName: 'Submitted salmon name',
              scientificName: 'Submitted scientific name'
            }
          ]
        },
        {
          commodityCode: '03025100',
          species: [
            {
              speciesCode: 'COD',
              commonName: 'Submitted cod name',
              scientificName: 'Submitted scientific name',
              netWeightKg: 300
            }
          ],
          totalNetWeightKg: 300
        }
      ])
    })

    expect(
      resolveCommoditySelections(commodities, referenceData)
    ).toStrictEqual([
      salmon,
      {
        commodityCode: '03025100',
        description: 'Fresh cod',
        species: [
          { speciesCode: 'COD', commonName: 'Atlantic cod', netWeightKg: 300 }
        ],
        totalNetWeightKg: 300
      }
    ])
  })

  test.each([
    ['an unknown commodity', '00000000', 'SAL', 'Unknown commodity code'],
    [
      'an unknown species',
      '03021400',
      'ZZZ',
      'Species is not listed for commodity'
    ],
    [
      'a species listed under a different commodity',
      '03021400',
      'COD',
      'Species is not listed for commodity'
    ]
  ])('rejects %s', (_label, commodityCode, speciesCode, message) => {
    const commodities = [
      {
        ...salmon,
        commodityCode,
        species: [{ ...salmon.species[0], speciesCode }]
      }
    ]

    expect(() =>
      resolveCommoditySelections(commodities, referenceData)
    ).toThrow(expect.objectContaining({ statusCode: 400, message }))
  })
})
