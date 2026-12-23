import * as cheerio from 'cheerio'
import { createServer } from '#/server/server.js'
import * as documentSummary from '#/server/services/document-summary/index.js'
import { submittedNotification } from '#/test-helpers/submitted-notification.js'
import { ROLES } from '#/server/common/constants/roles.js'

const unknownId = 'f52fb5fe-cae6-47ee-a1b0-9cb69895349c'
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'another-colleague',
    organisationId: submittedNotification.organisationId,
    email: 'north-quay-seafood@example.com',
    organisationName: 'North Quay Seafood Ltd',
    roles: [ROLES.IMPORTER],
    scopes: [ROLES.IMPORTER]
  }
}

describe('Submitted notification receipt', () => {
  let server
  let record

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })
  afterAll(() => server.stop({ timeout: 0 }))
  beforeEach(() => {
    record = structuredClone(submittedNotification)
    vi.stubGlobal('fetch', async (url, { headers }) => {
      if (
        ![
          `/notifications/${record.id}`,
          `/notifications/${unknownId}`
        ].includes(url.pathname) ||
        url.searchParams.get('status') !== 'SUBMITTED'
      ) {
        throw new Error(
          'Expected an organisation-scoped submitted notification read'
        )
      }
      return url.pathname === `/notifications/${record.id}` &&
        headers['X-Organisation-Id'] === record.organisationId &&
        record.status === 'SUBMITTED'
        ? Response.json(record)
        : new Response(null, { status: 404 })
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function visit(viewer = auth, id = record.id) {
    return server.inject({
      url: `/notification/confirmation/${id}`,
      auth: viewer
    })
  }

  test.each([
    ['invalid ID', { id: 'not-a-uuid' }, 404],
    ['unknown notification', { id: unknownId }, 404],
    ['draft', { status: 'DRAFT' }, 404],
    ['another organisation', { organisationId: 'other-organisation' }, 404],
    ['disallowed role', { roles: ['Inspector'] }, 403]
  ])('does not show a receipt for %s', async (_, options, statusCode) => {
    const { id, status, ...credentials } = options
    if (status) {
      record.status = status
    }
    const response = await visit(
      { ...auth, credentials: { ...auth.credentials, ...credentials } },
      id
    )
    expect(response.statusCode).toBe(statusCode)
    expect(response.payload).not.toContain(record.reference)
    expect(response.payload).not.toContain(record.notification.importer.email)
    expect(response.payload).not.toContain('Notification details')
  })

  test('a receipt shows the submitted consignment, contact and references in order', async () => {
    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)
    const text = (element) => $(element).text().replace(/\s+/g, ' ').trim()
    const rows = $('main dl dt').toArray()
    expect(rows.map(text)).toEqual([
      'FIS reference number',
      'Importer',
      'Goods 2 commodity codes 3 species',
      'Total net weight',
      'Port of entry',
      'Estimated arrival',
      'Country of export',
      'Catch Certificate',
      'Processing Statement',
      'Non-Manipulation declaration',
      'CHED reference'
    ])
    const values = rows.map((row) => text($(row).next('dd')))
    expect(values.slice(0, 2)).toEqual([
      'GBN-FIS-26-AXN04',
      'North Quay Seafood Ltd'
    ])
    expect(values.slice(3, 7)).toEqual([
      '2,500.22607 kg',
      'Felixstowe',
      '31/01/2027 at 09:30',
      'Iceland'
    ])
    expect(values[7]).toContain('ESP/SGCI/VGO/2026/416')
    expect(values[8]).toContain('MU-PS-2026-0115')
    expect(values[9]).toContain('CATCH.NM.NL.2026.2203911')
    expect(values[10]).toBe('CHEDP.GB.2027.1234567')
    expect($('.app-receipt-goods-print tbody tr').toArray().map(text)).toEqual([
      '03036390 Haddock 2,500.12567 kg',
      'Whiting 0.0004 kg',
      '16042070 Haddock 0.1 kg'
    ])
    expect(text('main')).toContain(
      'A confirmation email has been sent to north-quay-seafood@example.com.'
    )
    expect(text('main')).toContain('Your reference number')
    expect(text('main')).toContain(
      'We have received your seafood import notification.'
    )
    expect(text('main')).toContain(
      'Keep a record of your reference number. You’ll need it if you contact the relevant competent authority about your notification.'
    )
    expect(text('main')).toContain(
      'We have sent your notification to the relevant competent authority.'
    )
    expect(text('main')).toContain(
      'They will review your notification and supporting documents. They may contact you if they need more information.'
    )
    expect(text('main a[href="mailto:north-quay-seafood@example.com"]')).toBe(
      'north-quay-seafood@example.com'
    )
    expect($('.govuk-back-link')).toHaveLength(0)
  })

  test('the native goods disclosure keeps commodity codes with species split across the preview', async () => {
    const [commodity] = record.notification.commodities
    commodity.species.push({
      speciesCode: 'MAC',
      commonName: 'Atlantic mackerel',
      netWeightKg: 1.5
    })
    commodity.totalNetWeightKg = 2501.62607

    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)
    const details = $('main details').filter((_, element) =>
      $(element).children('summary').text().includes('Show more goods')
    )
    const preview = details.prev('[aria-label="Submitted goods"]')
    const rowTexts = (table) =>
      table
        .find('tbody tr')
        .toArray()
        .map((row) => $(row).text().replace(/\s+/g, ' ').trim())

    expect(details).toHaveLength(1)
    expect(details.is('[open]')).toBe(false)
    expect(rowTexts(preview)).toEqual([
      '03036390 Haddock 2,500.12567 kg',
      'Whiting 0.0004 kg'
    ])
    expect(rowTexts(details)).toEqual([
      '03036390 Atlantic mackerel 1.5 kg',
      '16042070 Haddock 0.1 kg'
    ])
    const printGoods = $('.app-receipt-goods-print')
    expect(rowTexts(printGoods)).toEqual([
      '03036390 Haddock 2,500.12567 kg',
      'Whiting 0.0004 kg',
      'Atlantic mackerel 1.5 kg',
      '16042070 Haddock 0.1 kg'
    ])
    expect(
      printGoods.find('th[scope="rowgroup"]').first().attr('rowspan')
    ).toBe('3')
  })

  test('a receipt with two species shows both without a goods disclosure', async () => {
    record.notification.commodities.pop()
    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)

    expect($('main details summary').text()).not.toContain('Show more goods')
    expect($('main table')).toHaveLength(1)
    expect($('main table tbody tr')).toHaveLength(2)
  })

  test('the receipt includes both print actions and instructions for browsers without JavaScript', async () => {
    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)

    expect(
      $('#receipt-print-action[hidden] button')
        .toArray()
        .map((button) => $(button).text())
    ).toEqual(['Save', 'print this page'])
    expect($('#receipt-print:not([hidden])').text()).toContain(
      'Use your browser’s print option'
    )
  })

  test.each([
    ['AGENT', undefined, 'Agent', 'Harbourgate', 'agency@example.com'],
    [
      'IMPORTER',
      'AGENT',
      'Importer',
      'North Quay Seafood Ltd',
      'north-quay-seafood@example.com'
    ],
    [undefined, 'AGENT', 'Agent', 'Harbourgate', 'agency@example.com']
  ])(
    'shows the saved contact for responsible party %s and creator role %s',
    async (party, role, label, name, email) => {
      record.notification.responsibleParty = party
      record.notification.agent = {
        name: 'Harbourgate',
        email: 'agency@example.com'
      }
      if (role) {
        record.createdBy = { userId: 'creator', actingAs: role }
      }

      const response = await visit()
      expect(response.statusCode).toBe(200)
      const $ = cheerio.load(response.payload)
      expect($('main dt').eq(1).text().trim()).toBe(label)
      expect($('main dd').eq(1).text().trim()).toBe(name)
      expect($('main a[href^="mailto:"]').text()).toBe(email)
    }
  )

  test('an older submission without a saved contact still has a receipt without an email link', async () => {
    delete record.notification.importer

    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)
    expect($('.govuk-panel strong').text()).toBe(record.reference)
    expect($('main a[href^="mailto:"]')).toHaveLength(0)
    expect($('main').text()).not.toContain('A confirmation email has been sent')
  })

  test('the receipt shows a View submitted notification button without a dashboard link', async () => {
    const response = await visit()
    const $ = cheerio.load(response.payload)

    const action = $('#receipt-print-action + button[type="button"]')
    expect(action.text().trim()).toBe('View submitted notification')
    expect($('main a[href^="/dashboard"]')).toHaveLength(0)
    expect($('main').text()).not.toContain('You can check the status')
  })

  test.each([
    [
      'Processing Statement',
      'Non-Manipulation declaration',
      { type: 'non-manipulation-declaration', records: [] }
    ],
    [
      'Non-Manipulation declaration',
      'Processing Statement',
      { records: [{ type: 'processing-statement' }] }
    ]
  ])(
    'an EU receipt shows Not provided for an absent %s and Reference unavailable alongside readable %s references',
    async (absent, supplied, file) => {
      record.notification.countryOfExport = 'FR'
      record.notification.exportRegion = 'EU'
      vi.spyOn(documentSummary, 'getDocumentSummary').mockReturnValue([
        { fileName: 'evidence.pdf', ...file },
        {
          fileName: 'readable.pdf',
          records: [
            {
              type: file.type ?? file.records[0].type,
              reference: 'READABLE-001'
            }
          ]
        }
      ])
      const response = await visit()
      expect(response.statusCode).toBe(200)
      const $ = cheerio.load(response.payload)
      const row = (label) =>
        $('dt').filter((_, el) => $(el).text().trim() === label)
      expect(row(absent).next('dd').text().trim()).toBe('Not provided')
      expect(
        row(supplied)
          .next('dd')
          .find('li')
          .toArray()
          .map((item) => $(item).text().trim())
      ).toEqual(['Reference unavailable,', 'READABLE-001'])
      expect(row('CHED reference')).toHaveLength(0)
      expect(response.payload).not.toContain(record.notification.ched.reference)
    }
  )

  it.todo(
    'shows Other supporting document references on screen and in print when per-notification uploads are connected'
  )
})
