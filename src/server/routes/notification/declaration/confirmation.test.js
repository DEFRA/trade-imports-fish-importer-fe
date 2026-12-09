import * as cheerio from 'cheerio'
import { createServer } from '#/server/server.js'
import * as documentSummary from '#/server/services/document-summary/index.js'
import { submittedNotification } from '#/test-helpers/submitted-notification.js'

const auth = {
  strategy: 'session',
  credentials: {
    userId: 'another-colleague',
    organisationId: submittedNotification.organisationId,
    organisationContact: {
      name: 'Renamed organisation',
      email: 'new-contact@example.com'
    },
    role: 'importer'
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
        url.pathname !== `/notifications/${record.id}` ||
        url.searchParams.get('status') !== 'SUBMITTED'
      ) {
        throw new Error(
          'Expected an organisation-scoped submitted notification read'
        )
      }
      return headers['X-Organisation-Id'] === record.organisationId &&
        record.status === 'SUBMITTED'
        ? Response.json(record)
        : new Response(null, { status: 404 })
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function visit(viewer = auth) {
    return server.inject({
      url: `/notification/confirmation/${record.id}`,
      auth: viewer
    })
  }

  test('a receipt shows the submitted consignment, contact and references in order', async () => {
    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)
    const text = (element) => $(element).text().replace(/\s+/g, ' ').trim()
    const rows = $('main dl dt').toArray()
    expect(rows.map(text)).toEqual([
      'Reference number',
      'Importer',
      'Goods 2 commodity codes 3 species',
      'Total net weight',
      'Port of entry',
      'Estimated arrival',
      'Country of export',
      'CHED reference',
      'Catch Certificate',
      'Processing Statement',
      'Non-Manipulation Declaration'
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
    expect(values[7]).toBe('CHEDP.GB.2027.1234567')
    expect(values[8]).toContain('ESP/SGCI/VGO/2026/416')
    expect(values[9]).toContain('MU-PS-2026-0115')
    expect(values[10]).toContain('CATCH.NM.NL.2026.2203911')
    expect($('main table tbody tr').toArray().map(text)).toEqual([
      '03036390 Haddock 2,500.12567 kg',
      'Whiting 0.0004 kg',
      '16042070 Haddock 0.1 kg'
    ])
    expect(text('main')).toContain(
      'A confirmation email has been sent to north-quay-seafood@example.com.'
    )
    expect(text('main')).toContain('Your reference number')
    expect(text('main')).toContain(
      'Keep a record of your reference number. You’ll need it if you contact the Port Health Authority about this import notification.'
    )
    expect(text('main')).toContain(
      'We have sent your notification to the Port Health Authority.'
    )
    expect(text('main')).toContain(
      'The Port Health Authority will review your notification and supporting documents. They may contact you if they need more information.'
    )
    expect(text('main')).toContain(
      'You should make sure the driver or vessel master has a copy of this reference number when arriving at the border.'
    )
    expect(text('main a[href="mailto:north-quay-seafood@example.com"]')).toBe(
      'north-quay-seafood@example.com'
    )
    expect($('.govuk-back-link')).toHaveLength(0)
  })

  test('an older submission without a saved contact still has a receipt without an email link', async () => {
    delete record.notification.importer

    const response = await visit()
    expect(response.statusCode).toBe(200)
    const $ = cheerio.load(response.payload)
    expect($('.govuk-panel strong').text()).toBe(record.reference)
    expect($('main a[href^="mailto:"]')).toHaveLength(0)
    expect($('main').text()).not.toContain('A confirmation email has been sent')
  })

  test('both status links point to the same notification detail, which is not available yet', async () => {
    const response = await visit()
    const $ = cheerio.load(response.payload)
    const links = $('main a')
    const statusLink = links.filter(
      (_, el) => $(el).text().trim() === 'GBN-FIS-26-AXN04'
    )
    expect(statusLink.parent().text().trim()).toBe(
      'You can check the status of your notification anytime using your reference number: GBN-FIS-26-AXN04'
    )
    const destination = statusLink.attr('href')
    expect(destination).toBe('/dashboard/notifications/GBN-FIS-26-AXN04')
    expect(
      links
        .filter(
          (_, el) => $(el).text().trim() === 'View submitted notification'
        )
        .attr('href')
    ).toBe(destination)

    const detail = await server.inject({ url: destination, auth })
    expect(detail.statusCode).toBe(404)
    expect(cheerio.load(detail.payload)('title').text()).toContain(
      'Page not found'
    )
  })

  test.each([
    [
      'Processing Statement',
      'Non-Manipulation Declaration',
      { type: 'non-manipulation-declaration', records: [] }
    ],
    [
      'Non-Manipulation Declaration',
      'Processing Statement',
      { records: [{ type: 'processing-statement' }] }
    ]
  ])(
    'an EU receipt labels an absent %s, but not a supplied unreadable %s, as Not provided',
    async (absent, supplied, file) => {
      record.notification.countryOfExport = 'FR'
      record.notification.exportRegion = 'EU'
      vi.spyOn(documentSummary, 'getDocumentSummary').mockReturnValue([
        { fileName: 'evidence.pdf', ...file }
      ])
      const response = await visit()
      expect(response.statusCode).toBe(200)
      const $ = cheerio.load(response.payload)
      const row = (label) =>
        $('dt').filter((_, el) => $(el).text().trim() === label)
      expect(row(absent).next('dd').text().trim()).toBe('Not provided')
      expect(row(supplied)).toHaveLength(1)
      expect(row(supplied).next('dd').text()).not.toContain('Not provided')
      expect(row('CHED reference')).toHaveLength(0)
      expect(response.payload).not.toContain(record.notification.ched.reference)
    }
  )

  it.todo(
    'shows Other supporting document references on screen and in print when per-notification uploads are connected'
  )
  it.todo(
    'displays a supplied document of a known type with no extracted reference as agreed with Product'
  )
})
