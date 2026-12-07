import * as cheerio from 'cheerio'
import { createServer } from '#/server/server.js'
import { config } from '#/config/config.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
import { getCommodities } from '#/server/services/reference-data/commodities.js'
import {
  cookieHeader,
  mockNotificationDrafts,
  receiveCookies
} from '#/test-helpers/notification-journey.js'

vi.mock('#/server/services/notifications/client.js')
vi.mock('#/server/services/reference-data/commodities.js')

const url = '/notification/consignment-details'
const transportUrl = '/notification/transport-details'
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-user-importer-north-quay',
    role: 'importer',
    organisationId: 'test-org-north-quay-seafood'
  }
}
const validPayload = {
  port: 'DOVER',
  'arrival-day': '20',
  'arrival-month': '11',
  'arrival-year': '2026',
  'arrival-hour': '09',
  'arrival-minute': '30',
  'country-of-export': 'FR',
  'ched-reference': ''
}
const minimumMessage =
  'The expected date and time of arrival must be at least 2 hours in the future'
const maximumMessage =
  'The expected date and time of arrival must be no more than 1 year in the future'

describe('Consignment details journey', () => {
  let server
  let drafts

  beforeEach(() => {
    vi.resetAllMocks()
    drafts = mockNotificationDrafts(notificationsClient)
    const patchDraft = notificationsClient.update.getMockImplementation()
    // Like the backend, saving a country without a CHED reference clears it.
    notificationsClient.update.mockImplementation(
      async (request, id, payload) => {
        const notification = await patchDraft(request, id, payload)
        if (
          payload.notification.countryOfExport &&
          !payload.notification.ched
        ) {
          delete notification.notification.ched
        }
        return notification
      }
    )
  })

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-19T14:30:45Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  function expectNoSession(response) {
    expect(
      (response.headers['set-cookie'] ?? []).some((cookie) =>
        cookie.startsWith(`${config.get('session.cache.name')}=`)
      )
    ).toBe(false)
  }

  async function startNotification(jar) {
    const guidance = await server.inject({
      method: 'GET',
      url: '/notification/guidance',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, guidance)
    const $ = cheerio.load(guidance.payload)
    const formTokens = {
      crumb: $('form input[name="crumb"]').val(),
      journeyId: $('form input[name="journeyId"]').val()
    }
    const started = await server.inject({
      method: 'POST',
      url: '/notification/guidance',
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: formTokens
    })
    expect(started.statusCode).toBe(303)
    expect(started.headers.location).toBe(transportUrl)
    receiveCookies(jar, started)
    return formTokens
  }

  async function startJourney(jar = {}) {
    await startNotification(jar)
    const journey = await server.inject({
      method: 'GET',
      url: transportUrl,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(journey.statusCode).toBe(200)
    receiveCookies(jar, journey)
    return { jar, journey }
  }

  async function startDraft(jar = {}) {
    const { journey } = await startJourney(jar)
    const $ = cheerio.load(journey.payload)
    await saveTransport(jar, {
      crumb: $('form input[name="crumb"]').val(),
      journeyId: $('form input[name="journeyId"]').val()
    })
    return jar
  }

  async function saveTransport(jar, formTokens) {
    const saved = await server.inject({
      method: 'POST',
      url: transportUrl,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: { transportMethod: 'AIR_FREIGHT', ...formTokens }
    })
    expect(saved.statusCode).toBe(303)
    expect(saved.headers.location).toBe(url)
    receiveCookies(jar, saved)
  }

  async function visitArrival(jar) {
    const response = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, response)
    return response
  }

  async function postArrival(jar, overrides = {}) {
    const response = await visitArrival(jar)
    return submitArrivalForm(jar, cheerio.load(response.payload), overrides)
  }

  async function submitArrivalForm(jar, $, overrides) {
    const submitted = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        ...validPayload,
        ...overrides,
        crumb: $('form input[name="crumb"]').val(),
        journeyId: $('form input[name="journeyId"]').val()
      }
    })
    receiveCookies(jar, submitted)
    return submitted
  }

  async function submit(overrides = {}) {
    return postArrival(await startDraft(), overrides)
  }

  test('changing saved consignment details returns to the same review page', async () => {
    const jar = await startDraft()
    expect((await postArrival(jar)).statusCode).toBe(303)
    const review = await server.inject({
      method: 'GET',
      url: '/notification/review-extracted-information?page=2',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $review = cheerio.load(review.payload)
    const changeUrl = $review('h2')
      .filter(
        (_, node) => $review(node).text().trim() === 'Consignment details'
      )
      .closest('.govuk-summary-card')
      .find('a')
      .attr('href')
    const change = await server.inject({
      method: 'GET',
      url: changeUrl,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $change = cheerio.load(change.payload)
    expect($change('#port').val()).toBe('DOVER')
    expect($change('.govuk-back-link').attr('href')).toBe(
      '/notification/review-extracted-information?page=2'
    )
    const saved = await submitArrivalForm(jar, $change, {
      port: 'HULL',
      from: $change('input[name="from"]').val(),
      reviewPage: $change('input[name="reviewPage"]').val()
    })
    expect(saved.statusCode).toBe(303)
    expect(saved.headers.location).toBe(
      '/notification/review-extracted-information?page=2'
    )
    const updated = await server.inject({
      method: 'GET',
      url: saved.headers.location,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $updated = cheerio.load(updated.payload)
    expect(
      $updated('h2')
        .filter(
          (_, node) => $updated(node).text().trim() === 'Consignment details'
        )
        .closest('.govuk-summary-card')
        .text()
    ).toContain('Hull')
  })

  test('keeps the review destination after a validation error', async () => {
    const jar = await startDraft()
    const change = await server.inject({
      method: 'GET',
      url: `${url}?from=review&page=2`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $change = cheerio.load(change.payload)
    const invalid = await submitArrivalForm(jar, $change, {
      port: '',
      from: $change('input[name="from"]').val(),
      reviewPage: $change('input[name="reviewPage"]').val()
    })
    const $invalid = cheerio.load(invalid.payload)
    expect(invalid.statusCode).toBe(400)
    expect($invalid('.govuk-back-link').attr('href')).toBe(
      '/notification/review-extracted-information?page=2'
    )
    expect($invalid('input[name="from"]').val()).toBe('review')
    expect($invalid('input[name="reviewPage"]').val()).toBe('2')

    const saved = await submitArrivalForm(jar, $invalid, {
      from: $invalid('input[name="from"]').val(),
      reviewPage: $invalid('input[name="reviewPage"]').val()
    })
    expect(saved.statusCode).toBe(303)
    expect(saved.headers.location).toBe(
      '/notification/review-extracted-information?page=2'
    )
  })

  test.each(['Review', 'review-extra', 'https://example.com'])(
    'does not treat an unrecognised return marker %s as review mode',
    async (from) => {
      const jar = await startDraft()
      const page = await server.inject({
        method: 'GET',
        url: `${url}?from=${encodeURIComponent(from)}`,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $ = cheerio.load(page.payload)
      expect($('.govuk-back-link').attr('href')).toBe(transportUrl)
      expect($('input[name="from"]')).toHaveLength(0)
      const saved = await submitArrivalForm(jar, $, { from })
      expect(saved.headers.location).toBe('/notification/commodity-details')
    }
  )

  test.each(['0', '-1', 'https://example.com', '9007199254740992'])(
    'uses review page 1 for an invalid return page %s',
    async (reviewPage) => {
      const jar = await startDraft()
      const page = await server.inject({
        method: 'GET',
        url: `${url}?from=review&page=${encodeURIComponent(reviewPage)}`,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $ = cheerio.load(page.payload)
      expect($('.govuk-back-link').attr('href')).toBe(
        '/notification/review-extracted-information?page=1'
      )
      const saved = await submitArrivalForm(jar, $, {
        from: 'review',
        reviewPage
      })
      expect(saved.headers.location).toBe(
        '/notification/review-extracted-information?page=1'
      )
    }
  )

  test.each([
    ['2027-06-18T10:00:00Z', '20 6 2027'],
    ['2026-07-31T23:30:00Z', '13 8 2026'],
    ['2026-09-28T12:00:00Z', '30 9 2026'],
    ['2026-09-28T23:30:00Z', '13 1 2027'],
    ['2026-11-27T12:00:00Z', '13 1 2027'],
    ['2026-12-31T23:30:00Z', '13 1 2027'],
    ['2028-02-27T12:00:00Z', '29 2 2028'],
    ['2026-03-28T23:30:00Z', '30 3 2026']
  ])(
    'shows the first unambiguous, valid example at least two UK calendar days after %s',
    async (clock, example) => {
      vi.setSystemTime(new Date(clock))
      const jar = await startDraft()
      const response = await visitArrival(jar)
      const $ = cheerio.load(response.payload)

      expect(response.statusCode).toBe(200)
      expect($('#arrival-date-hint').text().trim()).toBe(
        `For example, ${example}`
      )

      const [day, month, year] = example.split(' ')
      const saved = await submitArrivalForm(jar, $, {
        'arrival-day': day,
        'arrival-month': month,
        'arrival-year': year
      })
      expect(saved.statusCode).toBe(303)
      expect(notificationsClient.update).toHaveBeenCalledOnce()
    }
  )

  test('renders arrival and additional details with seeded choices', async () => {
    const jar = await startDraft()
    const response = await visitArrival(jar)
    const $ = cheerio.load(response.payload)
    const form = $('main form')
    const fields = form.find('input[id^="arrival-"]')

    expect(response.statusCode).toBe(200)
    expect($('head > title').text().trim()).toBe(
      `Consignment details | ${config.get('serviceName')}`
    )
    expect($('header').length).toBeGreaterThan(0)
    expect($('footer').length).toBeGreaterThan(0)
    expect($('main h1')).toHaveLength(1)
    expect($('main h1').text()).toBe('Consignment details')
    expect($('.govuk-caption-l').text()).toBe('Import notification')
    expect(
      $('main h2')
        .map((_, heading) => $(heading).text())
        .get()
    ).toEqual(['Arrival details', 'Additional details'])
    expect($('main').text()).toContain(
      'Provide your port of entry and expected date of arrival.'
    )
    expect($('#arrival-date-hint').text().trim()).toBe('For example, 13 1 2027')
    expect($('#arrival-time-hint').text()).toBe('For example, 09:30 or 14:30')
    expect($('a.govuk-back-link').attr('href')).toBe(
      '/notification/transport-details'
    )
    expect(form.attr('method')).toBe('post')
    expect(form.attr('action')).toBe(url)
    expect(form.attr('novalidate')).toBeDefined()
    expect(form.find('input[name="crumb"]').val()).toBeTruthy()
    expect(form.find('button[type="submit"]').text().trim()).toBe(
      'Save and continue'
    )
    expect($('#port').val()).toBe('')
    expect(
      $('#port option')
        .map((_, option) => $(option).text().trim())
        .get()
    ).toEqual([
      'Select a port of entry',
      'Dover',
      'Felixstowe',
      'Grimsby',
      'Hull',
      'Immingham',
      'Liverpool',
      'Portsmouth',
      'Tilbury'
    ])
    expect(
      $('#port option')
        .map((_, option) => $(option).attr('value'))
        .get()
    ).toEqual([
      '',
      'DOVER',
      'FELIXSTOWE',
      'GRIMSBY',
      'HULL',
      'IMMINGHAM',
      'LIVERPOOL',
      'PORTSMOUTH',
      'TILBURY'
    ])
    expect(fields).toHaveLength(5)
    fields.each((_, field) => {
      expect($(field).attr('type')).toBe('text')
      expect($(field).attr('inputmode')).toBe('numeric')
      expect($(field).attr('value') ?? '').toBe('')
      expect($(`label[for="${$(field).attr('id')}"]`)).toHaveLength(1)
    })
    expect($('#arrival-year').hasClass('govuk-input--width-4')).toBe(true)
    expect($('#arrival-hour').hasClass('govuk-input--width-2')).toBe(true)
    expect($('#arrival-minute').hasClass('govuk-input--width-2')).toBe(true)
    expect(
      form
        .find('fieldset')
        .map((_, fieldset) => $(fieldset).find('legend').text().trim())
        .get()
    ).toEqual([
      'What is the expected date of arrival?',
      'What time is the expected arrival?'
    ])
    for (const fieldset of form.find('fieldset')) {
      expect($(fieldset).attr('role')).toBe('group')
      const descriptions = $(fieldset).attr('aria-describedby').split(' ')
      expect(descriptions.every((id) => $(`[id="${id}"]`).length === 1)).toBe(
        true
      )
    }
    expect(form.find('.govuk-error-summary')).toHaveLength(0)
    expect($('main hr.govuk-section-break--visible')).toHaveLength(1)
    expect($('main').text()).toContain('Country of export')
    expect($('main').text()).toContain('CHED reference')
    expect($('#country-of-export').val()).toBe('')
    expect($('#ched-reference').attr('value') ?? '').toBe('')
  })

  test('redirects to guidance when no notification has been started', async () => {
    const response = await server.inject({ method: 'GET', url, auth })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/guidance')
    expect(notificationsClient.create).not.toHaveBeenCalled()
    expectNoSession(response)
  })

  test('redirects when the session draft has not been saved to the backend', async () => {
    const { jar } = await startJourney()
    const response = await visitArrival(jar)

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(transportUrl)
    expect(notificationsClient.find).toHaveBeenCalledTimes(2)
    expect(notificationsClient.create).not.toHaveBeenCalled()
  })

  test.each(['DOVER', ''])(
    'redirects a consignment POST with port %j to transport before validation when transport has not been saved',
    async (port) => {
      const { jar, journey } = await startJourney()
      const $ = cheerio.load(journey.payload)
      const response = await server.inject({
        method: 'POST',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: {
          ...validPayload,
          port,
          crumb: $('form input[name="crumb"]').val(),
          journeyId: $('form input[name="journeyId"]').val()
        }
      })

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(transportUrl)
      expect(notificationsClient.update).not.toHaveBeenCalled()
      expect(notificationsClient.create).not.toHaveBeenCalled()
    }
  )

  test.each([transportUrl, url])(
    'redirects an invalid POST %s to guidance when there is no active notification for this organisation',
    async (path) => {
      const { jar, journey } = await startJourney()
      const crumb = cheerio
        .load(journey.payload)('form input[name="crumb"]')
        .val()
      const otherOrganisation = {
        ...auth,
        credentials: {
          ...auth.credentials,
          organisationId: 'another-importer'
        }
      }
      const response = await server.inject({
        method: 'POST',
        url: path,
        auth: otherOrganisation,
        headers: { cookie: cookieHeader(jar) },
        payload: { ...validPayload, crumb }
      })

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe('/notification/guidance')
      expect(notificationsClient.update).not.toHaveBeenCalled()
      expect(notificationsClient.create).not.toHaveBeenCalled()
    }
  )

  test('pre-fills the saved port and local arrival fields from the API date and time', async () => {
    const jar = await startDraft()
    const id = drafts.keys().next().value
    const draft = drafts.get(id)
    drafts.set(id, {
      ...draft,
      notification: {
        ...draft.notification,
        arrival: {
          portOfEntry: 'FELIXSTOWE',
          expectedArrivalDate: '2027-06-15',
          expectedArrivalTime: '09:05',
          expectedArrivalAt: '2027-06-16T10:00:00Z',
          borderControlPost: 'FELIXSTOWE'
        }
      }
    })

    const response = await visitArrival(jar)
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(200)
    expect($('#port').val()).toBe('FELIXSTOWE')
    expect($('#port option:selected').text()).toBe('Felixstowe')
    expect($('#port option[value="FELIXSTOWE"]')).toHaveLength(1)
    expect($('#arrival-day').attr('value')).toBe('15')
    expect($('#arrival-month').attr('value')).toBe('6')
    expect($('#arrival-year').attr('value')).toBe('2027')
    expect($('#arrival-hour').attr('value')).toBe('09')
    expect($('#arrival-minute').attr('value')).toBe('05')
  })

  test.each(['DOVER', ''])(
    'rejects an old consignment form with port %j after the new notification has saved arrival details',
    async (port) => {
      const jar = await startDraft()
      const oldPage = cheerio.load((await visitArrival(jar)).payload)
      const oldForm = {
        ...validPayload,
        crumb: oldPage('form input[name="crumb"]').val(),
        journeyId: oldPage('form input[name="journeyId"]').val()
      }

      await startDraft(jar)
      const saved = await postArrival(jar, { port: 'FELIXSTOWE' })
      expect(saved.statusCode).toBe(303)
      expect(saved.headers.location).toBe('/notification/commodity-details')
      notificationsClient.create.mockClear()
      notificationsClient.update.mockClear()

      const stale = await server.inject({
        method: 'POST',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { ...oldForm, port }
      })
      receiveCookies(jar, stale)

      expect(stale.statusCode).toBe(303)
      expect(stale.headers.location).toBe(url)
      expect(notificationsClient.create).not.toHaveBeenCalled()
      expect(notificationsClient.update).not.toHaveBeenCalled()
      const current = cheerio.load((await visitArrival(jar)).payload)
      expect(current('#port').val()).toBe('FELIXSTOWE')
      expect(current('.govuk-notification-banner')).toHaveLength(0)
    }
  )

  test('a new Start during the arrival guard lookup cannot retarget an in-flight save', async () => {
    const jar = await startDraft()
    const form = cheerio.load((await visitArrival(jar)).payload)
    const journeyId = form('input[name="journeyId"]').val()
    notificationsClient.find.mockImplementationOnce(async (_request, id) => {
      await startDraft(jar)
      return drafts.get(id)
    })

    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        ...validPayload,
        journeyId,
        crumb: form('input[name="crumb"]').val()
      }
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/commodity-details')
    expect(notificationsClient.update).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      journeyId,
      expect.anything()
    )
  })

  test('leaves an unknown saved port unselected while pre-filling the arrival', async () => {
    const jar = await startDraft()
    const id = drafts.keys().next().value
    const draft = drafts.get(id)
    drafts.set(id, {
      ...draft,
      notification: {
        ...draft.notification,
        arrival: {
          portOfEntry: 'HEATHROW',
          expectedArrivalDate: '2027-06-15',
          expectedArrivalTime: '09:05',
          expectedArrivalAt: '2027-06-15T08:05:00Z'
        }
      }
    })

    const $ = cheerio.load((await visitArrival(jar)).payload)

    expect($('#port').val()).toBe('')
    expect($('#arrival-day').attr('value')).toBe('15')
    expect($('#arrival-month').attr('value')).toBe('6')
  })

  test('pre-fills a past arrival and applies the normal minimum-window check on submit', async () => {
    const jar = await startDraft()
    const id = drafts.keys().next().value
    const draft = drafts.get(id)
    drafts.set(id, {
      ...draft,
      notification: {
        ...draft.notification,
        arrival: {
          portOfEntry: 'DOVER',
          expectedArrivalDate: '2026-11-18',
          expectedArrivalTime: '09:30',
          expectedArrivalAt: '2026-11-18T09:30:00Z'
        }
      }
    })

    const page = await visitArrival(jar)
    expect(page.statusCode).toBe(200)
    const form = cheerio.load(page.payload)('main form')
    const payload = form.serialize()
    expect(Object.fromEntries(new URLSearchParams(payload))).toMatchObject({
      port: 'DOVER',
      'arrival-day': '18',
      'arrival-month': '11',
      'arrival-year': '2026',
      'arrival-hour': '09',
      'arrival-minute': '30'
    })

    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: {
        cookie: cookieHeader(jar),
        'content-type': 'application/x-www-form-urlencoded'
      },
      payload
    })
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(400)
    expect($('#port').val()).toBe('DOVER')
    expect($('#arrival-day').val()).toBe('18')
    expect($('.govuk-error-summary').text()).toContain(minimumMessage)
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('reads the draft once on submission and patches its arrival details using canonical API fields', async () => {
    const jar = await startDraft()
    const form = cheerio.load((await visitArrival(jar)).payload)
    const journeyId = form('input[name="journeyId"]').val()
    notificationsClient.find.mockClear()

    const response = await submitArrivalForm(jar, form, {
      'arrival-day': '5',
      'arrival-month': 'sept',
      'arrival-year': '2027',
      'arrival-hour': '9',
      'arrival-minute': '5'
    })

    expect(response.statusCode).toBe(303)
    expect(notificationsClient.find.mock.calls.map(([, id]) => id)).toEqual([
      journeyId
    ])
    expect(notificationsClient.update).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      journeyId,
      {
        organisationId: auth.credentials.organisationId,
        notification: {
          arrival: {
            portOfEntry: 'DOVER',
            expectedArrivalDate: '2027-09-05',
            expectedArrivalTime: '09:05'
          },
          countryOfExport: 'FR'
        }
      }
    )
    expect(notificationsClient.create).toHaveBeenCalledTimes(1)
  })

  test('saves and restores arrival, country and CHED for a rest-of-world consignment', async () => {
    const jar = await startDraft()
    const response = await postArrival(jar, {
      'country-of-export': 'AO',
      'ched-reference': ' chedp.gb.2026.1234567 '
    })

    expect(response.statusCode).toBe(303)
    expect(notificationsClient.update.mock.lastCall[2]).toEqual({
      organisationId: auth.credentials.organisationId,
      notification: {
        arrival: {
          portOfEntry: 'DOVER',
          expectedArrivalDate: '2026-11-20',
          expectedArrivalTime: '09:30'
        },
        countryOfExport: 'AO',
        ched: { reference: 'CHEDP.GB.2026.1234567' }
      }
    })

    const $ = cheerio.load((await visitArrival(jar)).payload)
    expect($('#country-of-export').val()).toBe('AO')
    expect($('#ched-reference').val()).toBe('CHEDP.GB.2026.1234567')
    expect($('#port').val()).toBe('DOVER')
  })

  test.each(['british-antarctic-territory', 'akrotiri-and-dhekelia'])(
    'does not offer or accept the unsupported territory %s',
    async (country) => {
      const jar = await startDraft()
      const page = cheerio.load((await visitArrival(jar)).payload)
      expect(
        page(`#country-of-export option[value="${country}"]`)
      ).toHaveLength(0)

      const response = await postArrival(jar, {
        'country-of-export': country,
        'ched-reference': 'CHEDP.GB.2026.1234567'
      })
      expect(response.statusCode).toBe(400)
      expect(notificationsClient.update).not.toHaveBeenCalled()
    }
  )

  test('shows a linked format error for a CHED with a non-GB code', async () => {
    const response = await submit({
      'country-of-export': 'AO',
      'ched-reference': 'chedp.xi.2026.1234567'
    })
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(400)
    expect($('.govuk-error-summary__list a').attr('href')).toBe(
      '#ched-reference'
    )
    expect($('#ched-reference-error').text()).toContain(
      'Enter a CHED reference in the correct format'
    )
    expect($('#ched-reference').val()).toBe('CHEDP.XI.2026.1234567')
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('changing a saved rest-of-world country to EU removes the CHED', async () => {
    const jar = await startDraft()
    await postArrival(jar, {
      'country-of-export': 'AO',
      'ched-reference': 'CHEDP.GB.2026.1234567'
    })

    const visitReview = () =>
      server.inject({
        method: 'GET',
        url: '/notification/review-extracted-information',
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
    expect(
      cheerio
        .load((await visitReview()).payload)('main')
        .text()
    ).toContain('CHEDP.GB.2026.1234567')

    const response = await postArrival(jar, {
      'country-of-export': 'FR',
      'ched-reference': 'CHEDP.GB.2026.1234567'
    })

    expect(response.statusCode).toBe(303)
    expect(notificationsClient.update.mock.lastCall[2].notification).toEqual({
      arrival: {
        portOfEntry: 'DOVER',
        expectedArrivalDate: '2026-11-20',
        expectedArrivalTime: '09:30'
      },
      countryOfExport: 'FR'
    })
    const $ = cheerio.load((await visitArrival(jar)).payload)
    expect($('#country-of-export').val()).toBe('FR')
    expect($('#ched-reference').val()).toBe('')
    const $review = cheerio.load((await visitReview()).payload)
    const card = $review('h2')
      .filter(
        (_, node) => $review(node).text().trim() === 'Consignment details'
      )
      .closest('.govuk-summary-card')
    expect(card.text()).toContain('France')
    expect(card.text()).not.toContain('CHED reference')
  })

  test('prefills an old CHED without arrival and requires its correction on submit', async () => {
    const jar = await startDraft()
    const id = drafts.keys().next().value
    const draft = drafts.get(id)
    drafts.set(id, {
      ...draft,
      notification: {
        ...draft.notification,
        countryOfExport: 'AO',
        ched: { reference: 'CHEDP.XI.2026.1234567' }
      }
    })

    const page = cheerio.load((await visitArrival(jar)).payload)
    expect(page('#country-of-export').val()).toBe('AO')
    expect(page('#ched-reference').val()).toBe('CHEDP.XI.2026.1234567')
    expect(page('#port').val()).toBe('')

    const response = await postArrival(jar, {
      'country-of-export': 'AO',
      'ched-reference': 'CHEDP.XI.2026.1234567'
    })
    expect(response.statusCode).toBe(400)
    expect(
      cheerio.load(response.payload)('#ched-reference-error').text()
    ).toContain('Enter a CHED reference in the correct format')
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('does not silently select a different country for an unknown saved code', async () => {
    const jar = await startDraft()
    const id = drafts.keys().next().value
    const draft = drafts.get(id)
    drafts.set(id, {
      ...draft,
      notification: {
        ...draft.notification,
        countryOfExport: 'ZZ',
        ched: { reference: 'CHEDP.GB.2026.1234567' }
      }
    })

    const $ = cheerio.load((await visitArrival(jar)).payload)
    expect($('#country-of-export').val()).toBe('')
    expect($('#ched-reference').val()).toBe('CHEDP.GB.2026.1234567')
  })

  test('shows an error page rather than redirecting when the API rejects an arrival patch', async () => {
    notificationsClient.update.mockRejectedValue(
      new Error('Notification API PATCH failed with status 400')
    )

    const response = await submit()
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(500)
    expect($('main h1').text()).toBe('500')
    expect($('main').text()).toContain('Something went wrong')
    expect(response.headers.location).toBeUndefined()
  })

  test('shows linked, matching errors for empty fields without redirecting', async () => {
    const response = await submit(
      Object.fromEntries(Object.keys(validPayload).map((field) => [field, '']))
    )
    const $ = cheerio.load(response.payload)
    const links = $('.govuk-error-summary__list a')

    expect(response.statusCode).toBe(400)
    expect(response.headers.location).toBeUndefined()
    expect($('a.govuk-back-link').attr('href')).toBe(
      '/notification/transport-details'
    )
    expect($('head > title').text().trim()).toBe(
      `Error: Consignment details | ${config.get('serviceName')}`
    )
    expect($('.govuk-error-summary').attr('data-module')).toBe(
      'govuk-error-summary'
    )
    expect(links.map((_, link) => $(link).attr('href')).get()).toEqual([
      '#port',
      '#arrival-day',
      '#arrival-hour',
      '#country-of-export'
    ])
    links.each((_, link) => {
      const field = $($(link).attr('href'))
      expect(field).toHaveLength(1)
      const group = field.parents('.govuk-form-group--error').last()
      expect(group.find('.govuk-error-message').text()).toContain(
        $(link).text()
      )
    })
    expect($('.govuk-error-message')).toHaveLength(4)
    expect($('#arrival-date input.govuk-input--error')).toHaveLength(3)
    expect($('#arrival-hour').hasClass('govuk-input--error')).toBe(true)
    expect($('#arrival-minute').hasClass('govuk-input--error')).toBe(true)
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('preserves values and highlights only a missing date component', async () => {
    const fields = { 'arrival-day': ' 20 ', 'arrival-month': '' }
    vi.setSystemTime(new Date('2026-09-28T22:59:30Z'))
    const jar = await startDraft()
    const initialResponse = await visitArrival(jar)
    const initialPage = cheerio.load(initialResponse.payload)
    expect(initialPage('#arrival-date-hint').text().trim()).toBe(
      'For example, 30 9 2026'
    )

    vi.setSystemTime(new Date('2026-09-28T23:00:30Z'))
    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        ...validPayload,
        ...fields,
        crumb: initialPage('form input[name="crumb"]').val(),
        journeyId: initialPage('form input[name="journeyId"]').val()
      }
    })
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(400)
    expect($('#arrival-date-hint').text().trim()).toBe('For example, 13 1 2027')
    expect($('#port').val()).toBe('DOVER')
    for (const [field, value] of Object.entries({
      ...validPayload,
      ...fields
    })) {
      expect($(`[name="${field}"]`).val()).toBe(value)
    }
    expect($('.govuk-error-summary__list a').attr('href')).toBe(
      '#arrival-month'
    )
    expect(
      $('#arrival-date input.govuk-input--error')
        .map((_, input) => $(input).attr('id'))
        .get()
    ).toEqual(['arrival-month'])
    expect($('#arrival-date-error').text()).toContain(
      'The expected date of arrival must include a month'
    )
    expect(
      $('#arrival-date').closest('fieldset').attr('aria-describedby')
    ).toBe('arrival-date-hint arrival-date-error')
  })

  test('safely redisplays invalid user input as text, not markup', async () => {
    const value = '"><script>alert(1)</script>'
    const response = await submit({ 'arrival-day': value })
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(400)
    expect($('#arrival-day').val()).toBe(value)
    expect($('main script')).toHaveLength(0)
  })

  test('keeps errors linked to the invalid time component and associates the group error', async () => {
    const response = await submit({ 'arrival-minute': '60' })
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(400)
    expect($('.govuk-error-summary__list a').attr('href')).toBe(
      '#arrival-minute'
    )
    expect($('#arrival-hour').hasClass('govuk-input--error')).toBe(false)
    expect($('#arrival-minute').hasClass('govuk-input--error')).toBe(true)
    expect(
      $('#arrival-minute').closest('fieldset').attr('aria-describedby')
    ).toBe('arrival-time-hint arrival-time-error')
  })

  test.each([
    [{ port: 'unknown' }, '#port'],
    [{ 'arrival-day': '31', 'arrival-month': '11' }, '#arrival-day'],
    [{ 'arrival-year': '26' }, '#arrival-year'],
    [{ 'arrival-day': '18' }, '#arrival-day'],
    [{ 'arrival-hour': '' }, '#arrival-hour'],
    [{ 'arrival-hour': '24' }, '#arrival-hour'],
    [{ port: ['dover'], 'arrival-day': {} }, '#port']
  ])(
    'rejects invalid submissions with field errors: %j',
    async (fields, firstError) => {
      const response = await submit(fields)
      const $ = cheerio.load(response.payload)

      expect(response.statusCode).toBe(400)
      expect($('.govuk-error-summary__list a').first().attr('href')).toBe(
        firstError
      )
    }
  )

  test.each([
    ['2026', '16', '29', 400, minimumMessage],
    ['2026', '16', '30', 400, minimumMessage],
    ['2026', '16', '31', 303],
    ['2027', '14', '29', 303],
    ['2027', '14', '30', 303],
    ['2027', '14', '31', 400, maximumMessage],
    ['2126', '14', '30', 400, maximumMessage]
  ])(
    'renders combined arrival-window errors and preserves inputs: %s 19 November %s:%s',
    async (year, hour, minute, status, message) => {
      const fields = {
        'arrival-day': ' 19 ',
        'arrival-month': ' November ',
        'arrival-year': year,
        'arrival-hour': hour,
        'arrival-minute': minute
      }
      const response = await submit(fields)

      expect(response.statusCode).toBe(status)
      if (status === 400) {
        const $ = cheerio.load(response.payload)
        const links = $('.govuk-error-summary__list a')
        expect(links).toHaveLength(1)
        expect(links.attr('href')).toBe('#arrival-day')
        expect(links.text()).toBe(message)
        for (const id of ['arrival-date', 'arrival-time']) {
          expect(
            $(`#${id}-error`)
              .clone()
              .find('.govuk-visually-hidden')
              .remove()
              .end()
              .text()
              .trim()
          ).toBe(message)
        }
        expect(
          $('main input.govuk-input--error')
            .map((_, input) => $(input).attr('id'))
            .get()
        ).toEqual([
          'arrival-day',
          'arrival-month',
          'arrival-year',
          'arrival-hour',
          'arrival-minute'
        ])
        for (const [field, value] of Object.entries({
          ...validPayload,
          ...fields
        })) {
          expect($(`[name="${field}"]`).val()).toBe(value)
        }
        expect(
          $('#arrival-day').closest('fieldset').attr('aria-describedby')
        ).toBe('arrival-date-hint arrival-date-error')
        expect(
          $('#arrival-hour').closest('fieldset').attr('aria-describedby')
        ).toBe('arrival-time-hint arrival-time-error')
        expect(response.headers.location).toBeUndefined()
        expect($('head > title').text().trim()).toBe(
          `Error: Consignment details | ${config.get('serviceName')}`
        )
        expectNoSession(response)
      } else {
        expect(response.headers.location).toBe(
          '/notification/commodity-details'
        )
      }
    }
  )

  test.each([
    ['2026-03-28T09:30:00Z', '29', '2026'],
    ['2026-03-29T00:30:00Z', '29', '2026'],
    ['2026-11-19T14:30:45Z', '26', '2028']
  ])(
    'rejects nonexistent spring-clock arrivals with a time-only error: %s',
    async (clock, day, year) => {
      vi.setSystemTime(new Date(clock))
      const fields = {
        'arrival-day': day,
        'arrival-month': ' March ',
        'arrival-year': year,
        'arrival-hour': '01',
        'arrival-minute': '30'
      }
      const response = await submit(fields)
      const $ = cheerio.load(response.payload)
      const message =
        'The expected time of arrival does not exist on this date because the UK clocks go forward'

      expect(response.statusCode).toBe(400)
      const links = $('.govuk-error-summary__list a')
      expect(links).toHaveLength(1)
      expect(links.attr('href')).toBe('#arrival-hour')
      expect(links.text()).toBe(message)
      expect($('#arrival-date-error')).toHaveLength(0)
      expect(
        $('#arrival-time-error')
          .clone()
          .find('.govuk-visually-hidden')
          .remove()
          .end()
          .text()
          .trim()
      ).toBe(message)
      expect(
        $('main input.govuk-input--error')
          .map((_, input) => $(input).attr('id'))
          .get()
      ).toEqual(['arrival-hour', 'arrival-minute'])
      expect(
        $('#arrival-hour').closest('fieldset').attr('aria-describedby')
      ).toBe('arrival-time-hint arrival-time-error')
      expect(
        $('#arrival-day').closest('fieldset').attr('aria-describedby')
      ).toBe('arrival-date-hint')
      for (const [field, value] of Object.entries({
        ...validPayload,
        ...fields
      })) {
        expect($(`[name="${field}"]`).val()).toBe(value)
      }
      expect(response.headers.location).toBeUndefined()
      expectNoSession(response)
    }
  )

  test('saves an arrival, continues to commodity details, and pre-fills the saved arrival on return', async () => {
    const jar = {}
    await saveTransport(jar, await startNotification(jar))
    const response = await postArrival(jar, { 'arrival-month': 'November' })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/commodity-details')
    expect(notificationsClient.update).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      {
        organisationId: auth.credentials.organisationId,
        notification: {
          arrival: {
            portOfEntry: 'DOVER',
            expectedArrivalDate: '2026-11-20',
            expectedArrivalTime: '09:30'
          },
          countryOfExport: 'FR'
        }
      }
    )

    getCommodities.mockResolvedValueOnce([
      {
        code: '03021400',
        name: 'Fresh salmon',
        species: [{ faoCode: 'SAL', commonName: 'Atlantic salmon' }]
      }
    ])
    const destination = await server.inject({
      method: 'GET',
      url: response.headers.location,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $ = cheerio.load(destination.payload)

    expect(destination.statusCode).toBe(200)
    expect($('main h1').text().trim()).toBe(
      'Tell us about the seafood you are importing'
    )

    const back = cheerio.load((await visitArrival(jar)).payload)

    expect(back('#port').val()).toBe('DOVER')
    expect(back('#arrival-day').attr('value')).toBe('20')
    expect(back('#arrival-month').attr('value')).toBe('11')
    expect(back('#arrival-year').attr('value')).toBe('2026')
    expect(back('#arrival-hour').attr('value')).toBe('09')
    expect(back('#arrival-minute').attr('value')).toBe('30')
  })

  test('does not retain an invalid draft on a later GET', async () => {
    const jar = await startDraft()
    await postArrival(jar, { 'arrival-minute': '60' })
    const response = await visitArrival(jar)
    const $ = cheerio.load(response.payload)

    expect($('#port').val()).toBe('')
    expect($('#arrival-minute').attr('value') ?? '').toBe('')
    expect($('.govuk-error-summary')).toHaveLength(0)
  })

  test('renders the country of export and a CHED reference field with guidance', async () => {
    const response = await visitArrival(await startDraft())
    const $ = cheerio.load(response.payload)
    const options = $('#country-of-export option')
    const chedInput = $('#ched-reference')
    const describedBy = chedInput.attr('aria-describedby').split(' ')

    expect($('label[for="country-of-export"]').text().trim()).toBe(
      'Country of export'
    )
    expect($('#country-of-export-hint').text().trim()).toBe(
      'If the country is outside the EU, you will need to give a CHED reference.'
    )
    expect($('#country-of-export').val()).toBe('')
    expect(options.first().text().trim()).toBe('Select a country')
    expect(
      $('#country-of-export option[value="FR"]').attr('data-rest-of-world')
    ).toBe('false')
    expect(
      $('#country-of-export option[value="AO"]').attr('data-rest-of-world')
    ).toBe('true')
    expect($('label[for="ched-reference"]').text().trim()).toBe(
      'CHED reference'
    )
    expect(describedBy).toContain('ched-reference-hint')
    expect(describedBy).not.toContain('ched-reference-guidance')
    expect($('#ched-reference-hint').text().trim()).toBe(
      'For example, CHEDP.GB.2026.1234567'
    )
    const details = $(
      '#ched-reference-container details#ched-reference-guidance'
    )
    expect(details.hasClass('govuk-details')).toBe(true)
    expect(details.find('.govuk-details__summary-text').text().trim()).toBe(
      'How to get a CHED reference'
    )
    expect(
      details.find('.govuk-details__text').text().replace(/\s+/g, ' ').trim()
    ).toBe(
      'Apply for a CHED reference through TRACES NT. Read the guidance on CHEDs in TRACES NT (opens in a new tab).'
    )
    expect(details.text()).not.toContain('IPAFFS')
    const link = details.find('a')
    expect(link).toHaveLength(1)
    expect(link.text().trim()).toBe(
      'guidance on CHEDs in TRACES NT (opens in a new tab)'
    )
    expect(link.attr('href')).toBe(
      'https://webgate.ec.europa.eu/imsoc-guide/tracesnt-help/Content/en/documents-certificates/ched.html'
    )
    expect(link.attr('target')).toBe('_blank')
    expect(link.attr('rel')).toBe('noreferrer noopener')
    expect(link.hasClass('govuk-link')).toBe(true)
    expect(chedInput.attr('spellcheck')).toBe('false')
    expect(
      chedInput.closest('[data-module="app-ched-reference"]')
    ).toHaveLength(1)
    expect($('#ched-reference-container').attr('hidden')).toBeUndefined()
  })

  test('includes prototype country choices with unique values', async () => {
    const response = await visitArrival(await startDraft())
    const $ = cheerio.load(response.payload)
    const options = $('#country-of-export option').slice(1)
    const values = options.map((_, option) => $(option).val()).get()

    expect(values).not.toContain('')
    expect(new Set(values).size).toBe(values.length)
    for (const [value, name] of [
      ['AU', 'Australia'],
      ['BR', 'Brazil'],
      ['JP', 'Japan'],
      ['NZ', 'New Zealand'],
      ['NR', 'Naoero']
    ]) {
      const option = $(`#country-of-export option[value="${value}"]`)
      expect(option).toHaveLength(1)
      expect(option.text().trim()).toBe(name)
      expect(option.attr('data-rest-of-world')).toBe('true')
    }
  })

  test('does not require or keep a CHED reference for an EU country', async () => {
    const response = await submit({
      'country-of-export': 'FR',
      'ched-reference': 'not a reference'
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/commodity-details')
  })

  test.each(['AU', 'NO'])(
    'requires a CHED reference for non-EU country %s',
    async (country) => {
      const response = await submit({ 'country-of-export': country })
      const $ = cheerio.load(response.payload)

      expect(response.statusCode).toBe(400)
      expect($('#country-of-export').val()).toBe(country)
      expect(
        $(`#country-of-export option[value="${country}"]`).attr(
          'data-rest-of-world'
        )
      ).toBe('true')
      expect($('#ched-reference-error').text()).toContain(
        'Enter a CHED reference'
      )
      expect($('.govuk-error-summary__list a').attr('href')).toBe(
        '#ched-reference'
      )
    }
  )

  test.each([
    ['', 'Enter a CHED reference'],
    [
      'CHEDA.XI.2025.1234567',
      'Enter a CHED reference in the correct format, like CHEDP.GB.2026.1234567'
    ]
  ])(
    'blocks a rest-of-the-world country with a missing or badly formatted CHED reference: %j',
    async (reference, message) => {
      const response = await submit({
        'country-of-export': 'AO',
        'ched-reference': reference
      })
      const $ = cheerio.load(response.payload)
      const links = $('.govuk-error-summary__list a')

      expect(response.statusCode).toBe(400)
      expect(response.headers.location).toBeUndefined()
      expect($('head > title').text().trim()).toBe(
        `Error: Consignment details | ${config.get('serviceName')}`
      )
      expect(links).toHaveLength(1)
      expect(links.attr('href')).toBe('#ched-reference')
      expect(links.text().trim()).toBe(message)
      expect($('#ched-reference-error').text()).toContain(message)
      expect($('#ched-reference').hasClass('govuk-input--error')).toBe(true)
      expect($('#ched-reference').val()).toBe(reference)
      expect($('#country-of-export').val()).toBe('AO')
      expect($('#port').val()).toBe('DOVER')
    }
  )

  test.each([
    ['AO', '  chedp.gb.2025.1234567 '],
    ['AU', 'CHEDP.GB.2025.1234567'],
    ['NO', 'CHEDP.GB.2026.1234567']
  ])(
    'accepts a valid CHED reference for rest-of-the-world country %s: %j',
    async (country, reference) => {
      const response = await submit({
        'country-of-export': country,
        'ched-reference': reference
      })

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe('/notification/commodity-details')
    }
  )

  test('rejects submissions without a CSRF token', async () => {
    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      payload: validPayload
    })

    expect(response.statusCode).toBe(403)
    expect(response.headers.location).toBeUndefined()
  })

  test.each([
    ['GET', url],
    ['POST', url]
  ])('requires authentication for %s %s', async (method, path) => {
    const response = await server.inject({ method, url: path })

    expect(response.statusCode).toBe(401)
  })
})
