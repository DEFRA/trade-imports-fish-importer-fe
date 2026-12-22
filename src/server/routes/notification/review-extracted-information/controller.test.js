import { load } from 'cheerio'
import { createServer } from '#/server/server.js'
import { getDocumentSummary } from '#/server/services/document-summary/index.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
import {
  cookieHeader,
  mockNotificationDrafts,
  receiveCookies
} from '#/test-helpers/notification-journey.js'
import { ROLES } from '#/server/common/constants/roles.js'

vi.mock('#/server/services/notifications/client.js')
vi.mock(
  '#/server/services/document-summary/index.js',
  async (importOriginal) => {
    const actual = await importOriginal()
    return { ...actual, getDocumentSummary: vi.fn(actual.getDocumentSummary) }
  }
)

const url = '/notification/review-extracted-information'
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-user-importer-north-quay',
    roles: [ROLES.IMPORTER],
    scope: [ROLES.IMPORTER],
    organisationId: 'test-org-north-quay-seafood'
  }
}

describe('Review extracted information route', () => {
  let server

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.resetAllMocks()
    mockNotificationDrafts(notificationsClient)
    notificationsClient.find.mockImplementation(async (_request, id) => ({
      id,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      concurrencyToken: 0,
      organisationId: auth.credentials.organisationId,
      notification: { transport: { mode: 'ROAD_VEHICLE' } }
    }))
  })

  async function visitWithDraft(jar = {}, path = url) {
    const guidance = await server.inject({
      method: 'GET',
      url: '/notification/guidance',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, guidance)
    const $guidance = load(guidance.payload)
    const journeyId = $guidance('form input[name="journeyId"]').val()
    const started = await server.inject({
      method: 'POST',
      url: '/notification/guidance',
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $guidance('form input[name="crumb"]').val(),
        journeyId
      }
    })
    expect(started.statusCode).toBe(303)
    receiveCookies(jar, started)

    return server.inject({
      method: 'GET',
      url: path,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
  }

  test('shows the seeded document summary in accessible file groups', async () => {
    const response = await visitWithDraft()
    const $ = load(response.payload)
    const table = $('.app-document-summary table')

    expect(response.statusCode).toBe(200)
    expect($('.govuk-summary-card')).toHaveLength(2)
    expect($('title').text()).toContain('Review extracted information')
    expect($('main h1').text()).toBe('Review extracted information')
    expect($('.govuk-caption-l').text()).toBe('Import notification')
    expect($('.govuk-notification-banner').attr('role')).toBe('region')
    expect($('.govuk-notification-banner__title').text().trim()).toBe(
      'Documents ready to review'
    )
    expect($('.govuk-notification-banner__content').text()).toContain(
      'We have analysed your uploaded documents.'
    )
    expect(
      $('h2')
        .map((_, heading) => $(heading).text().trim())
        .get()
    ).toContain('Document summary')
    expect(
      $('main p.govuk-body')
        .map((_, paragraph) => $(paragraph).text().trim())
        .get()
    ).toContain('Showing 1 to 10 of 23 documents')
    const summaryRegion = table.closest('[role="region"]')
    expect(summaryRegion).toHaveLength(1)
    expect(summaryRegion.attr('tabindex')).toBe('0')
    expect($(`#${summaryRegion.attr('aria-labelledby')}`).text()).toBe(
      'Document summary'
    )
    expect(
      table
        .find('thead th')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual([
      'Document name',
      'Reference',
      'Type',
      'Fields extracted',
      'Actions'
    ])
    expect(table.find('tbody')).toHaveLength(6)
    expect(table.find('tbody tr')).toHaveLength(10)
    expect(table.find('a').length).toBe(9)
    expect(
      table
        .find('tbody th[scope="rowgroup"]')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual([
      'Ocean_Harvest_France_catch_and_processing_pack_2027.pdf',
      'Netherlands_NMD_1688352_Feb_2026.pdf',
      'Norway_catch_certificate_EU_2026.pdf',
      'USA_NOAA_catch_and_processing_pack.pdf',
      'Ghana_catch_certificate_scan.pdf',
      'Spain_catch_processing_and_transit_document_pack_2027.pdf'
    ])
    expect(
      table.find('tbody').first().find('th[scope="rowgroup"]').text()
    ).toBe('Ocean_Harvest_France_catch_and_processing_pack_2027.pdf')
    expect(
      table
        .find('tbody')
        .first()
        .find('tr td')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual([
      'FRA 2026 CSP 000101',
      'Catch Certificate',
      '15/42',
      'Review FRA 2026 CSP 000101',
      'FRA 2026 CSP 000102',
      'Catch Certificate',
      '42/42',
      'Review FRA 2026 CSP 000102',
      'PS-FR-2026-0001',
      'Processing Statement',
      '8/8',
      'Review PS-FR-2026-0001'
    ])
    expect(
      table
        .find('tbody')
        .eq(1)
        .find('td')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual([
      'CATCH.NM.NL.2026.1688352',
      'Non-Manipulation Declaration',
      '10/10',
      'Review CATCH.NM.NL.2026.1688352'
    ])
    expect(
      table
        .find('tbody')
        .eq(4)
        .find('td')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual(['No data for review', 'Other', 'N/A', ''])
    expect($('.govuk-back-link').attr('href')).toBe(
      '/notification/upload-documents'
    )
  })

  test('shows saved arrival and export details on the review page', async () => {
    notificationsClient.find.mockImplementation(async (_request, id) => ({
      id,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      organisationId: auth.credentials.organisationId,
      notification: {
        transport: { mode: 'ROAD_VEHICLE' },
        arrival: {
          portOfEntry: 'FELIXSTOWE',
          expectedArrivalDate: '2026-12-11',
          expectedArrivalTime: '09:30',
          expectedArrivalAt: '2026-12-11T09:30:00Z'
        },
        countryOfExport: 'FR'
      }
    }))

    const response = await visitWithDraft()
    const $ = load(response.payload)
    const heading = $('h2').filter(
      (_, node) => $(node).text().trim() === 'Consignment details'
    )
    const card = heading.closest('.govuk-summary-card')
    const rows = card.find('.govuk-summary-list__row')

    expect(response.statusCode).toBe(200)
    expect(card).toHaveLength(1)
    expect(
      rows
        .map((_, row) => [
          [$(row).find('dt').text().trim(), $(row).find('dd').text().trim()]
        ])
        .get()
    ).toEqual([
      ['Port of entry', 'Felixstowe'],
      ['Expected arrival date and time', '11/12/2026 at 09:30'],
      ['Country of export', 'France']
    ])
  })

  test('shows a saved CHED reference in the consignment card', async () => {
    notificationsClient.find.mockImplementation(async (_request, id) => ({
      id,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      organisationId: auth.credentials.organisationId,
      notification: {
        transport: { mode: 'ROAD_VEHICLE' },
        countryOfExport: 'NO',
        ched: { reference: 'CHEDP.GB.2026.1234567' }
      }
    }))

    const $ = load((await visitWithDraft()).payload)
    const card = $('h2')
      .filter((_, node) => $(node).text().trim() === 'Consignment details')
      .closest('.govuk-summary-card')
    const rows = card.find('.govuk-summary-list__row')
    expect(rows.last().find('dt').text().trim()).toBe('CHED reference')
    expect(rows.last().find('dd').text().trim()).toBe('CHEDP.GB.2026.1234567')
  })

  test.each(['', '   '])(
    'omits the CHED row for a blank reference %j',
    async (reference) => {
      notificationsClient.find.mockImplementation(async (_request, id) => ({
        id,
        reference: 'GBN-FIS-26-AXN04',
        status: 'DRAFT',
        organisationId: auth.credentials.organisationId,
        notification: {
          transport: { mode: 'ROAD_VEHICLE' },
          ched: { reference }
        }
      }))
      const $ = load((await visitWithDraft()).payload)
      const card = $('h2')
        .filter((_, node) => $(node).text().trim() === 'Consignment details')
        .closest('.govuk-summary-card')
      expect(
        card
          .find('dt')
          .map((_, node) => $(node).text().trim())
          .get()
      ).not.toContain('CHED reference')
    }
  )

  test('shows missing arrival and export details as not provided', async () => {
    const $ = load((await visitWithDraft()).payload)
    const card = $('h2')
      .filter((_, node) => $(node).text().trim() === 'Consignment details')
      .closest('.govuk-summary-card')
    expect(
      card
        .find('dd')
        .map((_, node) => $(node).text().trim())
        .get()
    ).toEqual(['Not provided', 'Not provided', 'Not provided'])
    expect(card.find('a').text()).toBe('Change consignment details')
  })

  test('shows saved codes when a port or country is not in the reference lists', async () => {
    notificationsClient.find.mockImplementation(async (_request, id) => ({
      id,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      organisationId: auth.credentials.organisationId,
      notification: {
        transport: { mode: 'ROAD_VEHICLE' },
        arrival: {
          portOfEntry: 'UNKNOWN-PORT',
          expectedArrivalDate: '2027-01-02',
          expectedArrivalTime: '03:04',
          expectedArrivalAt: '2027-01-02T03:04:00Z'
        },
        countryOfExport: 'ZZ'
      }
    }))
    const $ = load((await visitWithDraft()).payload)
    const card = $('h2')
      .filter((_, node) => $(node).text().trim() === 'Consignment details')
      .closest('.govuk-summary-card')
    expect(
      card
        .find('dd')
        .map((_, node) => $(node).text().trim())
        .get()
    ).toEqual(['UNKNOWN-PORT', '02/01/2027 at 03:04', 'ZZ'])
  })

  test('links from the consignment card to change details and return to the same review page', async () => {
    const $ = load((await visitWithDraft({}, `${url}?page=2`)).payload)
    const card = $('h2')
      .filter((_, node) => $(node).text().trim() === 'Consignment details')
      .closest('.govuk-summary-card')
    const change = card.find('a')

    expect(change.text()).toBe('Change consignment details')
    expect(change.find('.govuk-visually-hidden').text()).toBe(
      ' consignment details'
    )
    expect(change.attr('href')).toBe(
      '/notification/consignment-details?from=review&page=2'
    )
  })

  test('embeds saved commodities before the document summary', async () => {
    notificationsClient.find.mockImplementation(async (_request, id) => ({
      id,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      organisationId: auth.credentials.organisationId,
      notification: { transport: { mode: 'ROAD_VEHICLE' } },
      commodities: [
        {
          commodityCode: '03036611',
          species: [{ commonName: 'Pollock', netWeightKg: 1234 }]
        }
      ]
    }))

    const response = await visitWithDraft()
    const $ = load(response.payload)
    expect(response.statusCode).toBe(200)
    expect(
      $('main h2')
        .map((_, heading) => $(heading).text().trim())
        .get()
    ).toEqual([
      'Documents ready to review',
      'Consignment details',
      'Commodity details',
      'Document summary'
    ])
    expect(
      $('.govuk-summary-card tbody td')
        .map((_, cell) => $(cell).text())
        .get()
    ).toEqual(['03036611', 'Pollock', '1,234'])
  })

  test.each([
    ['missing', {}],
    ['empty', { commodities: [] }]
  ])(
    'shows the commodity card empty state when commodities are %s',
    async (_, saved) => {
      notificationsClient.find.mockImplementation(async (_request, id) => ({
        id,
        reference: 'GBN-FIS-26-AXN04',
        status: 'DRAFT',
        organisationId: auth.credentials.organisationId,
        notification: { transport: { mode: 'ROAD_VEHICLE' } },
        ...saved
      }))

      const response = await visitWithDraft()
      const $ = load(response.payload)
      const card = $('#commodity-details-heading').closest(
        '.govuk-summary-card'
      )
      const table = card.find('table')
      const change = card.find('.govuk-summary-card__actions a')
      const rows = table.find('tbody tr')

      expect(response.statusCode).toBe(200)
      expect(card).toHaveLength(1)
      expect(card.find('h2').text().trim()).toBe('Commodity details')
      expect($(`#${table.attr('aria-labelledby')}`).text()).toBe(
        'Commodity details'
      )
      expect(change.text()).toBe('Change commodity details')
      expect(change.find('.govuk-visually-hidden').text()).toBe(
        ' commodity details'
      )
      expect(change.attr('href')).toBe(
        '/notification/commodity-details?from=review&page=1'
      )
      expect(
        table
          .find('thead th')
          .map((_, cell) => $(cell).text().trim())
          .get()
      ).toEqual(['Commodity code', 'Species', 'Weight (kg)'])
      expect(rows).toHaveLength(1)
      expect(rows.find('td')).toHaveLength(1)
      expect(rows.find('td').text().trim()).toBe('No commodity details added.')
      expect(rows.find('td').attr('colspan')).toBe('3')
    }
  )

  test('commodity Change link returns to the current review page', async () => {
    const response = await visitWithDraft({}, `${url}?page=2`)
    const $ = load(response.payload)

    expect(
      $('#commodity-details-heading')
        .closest('.govuk-summary-card')
        .find('.govuk-summary-card__actions a')
        .attr('href')
    ).toBe('/notification/commodity-details?from=review&page=2')
  })

  test('redirects to guidance when no notification has been started', async () => {
    const response = await server.inject({ method: 'GET', url, auth })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/guidance')
    expect(notificationsClient.find).not.toHaveBeenCalled()
  })

  test('shows the requested page with pagination links', async () => {
    const response = await visitWithDraft({}, `${url}?page=2`)
    const $ = load(response.payload)
    const pagination = $('nav[aria-label="Pagination"]')

    expect(response.statusCode).toBe(200)
    expect($('title').text()).toContain(
      'Review extracted information (page 2 of 3)'
    )
    expect($('main p.govuk-body').text()).toContain(
      'Showing 11 to 20 of 23 documents'
    )
    expect($('.app-document-summary table tbody tr')).toHaveLength(10)
    expect(pagination.find('[aria-current="page"]').text().trim()).toBe('2')
    expect(pagination.find('a[rel="prev"]').attr('href')).toBe(`${url}?page=1`)
    expect(pagination.find('a[rel="next"]').attr('href')).toBe(`${url}?page=3`)
  })

  test.each(['0', 'invalid', '99'])(
    'falls back to page 1 when page=%s is invalid',
    async (page) => {
      const response = await visitWithDraft({}, `${url}?page=${page}`)
      const $ = load(response.payload)

      expect(response.statusCode).toBe(200)
      expect($('main p.govuk-body').text()).toContain(
        'Showing 1 to 10 of 23 documents'
      )
      expect(
        $('nav[aria-label="Pagination"] [aria-current="page"]').text().trim()
      ).toBe('1')
    }
  )

  test('repeats a file name when its entries cross from page 1 to page 2', async () => {
    const spain = 'Spain_catch_processing_and_transit_document_pack_2027.pdf'
    const groupCells = ($, group) =>
      group
        .find('td')
        .map((_, cell) => $(cell).text().trim())
        .get()

    const firstPage = load((await visitWithDraft()).payload)
    const lastGroupOnPage1 = firstPage(
      '.app-document-summary table tbody'
    ).last()
    const secondPage = load((await visitWithDraft({}, `${url}?page=2`)).payload)
    const firstGroupOnPage2 = secondPage(
      '.app-document-summary table tbody'
    ).first()

    expect(lastGroupOnPage1.find('th[scope="rowgroup"]').text().trim()).toBe(
      spain
    )
    expect(lastGroupOnPage1.find('th').attr('rowspan')).toBe('2')
    expect(groupCells(firstPage, lastGroupOnPage1)).toEqual([
      'ESP/SGCI/AI/2026/101',
      'Catch Certificate',
      '15/42',
      'Review ESP/SGCI/AI/2026/101',
      'ESP/SGCI/AI/2026/102',
      'Catch Certificate',
      '36/42',
      'Review ESP/SGCI/AI/2026/102'
    ])
    expect(firstGroupOnPage2.find('th[scope="rowgroup"]').text().trim()).toBe(
      spain
    )
    expect(firstGroupOnPage2.find('th').attr('rowspan')).toBe('3')
    expect(groupCells(secondPage, firstGroupOnPage2)).toEqual([
      'PS-ES-2026-0001',
      'Processing Statement',
      '8/8',
      'Review PS-ES-2026-0001',
      'CATCH.NM.ES.2026.0000457',
      'Non-Manipulation Declaration',
      '9/10',
      'Review CATCH.NM.ES.2026.0000457',
      'No data for review',
      'Other',
      'N/A',
      ''
    ])
  })

  test('shows the remaining documents on the final page', async () => {
    const response = await visitWithDraft({}, `${url}?page=3`)
    const $ = load(response.payload)
    const pagination = $('nav[aria-label="Pagination"]')

    expect(response.statusCode).toBe(200)
    expect($('main p.govuk-body').text()).toContain(
      'Showing 21 to 23 of 23 documents'
    )
    expect($('.app-document-summary table tbody tr')).toHaveLength(3)
    expect(pagination.find('[aria-current="page"]').text().trim()).toBe('3')
    expect(pagination.find('a[rel="prev"]').attr('href')).toBe(`${url}?page=2`)
    expect(pagination.find('a[rel="next"]')).toHaveLength(0)
  })

  test('does not show pagination when all 10 entries fit on one page', async () => {
    getDocumentSummary.mockReturnValueOnce([
      {
        fileName: 'pack.pdf',
        records: Array.from({ length: 10 }, (_, index) => ({
          id: `record-${index}`,
          type: 'catch-certificate',
          fieldsExtracted: 42,
          totalFields: 42
        }))
      }
    ])

    const response = await visitWithDraft()
    const $ = load(response.payload)

    expect(response.statusCode).toBe(200)
    expect($('.app-document-summary table tbody tr')).toHaveLength(10)
    expect($('main p.govuk-body').text()).toContain(
      'Showing 1 to 10 of 10 documents'
    )
    expect($('nav[aria-label="Pagination"]')).toHaveLength(0)
  })

  test('shows the retry page for an empty summary without changing the draft', async () => {
    const jar = {}
    getDocumentSummary.mockReturnValueOnce([])

    const failed = await visitWithDraft(jar, `${url}?page=2`)
    const $ = load(failed.payload)

    expect(failed.statusCode).toBe(503)
    expect($('main h1').text()).toBe('There is a problem with the service')
    expect($('main').text()).toContain(
      'We could not load your document summary. Your notification has not been changed.'
    )
    expect($('main').text()).not.toContain('No documents have been processed.')
    expect($('table')).toHaveLength(0)
    expect(
      $('a.govuk-link')
        .filter((_, link) => $(link).text().trim() === 'Try again')
        .attr('href')
    ).toBe(`${url}?page=2`)
    expect(
      $('button').filter((_, button) =>
        $(button).text().includes('Save and continue')
      )
    ).toHaveLength(0)

    const retry = await server.inject({
      method: 'GET',
      url: `${url}?page=2`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(retry.statusCode).toBe(200)
    expect(load(retry.payload)('main').text()).toContain(
      'Showing 11 to 20 of 23 documents'
    )
    expect(notificationsClient.create).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
    expect(notificationsClient.find.mock.calls[0][1]).toBe(
      notificationsClient.find.mock.calls[1][1]
    )
  })

  test('keeps a Catch Certificate without a reference reviewable under its file', async () => {
    getDocumentSummary.mockReturnValueOnce([
      {
        fileName: 'Lorient_catch_certificate_000348.pdf',
        records: [
          {
            id: 'lorient-cc-001',
            type: 'catch-certificate',
            fieldsExtracted: 30,
            totalFields: 42
          }
        ]
      }
    ])

    const response = await visitWithDraft()
    const $ = load(response.payload)
    const group = $('.app-document-summary table tbody')
    const fileName = group.find('th[scope="rowgroup"]')

    expect(response.statusCode).toBe(200)
    expect(fileName.text().trim()).toBe('Lorient_catch_certificate_000348.pdf')
    expect(fileName.find('a')).toHaveLength(0)
    expect(
      group
        .find('td')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual([
      'No reference could be extracted',
      'Catch Certificate',
      '30/42',
      'Review Catch Certificate from Lorient_catch_certificate_000348.pdf'
    ])
    expect(group.find('a').attr('href')).toBe(
      `${url}/documents/lorient-cc-001?page=1`
    )
  })

  test('labels an unrecognised extracted document type as Other', async () => {
    getDocumentSummary.mockReturnValueOnce([
      {
        fileName: 'packing-list.pdf',
        records: [
          {
            id: 'packing-list-001',
            type: 'packing-list',
            reference: 'PL-2026-0098',
            fieldsExtracted: 2,
            totalFields: 3
          }
        ]
      }
    ])

    const response = await visitWithDraft()
    const $ = load(response.payload)

    expect(response.statusCode).toBe(200)
    expect(
      $('.app-document-summary table tbody td')
        .slice(0, 3)
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual(['PL-2026-0098', 'Other', '2/3'])
  })

  test('keeps a file with no extracted data visible without a Review link', async () => {
    getDocumentSummary.mockReturnValueOnce([
      {
        fileName: 'Ghana_catch_certificate_scan.pdf',
        type: 'other',
        status: 'unable-to-classify',
        records: []
      }
    ])

    const response = await visitWithDraft()
    const $ = load(response.payload)
    const group = $('.app-document-summary table tbody')

    expect(response.statusCode).toBe(200)
    expect(group).toHaveLength(1)
    expect(group.find('th[scope="rowgroup"]').text().trim()).toBe(
      'Ghana_catch_certificate_scan.pdf'
    )
    expect(
      group
        .find('td')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual(['No data for review', 'Other', 'N/A', ''])
    expect(group.find('a')).toHaveLength(0)
    expect($('main p.govuk-body').text()).toContain(
      'Showing 1 to 1 of 1 documents'
    )
  })

  test('shows fields extracted counts as plain text without tags', async () => {
    const response = await visitWithDraft()
    const $ = load(response.payload)
    const counts = $('.app-document-summary table tbody tr')
      .map((_, row) => $(row).find('td').eq(2).text().trim())
      .get()

    expect(counts).toEqual([
      '15/42',
      '42/42',
      '8/8',
      '10/10',
      '42/42',
      '36/42',
      '6/8',
      'N/A',
      '15/42',
      '36/42'
    ])
    expect($('.app-document-summary table .govuk-tag')).toHaveLength(0)
  })

  test('allows retrying a failed summary load without changing the draft', async () => {
    const jar = {}
    getDocumentSummary.mockImplementationOnce(() => {
      throw new Error('Summary unavailable')
    })

    const failed = await visitWithDraft(jar, `${url}?page=2`)
    const $ = load(failed.payload)

    expect(failed.statusCode).toBe(503)
    expect($('main h1').text()).toBe('There is a problem with the service')
    expect($('main').text()).toContain(
      'We could not load your document summary'
    )
    expect(
      $('a.govuk-link')
        .filter((_, link) => $(link).text().trim() === 'Try again')
        .attr('href')
    ).toBe(`${url}?page=2`)
    expect(
      $('button').filter((_, button) =>
        $(button).text().includes('Save and continue')
      )
    ).toHaveLength(0)

    const retry = await server.inject({
      method: 'GET',
      url: `${url}?page=2`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(retry.statusCode).toBe(200)
    expect(load(retry.payload)('main').text()).toContain(
      'Showing 11 to 20 of 23 documents'
    )
    expect(notificationsClient.create).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
    expect(notificationsClient.find.mock.calls[0][1]).toBe(
      notificationsClient.find.mock.calls[1][1]
    )
  })

  test.each([
    {
      scenario: 'preserves a valid page',
      expectedQuery: '?page=2'
    },
    {
      scenario: 'drops an invalid page',
      postUrl: `${url}?page=0`,
      expectedQuery: ''
    }
  ])(
    '$scenario when continuing to declaration and back',
    async ({ postUrl, expectedQuery }) => {
      const jar = {}
      const page = await visitWithDraft(jar, `${url}?page=2`)
      receiveCookies(jar, page)
      const $ = load(page.payload)
      const form = $('form').filter((_, element) =>
        $(element).text().includes('Save and continue')
      )

      expect(form).toHaveLength(1)
      expect(form.attr('method')).toBe('post')
      const response = await server.inject({
        method: 'POST',
        url: postUrl ?? form.attr('action'),
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: {
          crumb: form.find('[name="crumb"]').val(),
          journeyId: form.find('[name="journeyId"]').val()
        }
      })

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe('/notification/declaration')
      receiveCookies(jar, response)
      const next = await server.inject({
        method: 'GET',
        url: response.headers.location,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $next = load(next.payload)
      expect(next.statusCode).toBe(200)
      expect($next('main h1').text()).toBe('Confirm your notification')
      expect(
        $next('a')
          .filter((_, link) => $next(link).text().includes('Back'))
          .attr('href')
      ).toBe(`${url}${expectedQuery}`)
      expect(notificationsClient.create).not.toHaveBeenCalled()
      expect(notificationsClient.update).not.toHaveBeenCalled()
    }
  )

  test('rejects a stale continuation form and a request without a CSRF token', async () => {
    const jar = {}
    const page = await visitWithDraft(jar)
    receiveCookies(jar, page)
    const $ = load(page.payload)
    const form = $('form').filter((_, element) =>
      $(element).text().includes('Save and continue')
    )
    const stale = await server.inject({
      method: 'POST',
      url: form.attr('action'),
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: form.find('[name="crumb"]').val(),
        journeyId: 'stale-journey'
      }
    })
    expect(stale.statusCode).toBe(303)
    expect(stale.headers.location).toBe(url)

    const missingCrumb = await server.inject({
      method: 'POST',
      url: form.attr('action'),
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: { journeyId: form.find('[name="journeyId"]').val() }
    })
    expect(missingCrumb.statusCode).toBe(403)
    expect(notificationsClient.create).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('protects document review when no notification has started', async () => {
    const response = await server.inject({
      method: 'GET',
      url: `${url}/documents/spain-ps-001`,
      auth
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/guidance')
  })

  test('opens the review placeholder and returns to the same summary page', async () => {
    const jar = {}
    const page = await visitWithDraft(jar, `${url}?page=2`)
    const $ = load(page.payload)
    const reviewLink = $('.app-document-summary table tbody a').first()

    expect(reviewLink).toHaveLength(1)
    const response = await server.inject({
      method: 'GET',
      url: reviewLink.attr('href'),
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $placeholder = load(response.payload)
    expect(response.statusCode).toBe(200)
    expect($placeholder('main h1').text()).toBe('Review document')
    expect($placeholder('main').text()).toContain(
      'Detailed document review is not available yet.'
    )
    expect($placeholder('.govuk-back-link').attr('href')).toBe(`${url}?page=2`)

    const unknown = await server.inject({
      method: 'GET',
      url: `${url}/documents/not-a-record?page=2`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(unknown.statusCode).toBe(404)
  })

  test('can retry a Review link when the document summary is temporarily empty', async () => {
    const jar = {}
    const page = await visitWithDraft(jar, `${url}?page=2`)
    receiveCookies(jar, page)
    const reviewUrl = load(page.payload)('.app-document-summary table tbody a')
      .first()
      .attr('href')
    getDocumentSummary.mockReturnValueOnce([])

    const visit = (path) =>
      server.inject({
        method: 'GET',
        url: path,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
    const failed = await visit(reviewUrl)
    expect(failed.statusCode).toBe(503)
    const $failed = load(failed.payload)
    expect($failed('main h1').text()).toBe(
      'There is a problem with the service'
    )
    expect($failed('main').text()).toContain(
      'Your notification has not been changed.'
    )
    const retryUrl = $failed('main a')
      .filter((_, link) => $failed(link).text().trim() === 'Try again')
      .attr('href')
    expect(retryUrl).toBe(reviewUrl)

    const retry = await visit(retryUrl)
    expect(retry.statusCode).toBe(200)
    const $retry = load(retry.payload)
    expect($retry('main h1').text()).toBe('Review document')
    expect($retry('.govuk-back-link').attr('href')).toBe(`${url}?page=2`)
    expect(notificationsClient.create).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })
})
