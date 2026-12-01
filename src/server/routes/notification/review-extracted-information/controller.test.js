import { load } from 'cheerio'
import { createServer } from '#/server/server.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
import {
  cookieHeader,
  mockNotificationDrafts,
  receiveCookies
} from '#/test-helpers/notification-journey.js'

vi.mock('#/server/services/notifications/client.js')

const url = '/notification/review-extracted-information'
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-user-importer-north-quay',
    role: 'importer',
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
    const table = $('table')

    expect(response.statusCode).toBe(200)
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
        .eq(4)
        .find('td')
        .map((_, cell) => $(cell).text().trim())
        .get()
    ).toEqual(['No reference could be extracted', 'Other', 'N/A', 'None'])
    expect($('.govuk-back-link').attr('href')).toBe(
      '/notification/commodity-details'
    )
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
    expect($('main p.govuk-body').text()).toContain(
      'Showing 11 to 20 of 23 documents'
    )
    expect($('table tbody tr')).toHaveLength(10)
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

  test('shows the remaining documents on the final page', async () => {
    const response = await visitWithDraft({}, `${url}?page=3`)
    const $ = load(response.payload)
    const pagination = $('nav[aria-label="Pagination"]')

    expect(response.statusCode).toBe(200)
    expect($('main p.govuk-body').text()).toContain(
      'Showing 21 to 23 of 23 documents'
    )
    expect($('table tbody tr')).toHaveLength(3)
    expect(pagination.find('[aria-current="page"]').text().trim()).toBe('3')
    expect(pagination.find('a[rel="prev"]').attr('href')).toBe(`${url}?page=2`)
    expect(pagination.find('a[rel="next"]')).toHaveLength(0)
  })
})
