import { load } from 'cheerio'
import { nunjucksConfig } from '#/config/nunjucks/nunjucks.js'
import { commodityReviewRows } from './index.js'

const commodities = [
  {
    commodityCode: '16041311',
    species: [
      { commonName: 'European anchovy', netWeightKg: 12345.12567 },
      { commonName: 'Atlantic herring', netWeightKg: 0.000000123456 }
    ]
  },
  {
    commodityCode: '03036611',
    species: [{ commonName: 'Pollock', netWeightKg: 1234 }]
  }
]

describe('Commodity review', () => {
  test('preserves saved order and leading zeroes', () => {
    const rows = commodityReviewRows(commodities)

    expect(rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ['16041311', 'European anchovy', '12,345.126'],
      ['16041311', 'Atlantic herring', '0'],
      ['03036611', 'Pollock', '1,234']
    ])
  })

  test.each([
    [12345.12567, '12,345.126'],
    [12.5, '12.5'],
    [1000, '1,000'],
    [0.1235, '0.124'],
    [0.0004, '0']
  ])('shows weight %s as %s', (netWeightKg, expected) => {
    const [[, , weight]] = commodityReviewRows([
      {
        commodityCode: '03036611',
        species: [{ commonName: 'Pollock', netWeightKg }]
      }
    ])

    expect(weight.text).toBe(expected)
  })

  test('renders an accessible table with a section-level Change link', () => {
    const { environment } = nunjucksConfig.options.compileOptions
    const $ = load(
      environment.render(
        'notification/review-extracted-information/commodity-review/index.njk',
        { commodityRows: commodityReviewRows(commodities), page: 1 }
      )
    )
    const table = $('table')
    const change = $('a')

    expect($(`#${table.attr('aria-labelledby')}`).text()).toBe(
      'Commodity details'
    )
    expect(
      table
        .find('thead th[scope="col"]')
        .map((_, cell) => $(cell).text())
        .get()
    ).toEqual(['Commodity code', 'Species', 'Weight (kg)'])
    expect(table.find('tbody tr')).toHaveLength(3)
    expect(table.find('td.govuk-table__cell--numeric').first().text()).toBe(
      '12,345.126'
    )
    expect(change.text()).toBe('Change commodity details')
    expect(change.attr('href')).toBe(
      '/notification/commodity-details?from=review&page=1'
    )
  })

  test('puts the table in a focusable scroll region labelled by the heading', () => {
    const { environment } = nunjucksConfig.options.compileOptions
    const $ = load(
      environment.render(
        'notification/review-extracted-information/commodity-review/index.njk',
        { commodityRows: commodityReviewRows(commodities), page: 1 }
      )
    )
    const region = $('table').parent()

    expect(region.attr('role')).toBe('region')
    expect(region.attr('tabindex')).toBe('0')
    expect(region.hasClass('app-table-scroll')).toBe(true)
    expect($(`#${region.attr('aria-labelledby')}`).text()).toBe(
      'Commodity details'
    )
  })
})
