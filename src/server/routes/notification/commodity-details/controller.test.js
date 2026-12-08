import { load } from 'cheerio'
import { createServer } from '#/server/server.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
import { getCommodities } from '#/server/services/reference-data/commodities.js'
import {
  cookieHeader,
  receiveCookies
} from '#/test-helpers/notification-journey.js'

vi.mock('#/server/services/notifications/client.js', () => ({
  notificationsClient: {
    find: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}))
vi.mock('#/server/services/reference-data/commodities.js')

const url = '/notification/commodity-details'
const reviewUrl = '/notification/review-extracted-information'
const referenceData = [
  {
    code: '03021400',
    name: 'Fresh salmon',
    shortName: 'Fresh salmon',
    species: [{ faoCode: 'SAL', commonName: 'Atlantic salmon' }]
  }
]
const commodities = [
  {
    commodityCode: '03021400',
    description: 'Fresh salmon',
    species: [
      { speciesCode: 'SAL', commonName: 'Atlantic salmon', netWeightKg: 500 }
    ],
    totalNetWeightKg: 500
  }
]
const saveErrorMessage =
  'We could not confirm that your commodity details were saved. Try again later.'
const arrival = {
  portOfEntry: 'FELIXSTOWE',
  expectedArrivalDate: '2026-01-15',
  expectedArrivalTime: '09:05',
  expectedArrivalAt: '2026-01-15T09:05:00Z'
}
const euConsignment = { arrival, countryOfExport: 'FR', exportRegion: 'EU' }
const restOfWorldConsignment = {
  arrival,
  countryOfExport: 'NO',
  exportRegion: 'REST_OF_WORLD'
}

const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-user-importer-north-quay',
    role: 'importer',
    organisationId: 'test-org-north-quay-seafood'
  }
}

function savedNotification(id, consignment = euConsignment) {
  return {
    id,
    reference: 'GBN-FIS-26-AXN04',
    status: 'DRAFT',
    organisationId: auth.credentials.organisationId,
    notification: { transport: { mode: 'ROAD_VEHICLE' }, ...consignment }
  }
}

describe('commodity details routes', () => {
  let server

  async function startJourney(jar) {
    const guidance = await server.inject({
      method: 'GET',
      url: '/notification/guidance',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, guidance)
    const $ = load(guidance.payload)
    const journeyId = $('form input[name="journeyId"]').val()
    const started = await server.inject({
      method: 'POST',
      url: '/notification/guidance',
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: { crumb: $('form input[name="crumb"]').val(), journeyId }
    })
    expect(started.statusCode).toBe(303)
    receiveCookies(jar, started)
    return journeyId
  }

  async function visitCommodityDetailsWithJourney(jar = {}, path = url) {
    const journeyId = await startJourney(jar)
    const response = await server.inject({
      method: 'GET',
      url: path,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, response)
    return { response, cookie: cookieHeader(jar), journeyId }
  }

  async function submitCommodityDetails(
    { response, cookie },
    field,
    overrides = {}
  ) {
    expect(response.statusCode).toBe(200)
    const $ = load(response.payload)
    const form = $('[data-commodity-form]')

    return server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie, accept: 'application/json' },
      payload: {
        crumb: form.find('input[name="crumb"]').val(),
        journeyId: form.find('input[name="journeyId"]').val(),
        commodities: field,
        ...overrides
      }
    })
  }

  beforeAll(async () => {
    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
  })

  beforeEach(() => {
    vi.resetAllMocks()
    getCommodities.mockResolvedValue(referenceData)
    notificationsClient.find.mockImplementation(async (_request, id) =>
      savedNotification(id)
    )
    notificationsClient.update.mockImplementation(
      async (_request, id, payload) => {
        const saved = savedNotification(id)
        return {
          ...saved,
          notification: { ...saved.notification, ...payload.notification }
        }
      }
    )
  })

  test('registers GET and POST routes for commodity details', () => {
    const routes = server.table().filter((route) => route.path === url)
    expect(routes.map((route) => route.method).sort()).toEqual(['get', 'post'])
  })

  test('redirects to guidance before loading reference data when no journey has started', async () => {
    const response = await server.inject({
      method: 'GET',
      url,
      auth
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/guidance')
    expect(getCommodities).not.toHaveBeenCalled()
    expect(notificationsClient.find).not.toHaveBeenCalled()
  })

  test('shows a service unavailable page for a saved draft when reference data cannot be loaded', async () => {
    getCommodities.mockRejectedValueOnce(
      new Error('Reference data unavailable')
    )

    const { response } = await visitCommodityDetailsWithJourney()

    expect(response.statusCode).toBe(503)
    expect(load(response.payload)('main h1').text().trim()).toBe(
      'Commodity service unavailable'
    )
    expect(notificationsClient.find).toHaveBeenCalledOnce()
  })

  test('redirects to transport details when the journey ID has no saved draft', async () => {
    notificationsClient.find.mockResolvedValueOnce(null)

    const { response } = await visitCommodityDetailsWithJourney()

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/transport-details')
    expect(load(response.payload)('[data-commodity-form]')).toHaveLength(0)
    expect(notificationsClient.find).toHaveBeenCalledOnce()
    expect(getCommodities).not.toHaveBeenCalled()
  })

  test.each([
    ['only transport is saved', {}],
    ['the country of export is missing', { arrival }],
    ['the arrival is missing', { countryOfExport: 'FR', exportRegion: 'EU' }],
    ['a required CHED reference is missing', restOfWorldConsignment]
  ])(
    'redirects to consignment details when %s',
    async (_reason, consignment) => {
      notificationsClient.find.mockImplementationOnce(async (_request, id) =>
        savedNotification(id, consignment)
      )

      const { response } = await visitCommodityDetailsWithJourney()

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(
        '/notification/consignment-details'
      )
      expect(getCommodities).not.toHaveBeenCalled()
    }
  )

  test('redirects a commodity submission before consignment details are saved', async () => {
    notificationsClient.find.mockImplementation(async (_request, id) =>
      savedNotification(id, {})
    )
    const jar = {}
    const journeyId = await startJourney(jar)
    const consignment = await server.inject({
      method: 'GET',
      url: '/notification/consignment-details',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, consignment)
    const $ = load(consignment.payload)

    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar), accept: 'application/json' },
      payload: {
        crumb: $('form input[name="crumb"]').val(),
        journeyId,
        commodities: JSON.stringify(commodities)
      }
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/consignment-details')
    expect(getCommodities).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('shows the commodity form with the consignment details back link', async () => {
    const { response, journeyId } = await visitCommodityDetailsWithJourney()
    const $ = load(response.payload)
    expect(response.statusCode).toBe(200)
    expect($('h1').text()).toContain('seafood')
    expect($('.govuk-back-link').attr('href')).toBe(
      '/notification/consignment-details'
    )
    expect($('.govuk-back-link').prevAll('.govuk-phase-banner')).toHaveLength(1)
    expect($('[data-commodity-form] input[name="crumb"]')).toHaveLength(1)
    expect($('[data-commodity-form] input[name="journeyId"]').val()).toBe(
      journeyId
    )
  })

  test('shows the commodity form when a required CHED reference is saved', async () => {
    notificationsClient.find.mockImplementationOnce(async (_request, id) =>
      savedNotification(id, {
        ...restOfWorldConsignment,
        ched: { reference: 'CHEDP.GB.2026.1234567' }
      })
    )

    const { response } = await visitCommodityDetailsWithJourney()

    expect(response.statusCode).toBe(200)
    expect(load(response.payload)('[data-commodity-form]')).toHaveLength(1)
  })

  test('keeps the review page context when opened from review', async () => {
    const { response } = await visitCommodityDetailsWithJourney(
      {},
      `${url}?from=review&page=2`
    )
    const $ = load(response.payload)
    const form = $('[data-commodity-form]')

    expect(response.statusCode).toBe(200)
    expect(form.find('input[type="hidden"][name="from"]').val()).toBe('review')
    expect(form.find('input[type="hidden"][name="reviewPage"]').val()).toBe('2')
    expect($('.govuk-back-link').attr('href')).toBe(`${reviewUrl}?page=2`)
  })

  test('renders reference data and saved commodities for the form', async () => {
    notificationsClient.find.mockImplementationOnce(async (_request, id) => {
      const draft = savedNotification(id)
      return { ...draft, notification: { ...draft.notification, commodities } }
    })

    const { response } = await visitCommodityDetailsWithJourney()
    const $ = load(response.payload)
    const form = $('[data-commodity-form]')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(form.attr('data-reference'))).toEqual(referenceData)
    expect(JSON.parse(form.attr('data-saved'))).toEqual(commodities)
  })

  test('provides the commodity, species and weight controls', async () => {
    const { response } = await visitCommodityDetailsWithJourney()
    const $ = load(response.payload)
    expect($('label[for="commodityCode"]').text()).toContain('Commodity code')
    expect($('label[for="species"]').text()).toContain('Species')
    const weightLabel = $('label[for="weight"]')
    expect(weightLabel.text()).toBe('Weight in kilograms')
    expect(weightLabel.find('.govuk-visually-hidden').text()).toBe(
      ' in kilograms'
    )
    expect($('#weight + .govuk-input__suffix[aria-hidden="true"]').text()).toBe(
      'kg'
    )
    expect($('button').text()).toContain('Add commodity')
    expect($('button').text()).toContain('Save and continue')
  })

  test('provides labelled comboboxes and associated option lists', async () => {
    const { response } = await visitCommodityDetailsWithJourney()
    const $ = load(response.payload)
    for (const id of ['commodityCode', 'species']) {
      const control = $(`#${id}`)
      const list = $(`#${control.attr('aria-controls')}`)
      expect(control.attr('role')).toBe('combobox')
      expect(control.attr('aria-expanded')).toBe('false')
      expect(list.attr('role')).toBe('listbox')
      expect(list.attr('hidden')).toBeDefined()
    }
    expect($('#species').attr('type')).toBe('button')
    const toggle = $('button[aria-label="Show or hide commodity options"]')
    expect(toggle.attr('type')).toBe('button')
    expect(toggle.attr('aria-controls')).toBe('commodity-options')
  })

  test('hides the empty commodity summary until client-side rows are rendered', async () => {
    const { response } = await visitCommodityDetailsWithJourney()
    const $ = load(response.payload)
    expect($('[data-commodity-summary]').attr('hidden')).toBeDefined()
    expect($('[data-commodity-summary] [data-rows] tr')).toHaveLength(0)
  })

  test('redirects to upload supporting documents after a successful save', async () => {
    const visit = await visitCommodityDetailsWithJourney()
    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities)
    )

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/upload-documents')
  })

  test('patches committed commodities with an exact decimal total and redirects', async () => {
    const [reference] = referenceData
    getCommodities.mockResolvedValue([
      {
        ...reference,
        species: [
          ...reference.species,
          { faoCode: 'COH', commonName: 'Coho salmon' }
        ]
      }
    ])
    const visit = await visitCommodityDetailsWithJourney()
    notificationsClient.find.mockClear()
    const [commodity] = commodities
    const expected = {
      ...commodity,
      species: [
        { ...commodity.species[0], netWeightKg: 0.1 },
        { speciesCode: 'COH', commonName: 'Coho salmon', netWeightKg: 0.2 }
      ],
      totalNetWeightKg: 0.3
    }
    const submitted = [
      {
        ...expected,
        description: 'Submitted description',
        species: [
          {
            ...expected.species[0],
            commonName: 'Submitted species name'
          },
          expected.species[1]
        ]
      }
    ]
    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(submitted)
    )

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toContain('application/json')
    expect(response.result).toEqual({
      success: true,
      redirectUrl: '/notification/review-extracted-information'
    })
    expect(response.headers.location).toBeUndefined()
    expect(notificationsClient.find).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      visit.journeyId
    )
    expect(notificationsClient.update).toHaveBeenCalledWith(
      expect.anything(),
      visit.journeyId,
      {
        organisationId: auth.credentials.organisationId,
        notification: { commodities: [expected] }
      }
    )
  })

  test('returns to the same review page after saving from review', async () => {
    const visit = await visitCommodityDetailsWithJourney(
      {},
      `${url}?from=review&page=2`
    )
    const form = load(visit.response.payload)('[data-commodity-form]')

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities),
      {
        from: form.find('input[name="from"]').val(),
        reviewPage: form.find('input[name="reviewPage"]').val()
      }
    )

    expect(response.statusCode).toBe(200)
    expect(response.result).toEqual({
      success: true,
      redirectUrl: `${reviewUrl}?page=2`
    })
  })

  test.each([
    ['an unknown marker', { from: 'Review', reviewPage: '2' }, reviewUrl],
    [
      'a URL instead of the marker',
      { from: 'https://example.com', reviewPage: '2' },
      reviewUrl
    ],
    ['page zero', { from: 'review', reviewPage: '0' }, `${reviewUrl}?page=1`],
    [
      'a non-digit page',
      { from: 'review', reviewPage: '2abc' },
      `${reviewUrl}?page=1`
    ],
    [
      'an unsafe page number',
      { from: 'review', reviewPage: '9007199254740992' },
      `${reviewUrl}?page=1`
    ]
  ])('uses a safe destination for %s', async (_, context, redirectUrl) => {
    const visit = await visitCommodityDetailsWithJourney()

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities),
      context
    )

    expect(response.statusCode).toBe(200)
    expect(response.result.redirectUrl).toBe(redirectUrl)
  })

  test('shows updated saved values on review after following Change and saving', async () => {
    const jar = {}
    const journeyId = await startJourney(jar)
    const cookie = cookieHeader(jar)
    let saved = { ...savedNotification(journeyId), commodities }
    notificationsClient.find.mockImplementation(async () => saved)
    notificationsClient.update.mockImplementationOnce(
      async (_request, _id, { notification }) => {
        saved = { ...saved, commodities: notification.commodities }
        return saved
      }
    )

    const review = await server.inject({
      url: reviewUrl,
      auth,
      headers: { cookie }
    })
    const $review = load(review.payload)
    const change = $review('#commodity-details-heading')
      .closest('.govuk-summary-card')
      .find('a')
      .attr('href')
    expect(change).toBe(`${url}?from=review&page=1`)

    const response = await server.inject({
      url: change,
      auth,
      headers: { cookie }
    })
    const updated = [
      {
        ...commodities[0],
        species: [{ ...commodities[0].species[0], netWeightKg: 1234.125 }],
        totalNetWeightKg: 1234.125
      }
    ]
    const form = load(response.payload)('[data-commodity-form]')
    const submitted = await submitCommodityDetails(
      { response, cookie },
      JSON.stringify(updated),
      {
        from: form.find('input[name="from"]').val(),
        reviewPage: form.find('input[name="reviewPage"]').val()
      }
    )
    expect(submitted.statusCode).toBe(200)
    expect(submitted.result.redirectUrl).toBe(`${reviewUrl}?page=1`)

    const updatedReview = await server.inject({
      url: submitted.result.redirectUrl,
      auth,
      headers: { cookie }
    })
    expect(updatedReview.statusCode).toBe(200)
    const $updatedReview = load(updatedReview.payload)
    expect($updatedReview('.govuk-summary-card tbody td').last().text()).toBe(
      '1,234.125'
    )
  })

  test('redirects a submission from a superseded journey without loading reference data or saving', async () => {
    const jar = {}
    const previous = await visitCommodityDetailsWithJourney(jar)
    const currentJourneyId = await startJourney(jar)
    expect(currentJourneyId).not.toBe(previous.journeyId)
    getCommodities.mockClear()

    const response = await submitCommodityDetails(
      { ...previous, cookie: cookieHeader(jar) },
      JSON.stringify(commodities)
    )

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(url)
    expect(getCommodities).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('redirects a submission with a missing journey ID without saving', async () => {
    const visit = await visitCommodityDetailsWithJourney()

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities),
      { journeyId: undefined }
    )

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(url)
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('rejects malformed submissions before looking up reference data', async () => {
    const visit = await visitCommodityDetailsWithJourney()
    getCommodities.mockClear()

    const response = await submitCommodityDetails(visit, 'not json')

    expect(response.statusCode).toBe(400)
    expect(response.result).toEqual({
      message: 'Check the commodity details and try again.'
    })
    expect(getCommodities).not.toHaveBeenCalled()
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('rejects unrecognised selections without saving', async () => {
    const visit = await visitCommodityDetailsWithJourney()
    const submitted = [{ ...commodities[0], commodityCode: '00000000' }]

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(submitted)
    )

    expect(response.statusCode).toBe(400)
    expect(response.result).toEqual({
      message: 'Check the commodity details and try again.'
    })
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('does not save when reference data is unavailable', async () => {
    const visit = await visitCommodityDetailsWithJourney()
    getCommodities.mockRejectedValueOnce(
      new Error('Reference data unavailable')
    )

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities)
    )

    expect(response.statusCode).toBe(500)
    expect(response.result).toEqual({ message: saveErrorMessage })
    expect(notificationsClient.update).not.toHaveBeenCalled()
  })

  test('returns a conflict response without redirecting when the draft changed', async () => {
    const visit = await visitCommodityDetailsWithJourney()
    const message =
      'You cannot edit this notification right now. Start a new notification or contact support if you need help.'
    notificationsClient.update.mockRejectedValueOnce(
      Object.assign(new Error(message), { statusCode: 409 })
    )

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities)
    )

    expect(response.statusCode).toBe(409)
    expect(response.headers.location).toBeUndefined()
    expect(response.result.message).toBe(message)
    expect(response.result).not.toHaveProperty('redirectUrl')
  })

  test('reports an unconfirmed save without claiming that nothing was saved', async () => {
    const visit = await visitCommodityDetailsWithJourney()
    notificationsClient.update.mockRejectedValueOnce(
      new Error('Response mismatch')
    )

    const response = await submitCommodityDetails(
      visit,
      JSON.stringify(commodities)
    )

    expect(response.statusCode).toBe(500)
    expect(response.headers.location).toBeUndefined()
    expect(response.headers['content-type']).toContain('application/json')
    expect(response.result).toEqual({ message: saveErrorMessage })
  })
})
