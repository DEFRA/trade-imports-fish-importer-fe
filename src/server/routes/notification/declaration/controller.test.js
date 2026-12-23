import * as cheerio from 'cheerio'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import {
  cookieHeader,
  receiveCookies
} from '#/test-helpers/notification-journey.js'
import { ROLES } from '#/server/common/constants/roles.js'

const declarationUrl = '/notification/declaration'
const summaryUrl = '/notification/review-extracted-information'
const guidanceUrl = '/notification/guidance'
const transportUrl = '/notification/transport-details'
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-importer',
    organisationContact: {
      name: 'North Quay Seafood Ltd',
      email: 'north-quay-seafood@example.com'
    },
    roles: [ROLES.IMPORTER],
    scope: [ROLES.IMPORTER],
    organisationId: 'test-organisation'
  }
}
const agentAuth = {
  strategy: 'session',
  credentials: {
    roles: [ROLES.AGENT],
    scope: [ROLES.AGENT],
    userId: 'test-user-agent-harbourgate',
    organisationId: 'test-org-harbourgate-customs-services',
    organisationName: 'Harbourgate Customs Services Ltd',
    organisationContact: {
      name: 'Harbourgate Customs Services Ltd',
      email: 'harbourgate-customs-services@example.com'
    }
  }
}

describe('Confirming a notification', () => {
  let server
  let jar
  let record
  let backend
  let submit
  let activeAuth
  const originalEnvironment = config.get('cdpEnvironment')

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server?.stop({ timeout: 0 })
  })

  beforeEach(() => {
    jar = {}
    record = null
    activeAuth = auth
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
          ...(payload.agentName
            ? {
                agent: { name: payload.agentName, email: payload.agentEmail },
                responsibleParty: 'AGENT'
              }
            : { importer: payload.importer }),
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
        const status = url.searchParams.get('status')
        return url.pathname === `/notifications/${record?.id}` &&
          record.organisationId === headers['X-Organisation-Id'] &&
          (!status || record.status === status)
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
    config.set('cdpEnvironment', originalEnvironment)
  })

  async function visit(url, payload, viewer = activeAuth) {
    const response = await server.inject({
      method: payload ? 'POST' : 'GET',
      url,
      auth: viewer,
      headers: {
        cookie: cookieHeader(jar),
        ...(payload && { 'content-type': 'application/x-www-form-urlencoded' })
      },
      payload: payload ? new URLSearchParams(payload).toString() : undefined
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

  async function continueFromSummary() {
    const url = `${summaryUrl}?page=2`
    const summary = await visit(url)
    expect(summary.statusCode).toBe(200)
    return post(url, summary)
  }

  async function openDeclaration() {
    const continued = await continueFromSummary()
    expect(continued.statusCode).toBe(303)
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

  test('an unsaved journey is sent to transport details from declaration', async () => {
    await post(guidanceUrl, await visit(guidanceUrl))

    const response = await visit(declarationUrl)

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(transportUrl)
  })

  test('a user with another role cannot read the declaration', async () => {
    await startDraft()
    await openDeclaration()
    activeAuth = {
      ...auth,
      credentials: {
        ...auth.credentials,
        roles: ['other-role'],
        scope: ['other-role']
      }
    }

    expect((await visit(declarationUrl)).statusCode).toBe(403)
  })

  test('an initial draft read failure is not presented as a submission retry', async () => {
    await startDraft()
    await openDeclaration()
    backend.mockRejectedValueOnce(new TypeError('Connection failed'))

    const response = await visit(declarationUrl)

    expect(response.statusCode).toBe(500)
    expect(response.payload).not.toContain('Try again to check')
    expect(submit).not.toHaveBeenCalled()
  })

  test('a draft without a saved version cannot produce a declaration form', async () => {
    await startDraft()
    await continueFromSummary()
    delete record.concurrencyToken

    const response = await visit(declarationUrl)

    expect(response.statusCode).toBe(500)
    expect(cheerio.load(response.payload)('#confirmation')).toHaveLength(0)
  })

  test('an importer agent submits an agency draft and sees its FIS reference', async () => {
    activeAuth = agentAuth
    await startDraft()
    const page = await openDeclaration()
    expect(page.statusCode).toBe(200)
    expect(record.createdBy).toEqual({
      userId: 'test-user-agent-harbourgate',
      actingAs: 'AGENT'
    })

    const response = await post(declarationUrl, page, { confirmation: 'yes' })
    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        organisationId: 'test-org-harbourgate-customs-services',
        acceptedByUserId: 'test-user-agent-harbourgate',
        agentName: 'Harbourgate Customs Services Ltd',
        agentEmail: 'harbourgate-customs-services@example.com'
      })
    )
    const confirmation = await visit(response.headers.location)
    expect(confirmation.statusCode).toBe(200)
    expect(submit.mock.calls[0][0]).not.toHaveProperty('importer')
    const $ = cheerio.load(confirmation.payload)
    expect($('main').text()).toContain('GBN-FIS-26-AXN04')
    expect(
      $('dt')
        .filter((_, row) => $(row).text().trim() === 'Agent')
        .next('dd')
        .text()
        .trim()
    ).toBe('Harbourgate Customs Services Ltd')
    expect(
      $('a[href="mailto:harbourgate-customs-services@example.com"]')
    ).toHaveLength(1)
    expect((await visit(transportUrl)).headers.location).toBe(
      response.headers.location
    )
  })

  test('an old agency draft cannot be submitted as an agent-created draft', async () => {
    activeAuth = agentAuth
    await startDraft()
    delete record.createdBy

    const page = await openDeclaration()
    const $ = cheerio.load(page.payload)
    expect(page.statusCode).toBe(422)
    expect($('.govuk-error-summary').text()).toContain(
      'This draft cannot be submitted by an importer agent.'
    )
    expect($('.govuk-error-summary a').attr('href')).toBe(guidanceUrl)
    expect($('#confirmation')).toHaveLength(0)
    expect(submit).not.toHaveBeenCalled()
    expect(record.status).toBe('DRAFT')
  })

  test('an agent form cannot submit if the saved draft no longer records an agent creator', async () => {
    activeAuth = agentAuth
    await startDraft()
    const page = await openDeclaration()
    delete record.createdBy

    const response = await postError(page, { confirmation: 'yes' })

    expect(response.statusCode).toBe(422)
    expect(
      cheerio.load(response.payload)('.govuk-error-summary').text()
    ).toContain('This draft cannot be submitted by an importer agent.')
    expect(submit).not.toHaveBeenCalled()
  })

  test.each(['prod', 'preview'])(
    'the summary opens declaration without submitting in %s',
    async (environment) => {
      config.set('cdpEnvironment', environment)
      await startDraft()

      const page = await openDeclaration()
      const $ = cheerio.load(page.payload)

      expect(page.statusCode).toBe(200)
      expect($('h1').text()).toBe('Confirm your notification')
      expect($('.govuk-back-link').attr('href')).toBe(`${summaryUrl}?page=2`)
      expect(record.status).toBe('DRAFT')
      expect(submit).not.toHaveBeenCalled()
    }
  )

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
    expect(summaryError.text()).toBe(
      'Confirm the declaration before continuing'
    )
    expect($('#confirmation-error').text()).toContain(summaryError.text())
    expect(submit).not.toHaveBeenCalled()
  })

  test('a declaration error from an earlier version is replaced with a fresh confirmation prompt', async () => {
    await startDraft()
    const page = await openDeclaration()
    const unchecked = await post(declarationUrl, page)
    record = { ...record, concurrencyToken: 1 }

    const response = await visit(unchecked.headers.location)
    const $ = cheerio.load(response.payload)

    expect(response.statusCode).toBe(409)
    expect($('.govuk-error-summary').text()).toContain('has changed')
    expect($('#confirmation').is(':checked')).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })

  test('a checked declaration submits the displayed version and shows the saved FIS reference', async () => {
    await startDraft()
    const page = await openDeclaration()
    const content = cheerio.load(page.payload)('main').text()
    expect(content).toContain('I confirm that, to the best of my knowledge')
    expect(content).toContain('documentation required for this consignment')

    const response = await post(declarationUrl, page, { confirmation: 'yes' })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(submit).toHaveBeenCalledWith({
      organisationId: 'test-organisation',
      acceptedByUserId: 'test-importer',
      importer: {
        name: 'North Quay Seafood Ltd',
        email: 'north-quay-seafood@example.com'
      },
      concurrencyToken: 0,
      declaration: {
        optionVersion: 'v1',
        statements: [
          { code: 'IMPORT_NOTIFICATION_DECLARATION', accepted: true }
        ]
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

  test('does not confirm a rejected submission when the saved record has a different signer', async () => {
    await startDraft()
    const page = await openDeclaration()
    const save = submit.getMockImplementation()
    submit.mockImplementationOnce(async (payload) => {
      await save({ ...payload, acceptedByUserId: 'another-signer' })
      return Response.json(record)
    })

    const response = await post(declarationUrl, page, { confirmation: 'yes' })

    expect(response.statusCode).toBe(500)
    expect(response.headers.location).toBeUndefined()
    expect(response.payload).not.toContain('Import notification submitted')
    expect(submit).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['importer with a different email', auth, 'importer', 'other@example.com'],
    ['agency with no saved email', agentAuth, 'agent', undefined]
  ])(
    'does not recover a timed-out submission for an %s',
    async (_label, viewer, party, email) => {
      activeAuth = viewer
      await startDraft()
      const page = await openDeclaration()
      const save = submit.getMockImplementation()
      submit.mockImplementationOnce(async (payload) => {
        await save(payload)
        record.notification[party].email = email
        throw new DOMException('Timed out', 'TimeoutError')
      })

      const response = await post(declarationUrl, page, { confirmation: 'yes' })

      expect(response.statusCode).toBe(500)
      expect(response.headers.location).toBeUndefined()
      expect(submit).toHaveBeenCalledTimes(1)
    }
  )

  test('does not confirm a successful submission response with a different draft reference', async () => {
    await startDraft()
    const page = await openDeclaration()
    const save = submit.getMockImplementation()
    submit.mockImplementationOnce(async (payload) => {
      await save(payload)
      return Response.json({ ...record, reference: 'GBN-FIS-26-OTHER' })
    })

    const response = await post(declarationUrl, page, { confirmation: 'yes' })

    expect(response.statusCode).toBe(500)
    expect(response.headers.location).toBeUndefined()
    expect(response.payload).not.toContain('Import notification submitted')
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
            '/notification/ched/reference': 'required',
            '/notification/countryOfExport': 'required',
            '/notification/exportRegion': 'required',
            '/notification/commodities/0/species': 'required',
            '/notification/contact': 'invalid',
            '/unexpected': 'invalid'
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
    expect(summary.text()).toContain(
      'Check the other details in your notification'
    )
    expect(
      summary
        .find('a')
        .toArray()
        .map((link) => [$(link).text().trim(), $(link).attr('href')])
    ).toEqual([
      [
        'Check the port of entry and expected arrival',
        '/notification/consignment-details'
      ],
      [
        'Check the country of export and CHED reference',
        '/notification/consignment-details#country-of-export'
      ],
      [
        'Check the country of export',
        '/notification/consignment-details#country-of-export'
      ],
      [
        'Check the commodity codes, species and net weights',
        '/notification/commodity-details'
      ]
    ])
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
      '/notification/commodity-details',
      summaryUrl,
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

  test('the declaration shows the signature reminder as a hint for the single confirmation checkbox', async () => {
    await startDraft()
    const $ = cheerio.load((await openDeclaration()).payload)
    const checkbox = $('main input[type="checkbox"]')
    const hint = checkbox.siblings('.govuk-checkboxes__hint')

    expect($('main h1').prev('.govuk-caption-l').text()).toBe(
      'Import notification'
    )
    expect($('main details')).toHaveLength(0)
    expect(checkbox).toHaveLength(1)
    expect($('label[for="confirmation"]').text().trim()).toBe(
      'I confirm the declaration above.'
    )
    expect(hint.text().trim()).toBe(
      'This declaration does not replace any signature, validation or endorsement required on the IUU documents themselves.'
    )
    expect(checkbox.attr('aria-describedby')).toBe(hint.attr('id'))
    expect($('main button[type="submit"]').text().trim()).toBe(
      'Save and continue'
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

    const unavailable = await post(declarationUrl, response, {
      confirmation: 'yes'
    })
    expect(unavailable.statusCode).toBe(303)
    expect(unavailable.headers.location).toMatch(
      /^\/notification\/declaration\?result=/
    )
    expect(submit).toHaveBeenCalledTimes(1)

    const retryPage = await visit(unavailable.headers.location)
    expect(retryPage.statusCode).toBe(503)
    const retried = await post(declarationUrl, retryPage, {
      confirmation: 'yes'
    })
    expect(retried.headers.location).toBe(
      `/notification/confirmation/${record.id}`
    )
    expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0])
  })

  test('a missing record during timeout recovery leaves the outcome unconfirmed', async () => {
    await startDraft()
    const page = await openDeclaration()
    submit.mockImplementationOnce(async () => {
      await server.app.savedNotificationDrafts.drop(record.id)
      backend.mockResolvedValueOnce(new Response(null, { status: 404 }))
      throw new DOMException('Timed out', 'TimeoutError')
    })

    const response = await postError(page, { confirmation: 'yes' })

    expect(response.statusCode).toBe(503)
    expect(
      cheerio.load(response.payload)('.govuk-error-summary').text()
    ).toContain('We could not check whether your notification was submitted')
    expect(submit).toHaveBeenCalledTimes(1)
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

  test('a colleague can reopen a bookmarked receipt without replacing another active draft', async () => {
    await startDraft()
    const page = await openDeclaration()
    const completed = await post(declarationUrl, page, { confirmation: 'yes' })
    const confirmationUrl = completed.headers.location
    const started = await post(guidanceUrl, await visit(guidanceUrl))
    expect(started.headers.location).toBe(transportUrl)

    const activeId = () =>
      visit(transportUrl).then(({ payload }) =>
        cheerio.load(payload)('input[name="journeyId"]').val()
      )
    const nextDraft = await activeId()
    expect(nextDraft).toBeTruthy()
    expect(nextDraft).not.toBe(record.id)
    const colleague = {
      ...auth,
      credentials: {
        ...auth.credentials,
        userId: 'colleague',
        roles: [ROLES.AGENT]
      }
    }
    const response = await visit(confirmationUrl, undefined, colleague)
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toContain('no-store')
    expect(cheerio.load(response.payload)('.govuk-panel strong').text()).toBe(
      record.reference
    )
    expect(await activeId()).toBe(nextDraft)
    jar = {}
    expect(
      (await visit(confirmationUrl, undefined, colleague)).statusCode
    ).toBe(200)
  })
})
