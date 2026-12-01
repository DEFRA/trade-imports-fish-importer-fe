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
  test('preserves saved order, leading zeroes and species weight precision', () => {
    const rows = commodityReviewRows(commodities)

    expect(rows.map((row) => row.map((cell) => cell.text))).toEqual([
      ['16041311', 'European anchovy', '12,345.12567'],
      ['16041311', 'Atlantic herring', '0.000000123456'],
      ['03036611', 'Pollock', '1,234']
    ])
  })

  test('renders an accessible table with a section-level Change link', () => {
    const { environment } = nunjucksConfig.options.compileOptions
    const $ = load(
      environment.render(
        'notification/review-extracted-information/commodity-review/index.njk',
        { commodityRows: commodityReviewRows(commodities) }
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
      '12,345.12567'
    )
    expect(change.text()).toBe('Change commodity details')
    expect(change.attr('href')).toBe('/notification/commodity-details')
  })
})
