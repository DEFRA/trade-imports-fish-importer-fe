import {
  addCommodityRow,
  flattenSavedCommodities,
  prepareCommoditySubmission
} from './rows.js'

const commodity = { code: '03025110', name: 'Fresh cod' }
const cod = {
  faoCode: 'COD',
  commonName: 'Cod',
  scientificName: 'Gadus morhua'
}
const haddock = { faoCode: 'HAD', commonName: 'Haddock' }
const emptyFields = { code: '', species: '', weight: '' }
const saved = [
  {
    commodityCode: ' 03025110 ',
    description: 'Saved description',
    species: [{ speciesCode: ' cod ', commonName: 'Cod', netWeightKg: 5 }]
  }
]

test('restores saved rows and uses the first description when grouping a new species', () => {
  const rows = flattenSavedCommodities(saved)

  expect(addCommodityRow(rows, commodity, haddock, ' 2.5 ')).toEqual([])
  expect(rows[1].description).toBe('Saved description')
  expect(prepareCommoditySubmission(rows, emptyFields)).toEqual({
    commodities: [
      {
        commodityCode: ' 03025110 ',
        description: 'Saved description',
        species: [
          saved[0].species[0],
          { speciesCode: 'HAD', commonName: 'Haddock', netWeightKg: 2.5 }
        ],
        totalNetWeightKg: 7.5
      }
    ]
  })
})

test.each([
  ['0.1', '0.2', 0.3],
  ['0.001', '0.002', 0.003]
])('sums %s kg and %s kg as exact decimals', (first, second, total) => {
  const rows = []
  expect(addCommodityRow(rows, commodity, cod, first)).toEqual([])
  expect(addCommodityRow(rows, commodity, haddock, second)).toEqual([])

  const { commodities } = prepareCommoditySubmission(rows, emptyFields)
  expect(commodities[0].totalNetWeightKg).toBe(total)
})

test('keeps reference names for a new commodity', () => {
  const rows = []

  expect(addCommodityRow(rows, commodity, cod, '1')).toEqual([])
  expect(rows).toEqual([
    {
      commodityCode: '03025110',
      description: 'Fresh cod',
      speciesCode: 'COD',
      commonName: 'Cod',
      scientificName: 'Gadus morhua',
      netWeightKg: 1
    }
  ])
})

test('rejects duplicate species for a commodity regardless of case or whitespace', () => {
  const rows = flattenSavedCommodities(saved)
  expect(addCommodityRow(rows, commodity, cod, '2')).toEqual([
    {
      id: 'species',
      message: 'This commodity and species have already been added'
    }
  ])
  expect(rows).toHaveLength(1)
})

test.each(['0', '-1', '1e3', '.5', '9'.repeat(310)])(
  'rejects invalid weight %s without adding a row',
  (weight) => {
    const rows = []
    expect(addCommodityRow(rows, commodity, cod, weight)).toEqual([
      { id: 'weight', message: 'Enter a valid weight in kilograms' }
    ])
    expect(rows).toEqual([])
  }
)

test.each(['1.00000000000000001', '9007199254740993'])(
  'rejects weight %s instead of rounding it when adding a row',
  (weight) => {
    const rows = []
    expect(addCommodityRow(rows, commodity, cod, weight)).toEqual([
      { id: 'weight', message: 'Enter a weight with fewer digits' }
    ])
    expect(rows).toEqual([])
  }
)

test.each(['1', '1.2', '1.234', '0.001'])(
  'accepts weight %s with no more than 3 decimal places',
  (weight) => {
    const rows = []
    expect(addCommodityRow(rows, commodity, cod, weight)).toEqual([])
    expect(rows).toHaveLength(1)
  }
)

test.each(['1.2345', '0.0004'])(
  'rejects weight %s with more than 3 decimal places without adding a row',
  (weight) => {
    const rows = []
    expect(addCommodityRow(rows, commodity, cod, weight)).toEqual([
      {
        id: 'weight',
        message: 'Enter a weight with no more than 3 decimal places'
      }
    ])
    expect(rows).toEqual([])
  }
)

test('rejects submission with an unfinished entry or no rows', () => {
  expect(
    prepareCommoditySubmission(flattenSavedCommodities(saved), {
      ...emptyFields,
      weight: '5'
    }).error?.message
  ).toBe('Add or clear selected commodity details before continuing')
  expect(prepareCommoditySubmission([], emptyFields).error?.message).toBe(
    'Add at least one commodity before continuing.'
  )
})

function savedCod(netWeightKg) {
  return [
    {
      commodityCode: '03025110',
      description: 'Fresh cod',
      species: [{ speciesCode: 'COD', commonName: 'Cod', netWeightKg }]
    }
  ]
}

const restoredWeightError = {
  error: {
    id: 'weight',
    message:
      'Cod (03025110) has a weight with more than 3 decimal places. Remove it and add it again with a weight to no more than 3 decimal places'
  }
}

test('rejects a restored row with more than 3 decimal places before submitting', () => {
  const rows = flattenSavedCommodities(savedCod(1.2345))

  expect(prepareCommoditySubmission(rows, emptyFields)).toEqual(
    restoredWeightError
  )
})

test('rejects a restored row with more than 3 decimal places alongside a valid row', () => {
  const rows = [
    ...flattenSavedCommodities([
      {
        commodityCode: '03025200',
        description: 'Fresh haddock',
        species: [{ speciesCode: 'HAD', commonName: 'Haddock', netWeightKg: 2 }]
      }
    ]),
    ...flattenSavedCommodities(savedCod(1.2345))
  ]

  expect(prepareCommoditySubmission(rows, emptyFields)).toEqual(
    restoredWeightError
  )
})

test.each([1, 1.2, 1.234, 0.001])(
  'submits a restored row with weight %s',
  (netWeightKg) => {
    const rows = flattenSavedCommodities(savedCod(netWeightKg))

    expect(prepareCommoditySubmission(rows, emptyFields)).toEqual({
      commodities: [
        {
          ...savedCod(netWeightKg)[0],
          totalNetWeightKg: netWeightKg
        }
      ]
    })
  }
)

test('rejects individually finite weights that overflow their commodity total', () => {
  const rows = []
  const weight = '1' + '0'.repeat(308)
  expect(addCommodityRow(rows, commodity, cod, weight)).toEqual([])
  expect(addCommodityRow(rows, commodity, haddock, weight)).toEqual([])
  expect(prepareCommoditySubmission(rows, emptyFields)).toEqual({
    error: {
      id: 'weight',
      message: 'The total weight for a commodity is too large'
    }
  })
})

test('rejects weights whose exact total cannot be sent as a JSON number', () => {
  const rows = []
  expect(addCommodityRow(rows, commodity, cod, '9007199254740992')).toEqual([])
  expect(addCommodityRow(rows, commodity, haddock, '1')).toEqual([])

  expect(prepareCommoditySubmission(rows, emptyFields)).toEqual({
    error: {
      id: 'weight',
      message: 'Enter weights for the commodity with fewer digits'
    }
  })
})
