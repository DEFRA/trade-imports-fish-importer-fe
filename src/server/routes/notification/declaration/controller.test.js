import * as cheerio from 'cheerio'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { notificationJourneyGuard } from '../guard.js'
import {
  cookieHeader,
  receiveCookies
} from '#/test-helpers/notification-journey.js'

const declarationUrl = '/notification/declaration'
const summaryUrl = '/notification/review-extracted-information'
const handoffTestUrl = '/test/declaration-handoff'
const guidanceUrl = '/notification/guidance'
const transportUrl = '/notification/transport-details'
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-importer',
    role: 'importer',
    organisationId: 'test-organisation'
  }
}

describe('Confirming a notification', () => {
  let server
  let jar
  let record
  let backend
  let submit
  const originalConfig = config.getProperties().notificationSubmission

  beforeAll(async () => {
    config.set('notificationSubmission', {
      enabled: true,
      version: 'test-v1',
      statementCode: 'test-statement',
      wording: 'This is test declaration wording.',
      uncheckedMessage: 'Confirm the declaration to continue'
    })
    server = await createServer()
    server.route({
      method: 'POST',
      path: handoffTestUrl,
      options: {
        ext: {
          onPostAuth: notificationJourneyGuard({ requiresTransport: true })
        }
      },
      async handler(request, h) {
        const { continueToDeclaration } = await import('./index.js')
        return continueToDeclaration(request, h)
      }
    })
    await server.initialize()
  })

  afterAll(async () => {
    await server?.stop({ timeout: 0 })
    config.set('notificationSubmission', originalConfig)
  })

  beforeEach(() => {
    jar = {}
    record = null
    submit = vi.fn(async (payload) => {
      const submittedAt = '2026-11-20T08:01:00Z'
      record = {
        ...record,
        status: 'SUBMITTED',
        concurrencyToken: record.concurrencyToken + 1,
        updatedAt: submittedAt,
        submittedAt,
        notification: {
          ...record.notification,
          declaration: {
            ...payload.declaration,
            acceptedByUserId: payload.acceptedByUserId,
            acceptedAt: submittedAt
          }
        }
      }
      return Response.json(record)
    })
    backend = vi.fn(async (url, { method, headers, body }) => {
      if (method === 'POST' && url.pathname === '/notifications') {
        const draft = JSON.parse(body)
        record = {
          ...draft,
          id: headers['Idempotency-Key'],
          reference: 'GBN-FIS-26-AXN04',
          status: 'DRAFT',
          concurrencyToken: 0,
          createdAt: '2026-11-20T08:00:00Z',
          updatedAt: '2026-11-20T08:00:00Z',
          notification: {
            ...draft.notification,
            arrival: {
              portOfEntry: 'DOVER',
              expectedArrivalDate: '2026-11-21',
              expectedArrivalTime: '09:30',
              expectedArrivalAt: '2026-11-21T09:30:00Z'
            },
            countryOfExport: 'FR',
            exportRegion: 'EU',
            commodities: [
              {
                commodityCode: '03024400',
                totalNetWeightKg: 12.5,
                species: [
                  {
                    speciesCode: 'MAC',
                    commonName: 'Atlantic mackerel',
                    netWeightKg: 12.5
                  }
                ]
              }
            ]
          }
        }
        return Response.json(record, { status: 201 })
      }
      if (method === 'GET') {
        return url.pathname === `/notifications/${record?.id}`
          ? Response.json(record)
          : new Response(null, { status: 404 })
      }
      if (
        method === 'POST' &&
        url.pathname === `/notifications/${record?.id}/submit`
      ) {
        return submit(JSON.parse(body))
      }
      throw new Error(`Unexpected backend request: ${method} ${url.pathname}`)
    })
    vi.stubGlobal('fetch', backend)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function visit(url, payload) {
    const response = await server.inject({
      method: payload ? 'POST' : 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload
    })
    receiveCookies(jar, response)
    return response
  }

  async function post(url, page, fields = {}) {
    const $ = cheerio.load(page.payload)
    const hidden = $(`form[action="${url}"], main form:not([action])`)
      .find('input[type="hidden"]')
      .toArray()
      .map((input) => [$(input).attr('name'), $(input).val()])
    return visit(url, { ...Object.fromEntries(hidden), ...fields })
  }

  async function startDraft() {
    const started = await post(guidanceUrl, await visit(guidanceUrl))
    expect(started.headers.location).toBe(transportUrl)
    const saved = await post(transportUrl, await visit(transportUrl), {
      transportMethod: 'AIR_FREIGHT'
    })
    expect(saved.statusCode).toBe(303)
  }

  async function openDeclaration() {
    const continued = await visit(`${handoffTestUrl}?page=2`, {
      crumb: jar.crumb,
      journeyId: record.id
    })
    expect(continued.headers.location).toBe(declarationUrl)
    return visit(declarationUrl)
  }

  async function postError(page, fields) {
    const response = await post(declarationUrl, page, fields)
    expect(response.statusCode).toBe(303)
    return visit(response.headers.location)
  }

  test('an active draft cannot open the declaration before Extraction Summary', async () => {
    await startDraft()

    const response = await visit(declarationUrl)

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(summaryUrl)
  })

  test('an unchecked declaration shows matching, linked errors without submitting', async () => {
    await startDraft()
    const page = await openDeclaration()
    const content = cheerio.load(page.payload)
    expect(content('h1').text()).toBe('Confirm your notification')
    expect(content('.govuk-back-link').attr('href')).toBe(
      `${summaryUrl}?page=2`
    )
    expect(
      content('form input[type="checkbox"][name="confirmation"]')
    ).toHaveLength(1)

    const response = await postError(page)
    const $ = cheerio.load(response.payload)
    const summaryError = $('.govuk-error-summary a[href="#confirmation"]')
    expect(response.statusCode).toBe(400)
    expect($('title').text().trim()).toMatch(/^Error: /)
    expect(summaryError.text()).toBe('Confirm the declaration to continue')
    expect($('#confirmation-error').text()).toContain(summaryError.text())
    expect(submit).not.toHaveBeenCalled()
  })

  test('a checked declaration submits the displayed version and shows the saved FIS reference', async () => {
    await startDraft()
    const page = await openDeclaration()

    const response = await post(declarationUrl, page, { confirmation: 'yes' })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(submit).toHaveBeenCalledWith({
      organisationId: 'test-organisation',
      acceptedByUserId: 'test-importer',
      concurrencyToken: 0,
      declaration: {
        optionVersion: 'test-v1',
        statements: [{ code: 'test-statement', accepted: true }]
      }
    })
    const confirmation = await visit(response.headers.location)
    const $ = cheerio.load(confirmation.payload)
    expect(confirmation.statusCode).toBe(200)
    expect($('h1').text().trim()).toBe('Import notification submitted')
    expect($('.govuk-panel strong').text()).toBe('GBN-FIS-26-AXN04')
  })

  test('a change during submission asks for a fresh tick without repeating the summary', async () => {
    await startDraft()
    const page = await openDeclaration()
    submit.mockImplementationOnce(async () => {
      record = { ...record, concurrencyToken: 1 }
      return Response.json({ status: 409, title: 'Conflict' }, { status: 409 })
    })

    const response = await postError(page, { confirmation: 'yes' })
    const $ = cheerio.load(response.payload)
    expect(response.statusCode).toBe(409)
    expect($('.govuk-error-summary').text()).toContain('has changed')
    expect($('#confirmation').is(':checked')).toBe(false)

    const retried = await post(declarationUrl, response, {
      confirmation: 'yes'
    })
    expect(retried.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(
      submit.mock.calls.map(([payload]) => payload.concurrencyToken)
    ).toEqual([0, 1])
  })

  test('a timeout after the notification was saved recovers the submitted confirmation', async () => {
    await startDraft()
    const page = await openDeclaration()
    const save = submit.getMockImplementation()
    submit.mockImplementationOnce(async (payload) => {
      await save(payload)
      throw new DOMException('Timed out', 'TimeoutError')
    })

    const response = await post(declarationUrl, page, { confirmation: 'yes' })

    expect(response.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    const confirmation = await visit(response.headers.location)
    expect(confirmation.statusCode).toBe(200)
    expect(
      cheerio.load(confirmation.payload)('.govuk-panel strong').text()
    ).toBe('GBN-FIS-26-AXN04')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  test('an unready draft explains what to correct instead of offering a retry', async () => {
    await startDraft()
    const page = await openDeclaration()
    submit.mockResolvedValueOnce(
      Response.json(
        {
          status: 422,
          title: 'Draft not ready',
          errors: {
            '/notification/arrival/portOfEntry': 'required',
            '/notification/ched/reference': 'required'
          }
        },
        { status: 422 }
      )
    )

    const response = await postError(page, { confirmation: 'yes' })
    const $ = cheerio.load(response.payload)
    const summary = $('.govuk-error-summary')

    expect(response.statusCode).toBe(422)
    expect(summary.text()).toContain(
      'Check the port of entry and expected arrival'
    )
    expect(summary.find('a').attr('href')).toBe(
      '/notification/consignment-details'
    )
    expect(summary.text()).toContain('Check the CHED reference')
    expect(response.payload).not.toContain('/notification/ched/reference')
    expect($(`form[action="${declarationUrl}"]`)).toHaveLength(0)
    expect(record.status).toBe('DRAFT')
  })

  test('going back or posting an old form after submission cannot reopen an editable step', async () => {
    await startDraft()
    const transportPage = await visit(transportUrl)
    const declarationPage = await openDeclaration()
    const completed = await post(declarationUrl, declarationPage, {
      confirmation: 'yes'
    })
    const confirmationUrl = completed.headers.location

    for (const url of [
      transportUrl,
      '/notification/consignment-details',
      declarationUrl
    ]) {
      expect((await visit(url)).headers.location).toBe(confirmationUrl)
    }
    const stale = await post(transportUrl, transportPage, {
      transportMethod: 'ROAD_VEHICLE'
    })
    expect(stale.headers.location).toBe(confirmationUrl)
    expect(
      backend.mock.calls.some(([, options]) => options.method === 'PATCH')
    ).toBe(false)
  })

  test('the declaration provides help about supporting documents without asking for document-specific consent', async () => {
    await startDraft()
    const $ = cheerio.load((await openDeclaration()).payload)
    const help = $('main details summary')
      .toArray()
      .map((element) => $(element).text().trim())

    expect(help).toEqual([
      'Help with required documents',
      'Help with additional documents'
    ])
    expect($('main input[type="checkbox"]').next('label').text().trim()).toBe(
      'I confirm the declaration above'
    )
  })

  test('a failed attempt against the same saved draft can retry the identical submission', async () => {
    await startDraft()
    const page = await openDeclaration()
    submit.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))

    const failed = await postError(page, { confirmation: 'yes' })
    const $ = cheerio.load(failed.payload)
    expect(failed.statusCode).toBe(503)
    expect($('.govuk-error-summary').text()).toContain(
      'Your answers are still saved'
    )
    expect($('#confirmation').is(':checked')).toBe(true)
    expect(record.status).toBe('DRAFT')

    const retried = await post(declarationUrl, failed, { confirmation: 'yes' })
    expect(retried.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0])
  })

  test('an unverifiable outcome offers a retry without claiming submission failed', async () => {
    await startDraft()
    const page = await openDeclaration()
    submit.mockImplementationOnce(async () => {
      backend
        .mockRejectedValueOnce(new TypeError('Connection failed'))
        .mockRejectedValueOnce(new TypeError('Connection failed'))
      throw new DOMException('Timed out', 'TimeoutError')
    })

    const response = await postError(page, { confirmation: 'yes' })
    const $ = cheerio.load(response.payload)
    expect(response.statusCode).toBe(503)
    expect($('.govuk-error-summary').text()).toContain(
      'We could not check whether your notification was submitted'
    )
    expect($('main button').text().trim()).toBe('Try again')

    const retried = await post(declarationUrl, response, {
      confirmation: 'yes'
    })
    expect(retried.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0])
  })

  test('a newer draft version cannot be submitted using the form shown for the older version', async () => {
    await startDraft()
    const page = await openDeclaration()
    record = { ...record, concurrencyToken: 1 }

    const response = await postError(page, { confirmation: 'yes' })
    const $ = cheerio.load(response.payload)
    expect(response.statusCode).toBe(409)
    expect($('#confirmation').is(':checked')).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })

  test('starting a different journey makes the previous confirmation unavailable', async () => {
    await startDraft()
    const page = await openDeclaration()
    const completed = await post(declarationUrl, page, { confirmation: 'yes' })
    const confirmationUrl = completed.headers.location
    const started = await post(guidanceUrl, await visit(guidanceUrl))
    expect(started.headers.location).toBe(transportUrl)

    const response = await visit(confirmationUrl)

    expect(response.statusCode).toBe(404)
    expect(response.payload).not.toContain('GBN-FIS-26-AXN04')
  })
})
