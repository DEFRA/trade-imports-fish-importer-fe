import { notificationsClient } from './client.js'
import { config } from '#/config/config.js'

const id = 'a495eae6-c0c8-4b79-b032-f0bb8f2f377e'
const request = {
  headers: { 'x-cdp-request-id': 'test-trace' },
  auth: { credentials: { organisationId: 'represented-importer' } }
}
const payload = {
  organisationId: 'represented-importer',
  notification: { transport: { mode: 'AIR_FREIGHT' } }
}
const arrivalPayload = {
  organisationId: 'represented-importer',
  notification: {
    arrival: {
      portOfEntry: 'FELIXSTOWE',
      expectedArrivalDate: '2027-06-15',
      expectedArrivalTime: '09:05'
    }
  }
}
const notification = {
  id,
  reference: 'GBN-FIS-26-AXN04',
  status: 'DRAFT',
  organisationId: payload.organisationId,
  notification: {
    transport: {
      mode: 'AIR_FREIGHT'
    },
    commodities: null
  },
  createdAt: '2026-11-16T16:00:00.123Z',
  updatedAt: '2026-11-16T16:00:00.123Z'
}

const declaration = {
  optionVersion: 'test-v1',
  statements: [
    { code: 'TEST_COMPLETE', accepted: true },
    { code: 'TEST_ACCURATE', accepted: true }
  ]
}
const signedInRequest = {
  ...request,
  auth: {
    credentials: {
      organisationId: 'represented-importer',
      userId: 'test-signer',
      organisationContact: {
        name: 'North Quay Seafood Ltd',
        email: 'north-quay-seafood@example.com'
      },
      role: 'importer'
    }
  }
}
const submittedNotification = {
  ...notification,
  status: 'SUBMITTED',
  concurrencyToken: 3,
  submittedAt: '2026-11-16T17:00:00.123Z',
  updatedAt: '2026-11-16T17:00:00.123Z',
  notification: {
    ...notification.notification,
    importer: {
      name: 'North Quay Seafood Ltd',
      email: 'north-quay-seafood@example.com'
    },
    arrival: {
      ...arrivalPayload.notification.arrival,
      expectedArrivalAt: '2027-06-15T08:05:00Z'
    },
    countryOfExport: 'IS',
    exportRegion: 'REST_OF_WORLD',
    ched: { reference: 'CHEDP.GB.2026.1234567' },
    commodities: [
      {
        commodityCode: '03024400',
        species: [{ speciesCode: 'MAC', netWeightKg: 12.5 }]
      }
    ],
    declaration: {
      ...declaration,
      statements: [...declaration.statements].reverse(),
      acceptedByUserId: 'test-signer',
      acceptedAt: '2026-11-16T17:00:00.123Z'
    }
  }
}

describe('notificationsClient', () => {
  let fetchMock

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  test('submits the reviewed version as the signed-in user and reads the submitted record', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json(submittedNotification)
    )
    await expect(
      notificationsClient.submit(signedInRequest, id, {
        concurrencyToken: 2,
        declaration,
        organisationId: 'not-the-signed-in-organisation',
        acceptedByUserId: 'not-the-signed-in-user'
      })
    ).resolves.toEqual(submittedNotification)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url.pathname).toBe(`/notifications/${id}/submit`)
    expect(options.method).toBe('POST')
    expect(options.headers).not.toHaveProperty('Idempotency-Key')
    expect(JSON.parse(options.body)).toEqual({
      organisationId: 'represented-importer',
      acceptedByUserId: 'test-signer',
      concurrencyToken: 2,
      importer: {
        name: 'North Quay Seafood Ltd',
        email: 'north-quay-seafood@example.com'
      },
      declaration
    })
    await expect(notificationsClient.find(request, id)).resolves.toEqual(
      submittedNotification
    )
  })

  test.each([
    [
      'a different organisation',
      (response) => {
        response.organisationId = 'another-importer'
      }
    ],
    [
      'a different signer',
      (response) => {
        response.notification.declaration.acceptedByUserId = 'another-signer'
      }
    ],
    [
      'an unexpected concurrency token',
      (response) => {
        response.concurrencyToken = 2
      }
    ],
    [
      'a different declaration version',
      (response) => {
        response.notification.declaration.optionVersion = 'test-v2'
      }
    ],
    [
      'a different statement code',
      (response) => {
        response.notification.declaration.statements[0].code = 'TEST_UNEXPECTED'
      }
    ]
  ])(
    'rejects a successful submission response with %s',
    async (_label, change) => {
      const response = structuredClone(submittedNotification)
      change(response)
      fetchMock.mockResolvedValue(Response.json(response))

      await expect(
        notificationsClient.submit(signedInRequest, id, {
          concurrencyToken: 2,
          declaration
        })
      ).rejects.toThrow(
        'Notification API response does not match the submitted declaration'
      )
    }
  )

  test.each([
    [409, { title: 'Resource Conflict' }],
    [
      422,
      {
        title: 'Validation Error',
        errors: { '/notification/commodities': 'Required' }
      }
    ]
  ])('preserves the submission problem on HTTP %s', async (status, details) => {
    const problem = { status, ...details }
    fetchMock.mockResolvedValue(
      Response.json(problem, {
        status,
        headers: { 'content-type': 'application/problem+json' }
      })
    )
    await expect(
      notificationsClient.submit(signedInRequest, id, {
        concurrencyToken: 2,
        declaration
      })
    ).rejects.toMatchObject({ status, problem })
  })

  test('rejects a submission problem whose status differs from the HTTP status', async () => {
    fetchMock.mockResolvedValue(
      Response.json({ status: 409, title: 'Conflict' }, { status: 422 })
    )

    await expect(
      notificationsClient.submit(signedInRequest, id, {
        concurrencyToken: 2,
        declaration
      })
    ).rejects.toThrow(
      'Notification submission problem does not match the HTTP status'
    )
  })

  test.each([
    ['a different role', { role: 'other-role' }],
    ['a missing user ID', { userId: undefined }],
    ['a missing organisation', { organisationId: undefined }]
  ])('does not send a submission with %s', async (_label, credentials) => {
    const invalidRequest = {
      ...signedInRequest,
      auth: {
        credentials: { ...signedInRequest.auth.credentials, ...credentials }
      }
    }

    await expect(
      notificationsClient.submit(invalidRequest, id, {
        concurrencyToken: 2,
        declaration
      })
    ).rejects.toThrow(
      'Only a signed-in importer or agent can submit a notification'
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('does not send an agent submission without an agency name', async () => {
    const agent = {
      ...signedInRequest,
      auth: {
        credentials: {
          ...signedInRequest.auth.credentials,
          role: 'importer-agent'
        }
      }
    }
    await expect(
      notificationsClient.submit(agent, id, {
        concurrencyToken: 2,
        declaration
      })
    ).rejects.toThrow('No signed-in importer agent organisation name')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('rejects a successful agent submission response naming a different agency', async () => {
    const agencyRequest = {
      ...signedInRequest,
      auth: {
        credentials: {
          ...signedInRequest.auth.credentials,
          role: 'importer-agent',
          organisationName: 'Harbourgate Customs Services Ltd'
        }
      }
    }
    fetchMock.mockResolvedValue(
      Response.json({
        ...submittedNotification,
        createdBy: { userId: 'original-agent', actingAs: 'AGENT' },
        notification: {
          ...submittedNotification.notification,
          agent: { name: 'Another Agency' },
          responsibleParty: 'AGENT'
        }
      })
    )

    await expect(
      notificationsClient.submit(agencyRequest, id, {
        concurrencyToken: 2,
        declaration
      })
    ).rejects.toThrow(
      'Notification API response does not match the submitting agency'
    )
  })

  test('sends the minimal canonical transport body and creation key, with tracing and a timeout', async () => {
    fetchMock.mockResolvedValue(Response.json(notification, { status: 201 }))
    await expect(
      notificationsClient.create(request, id, payload)
    ).resolves.toMatchObject(notification)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url.toString()).toBe(
      new URL('/notifications', config.get('notificationApiUrl')).toString()
    )
    expect(options.method).toBe('POST')
    expect(options.redirect).toBe('manual')
    expect(JSON.parse(options.body)).toEqual(payload)
    expect(options.headers).toMatchObject({
      'Idempotency-Key': id,
      'x-cdp-request-id': 'test-trace',
      'content-type': 'application/json'
    })
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })

  test('forwards a configured mixed-case tracing header', async () => {
    const previousHeader = config.get('tracing.header')
    config.set('tracing.header', 'X-Cdp-Request-Id')
    try {
      fetchMock.mockResolvedValue(Response.json(notification))
      await notificationsClient.find(request, id)
      expect(fetchMock.mock.calls[0][1].headers).toHaveProperty(
        'X-Cdp-Request-Id',
        'test-trace'
      )
    } finally {
      config.set('tracing.header', previousHeader)
    }
  })

  test('reads and updates the same draft without sending another creation key', async () => {
    fetchMock.mockImplementation(async () => Response.json(notification))
    await notificationsClient.find({ ...request, headers: {} }, id)
    await notificationsClient.update(request, id, payload)
    for (const [url, options] of fetchMock.mock.calls) {
      expect(url.pathname).toBe(`/notifications/${id}`)
      expect(options.headers).not.toHaveProperty('Idempotency-Key')
    }
    expect(fetchMock.mock.calls[0][1].body).toBeUndefined()
    expect(fetchMock.mock.calls[1][1].method).toBe('PATCH')
    expect(fetchMock.mock.calls[1][1].headers['content-type']).toBe(
      'application/json'
    )
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(payload)
  })

  test('patches and verifies submitted commodities without relying on array order', async () => {
    const commodities = [
      {
        commodityCode: '03021400',
        description: 'Fresh salmon',
        species: [
          {
            speciesCode: 'SAL',
            commonName: 'Atlantic salmon',
            netWeightKg: 12
          }
        ],
        totalNetWeightKg: 12
      }
    ]
    fetchMock.mockResolvedValue(
      Response.json({
        ...notification,
        notification: {
          ...notification.notification,
          commodities: [
            {
              ...commodities[0],
              extraBackendField: 'ignored',
              species: [
                {
                  ...commodities[0].species[0],
                  scientificName: null,
                  extraBackendField: 'ignored'
                }
              ]
            }
          ]
        }
      })
    )

    await expect(
      notificationsClient.update(request, id, {
        organisationId: payload.organisationId,
        notification: { commodities }
      })
    ).resolves.toMatchObject({ commodities })
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      organisationId: payload.organisationId,
      notification: { commodities }
    })
  })

  test('rejects a PATCH response whose saved commodity values differ', async () => {
    const commodity = {
      commodityCode: '03021400',
      species: [
        {
          speciesCode: 'SAL',
          commonName: 'Atlantic salmon',
          netWeightKg: 12
        }
      ],
      totalNetWeightKg: 12
    }
    fetchMock.mockResolvedValue(
      Response.json({
        ...notification,
        notification: {
          ...notification.notification,
          commodities: [{ ...commodity, totalNetWeightKg: 13 }]
        }
      })
    )

    await expect(
      notificationsClient.update(request, id, {
        organisationId: payload.organisationId,
        commodities: [commodity]
      })
    ).rejects.toThrow('Returned commodities do not match submitted list')
  })

  describe('rejects a PATCH response whose saved commodities do not match', () => {
    const salmonSpecies = {
      speciesCode: 'SAL',
      commonName: 'Atlantic salmon',
      netWeightKg: 12
    }
    const salmon = {
      commodityCode: '03021400',
      species: [salmonSpecies],
      totalNetWeightKg: 12
    }
    const cod = {
      commodityCode: '03025100',
      species: [
        { speciesCode: 'COD', commonName: 'Atlantic cod', netWeightKg: 5 }
      ],
      totalNetWeightKg: 5
    }

    test.each([
      [
        'no saved commodities',
        [salmon],
        null,
        'Returned commodities do not match submitted list'
      ],
      [
        'a different number of commodities',
        [salmon, cod],
        [salmon],
        'Returned commodities do not match submitted list'
      ],
      [
        'the same commodity code twice',
        [salmon, cod],
        [salmon, { ...salmon, commodityCode: ' 03021400 ' }],
        'Returned commodities or species are duplicated'
      ],
      [
        'a different species name',
        [salmon],
        [
          {
            ...salmon,
            species: [{ ...salmonSpecies, commonName: 'Coho salmon' }]
          }
        ],
        'Returned species do not match submitted list'
      ],
      [
        'a different scientific name',
        [
          {
            ...salmon,
            species: [{ ...salmonSpecies, scientificName: 'Salmo salar' }]
          }
        ],
        [salmon],
        'Returned species do not match submitted list'
      ]
    ])('%s', async (_label, submitted, saved, message) => {
      fetchMock.mockResolvedValue(
        Response.json({
          ...notification,
          notification: { ...notification.notification, commodities: saved }
        })
      )

      await expect(
        notificationsClient.update(request, id, {
          organisationId: payload.organisationId,
          notification: { commodities: submitted }
        })
      ).rejects.toThrow(message)
    })
  })

  test('reports a backend conflict', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 409 }))

    await expect(
      notificationsClient.update(request, id, { commodities: [] })
    ).rejects.toMatchObject({
      statusCode: 409,
      message:
        'You cannot edit this notification right now. Start a new notification or contact support if you need help.',
      cause: expect.objectContaining({
        message: expect.stringContaining('PATCH returned 409')
      })
    })
  })

  test('an identical creation replay accepts 200', async () => {
    fetchMock.mockResolvedValue(Response.json(notification))
    await expect(
      notificationsClient.create(request, id, payload)
    ).resolves.toMatchObject(notification)
  })

  test.each(['VESSEL', 'AIR_FREIGHT', 'ROAD_VEHICLE'])(
    'reads canonical mode %s without stripping additional response data',
    async (mode) => {
      const response = {
        ...notification,
        notification: {
          transport: { mode, additionalDetail: 'retained' },
          additionalSection: { detail: 'retained' }
        },
        metadata: { version: 1 }
      }
      fetchMock.mockResolvedValue(Response.json(response))
      await expect(notificationsClient.find(request, id)).resolves.toEqual(
        response
      )
    }
  )

  test('an unchanged-mode PATCH accepts the refreshed timestamp', async () => {
    const response = {
      ...notification,
      updatedAt: '2026-11-16T17:00:00.123Z'
    }
    fetchMock.mockResolvedValue(Response.json(response))
    await expect(
      notificationsClient.update(request, id, payload)
    ).resolves.toEqual({
      ...response,
      commodities: response.notification.commodities
    })
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(payload)
  })

  test('accepts and verifies an arrival-only PATCH response', async () => {
    const response = {
      ...notification,
      notification: {
        ...notification.notification,
        arrival: {
          ...arrivalPayload.notification.arrival,
          expectedArrivalAt: '2027-06-15T08:05:00Z',
          borderControlPost: 'FELIXSTOWE'
        }
      }
    }
    fetchMock.mockResolvedValue(Response.json(response))
    await expect(
      notificationsClient.update(request, id, arrivalPayload)
    ).resolves.toEqual({
      ...response,
      commodities: response.notification.commodities
    })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(arrivalPayload)
  })

  test('rejects a saved country that only starts with the submitted code', async () => {
    const body = {
      organisationId: 'represented-importer',
      notification: {
        countryOfExport: 'AO',
        ched: { reference: 'CHEDP.GB.2026.1234567' }
      }
    }
    fetchMock.mockResolvedValue(
      Response.json({
        ...notification,
        notification: {
          ...notification.notification,
          countryOfExport: 'AOX',
          exportRegion: 'REST_OF_WORLD',
          ched: body.notification.ched
        }
      })
    )

    await expect(
      notificationsClient.update(request, id, body)
    ).rejects.toThrow()
  })

  test.each([undefined, 'EU'])(
    'rejects a rest-of-world save response with region %s',
    async (exportRegion) => {
      const body = {
        organisationId: 'represented-importer',
        notification: {
          countryOfExport: 'AO',
          ched: { reference: 'CHEDP.GB.2026.1234567' }
        }
      }
      fetchMock.mockResolvedValue(
        Response.json({
          ...notification,
          notification: {
            ...notification.notification,
            ...body.notification,
            exportRegion
          }
        })
      )

      await expect(
        notificationsClient.update(request, id, body)
      ).rejects.toThrow()
    }
  )

  test('rejects a saved CHED reference that is not a string', async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        ...notification,
        notification: {
          ...notification.notification,
          countryOfExport: 'AO',
          exportRegion: 'REST_OF_WORLD',
          ched: { reference: 1234567 }
        }
      })
    )

    await expect(notificationsClient.find(request, id)).rejects.toThrow()
  })

  test.each([
    {},
    { reference: 'CHEDP.XI.2026.1234567', additional: 'retained' }
  ])(
    'reads an incomplete or older saved CHED without dropping fields',
    async (ched) => {
      const response = {
        ...notification,
        notification: {
          ...notification.notification,
          countryOfExport: 'AO',
          exportRegion: 'REST_OF_WORLD',
          ched
        }
      }
      fetchMock.mockResolvedValue(Response.json(response))
      await expect(notificationsClient.find(request, id)).resolves.toEqual({
        ...response,
        commodities: response.notification.commodities
      })
    }
  )

  test.each([
    ['FR', undefined, 'EU', undefined],
    [
      'AO',
      { reference: 'CHEDP.GB.2026.1234567' },
      'REST_OF_WORLD',
      { reference: 'CHEDP.GB.2026.1234567' }
    ]
  ])(
    'accepts a matching export details save for %s',
    async (country, sentChed, region, savedChed) => {
      const body = {
        organisationId: 'represented-importer',
        notification: {
          countryOfExport: country,
          ...(sentChed ? { ched: sentChed } : {})
        }
      }
      const response = {
        ...notification,
        notification: {
          ...notification.notification,
          countryOfExport: country,
          exportRegion: region,
          ...(savedChed ? { ched: savedChed } : {})
        }
      }
      fetchMock.mockResolvedValue(Response.json(response))

      await expect(
        notificationsClient.update(request, id, body)
      ).resolves.toEqual({
        ...response,
        commodities: response.notification.commodities
      })
    }
  )

  test.each([
    ['EU', { reference: 'CHEDP.GB.2026.1234567' }],
    ['REST_OF_WORLD', undefined],
    [undefined, undefined]
  ])('rejects an EU save with region %s and CHED %j', async (region, ched) => {
    const body = {
      organisationId: 'represented-importer',
      notification: { countryOfExport: 'FR' }
    }
    fetchMock.mockResolvedValue(
      Response.json({
        ...notification,
        notification: {
          ...notification.notification,
          countryOfExport: 'FR',
          exportRegion: region,
          ched
        }
      })
    )

    await expect(
      notificationsClient.update(request, id, body)
    ).rejects.toThrow()
  })

  test('rejects a rest-of-world save with a different CHED reference', async () => {
    const body = {
      organisationId: 'represented-importer',
      notification: {
        countryOfExport: 'AO',
        ched: { reference: 'CHEDP.GB.2026.1234567' }
      }
    }
    fetchMock.mockResolvedValue(
      Response.json({
        ...notification,
        notification: {
          ...notification.notification,
          countryOfExport: 'AO',
          exportRegion: 'REST_OF_WORLD',
          ched: { reference: 'CHEDP.GB.2026.7654321' }
        }
      })
    )

    await expect(
      notificationsClient.update(request, id, body)
    ).rejects.toThrow()
  })

  test('retains additional arrival response fields', async () => {
    const response = {
      ...notification,
      notification: {
        ...notification.notification,
        arrival: {
          ...arrivalPayload.notification.arrival,
          expectedArrivalAt: '2027-06-15T08:05:00Z',
          borderControlPost: 'FELIXSTOWE',
          referenceData: { version: 2 }
        }
      }
    }
    fetchMock.mockResolvedValue(Response.json(response))
    await expect(notificationsClient.find(request, id)).resolves.toEqual({
      ...response,
      commodities: response.notification.commodities
    })
  })

  test.each([
    ['portOfEntry', 'felixstowe'],
    ['expectedArrivalDate', '15/06/2027'],
    ['expectedArrivalTime', '9:05'],
    ['expectedArrivalAt', 'not-a-date']
  ])('rejects a response with malformed arrival %s', async (field, value) => {
    const response = {
      ...notification,
      notification: {
        ...notification.notification,
        arrival: {
          ...arrivalPayload.notification.arrival,
          expectedArrivalAt: '2027-06-15T08:05:00Z',
          [field]: value
        }
      }
    }
    fetchMock.mockResolvedValue(Response.json(response))
    await expect(notificationsClient.find(request, id)).rejects.toThrow()
  })

  test.each([
    ['portOfEntry', 'DOVER'],
    ['expectedArrivalDate', '2027-06-16'],
    ['expectedArrivalTime', '09:06']
  ])(
    'rejects an arrival PATCH response with a different %s',
    async (field, value) => {
      const response = {
        ...notification,
        notification: {
          ...notification.notification,
          arrival: {
            ...arrivalPayload.notification.arrival,
            expectedArrivalAt: '2027-06-15T08:05:00Z',
            [field]: value
          }
        }
      }
      fetchMock.mockResolvedValue(Response.json(response))
      await expect(
        notificationsClient.update(request, id, arrivalPayload)
      ).rejects.toThrow('does not match the saved details')
    }
  )

  test('only GET 404 represents an absent draft', async () => {
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 404 })
    )
    await expect(notificationsClient.find(request, id)).resolves.toBeNull()
    await expect(
      notificationsClient.create(request, id, payload)
    ).rejects.toThrow('status 404')
    await expect(
      notificationsClient.update(request, id, payload)
    ).rejects.toThrow('status 404')
  })

  test.each([400, 409, 500, 503, 204, 302])(
    'does not treat HTTP %s as a successful save',
    async (status) => {
      fetchMock.mockResolvedValue(new Response(null, { status }))
      const createExpected =
        status === 409 ? 'idempotency key conflicts' : `status ${status}`
      const updateExpected =
        status === 409
          ? 'You cannot edit this notification'
          : `status ${status}`
      const findExpected = `status ${status}`
      await expect(
        notificationsClient.create(request, id, payload)
      ).rejects.toThrow(createExpected)
      await expect(
        notificationsClient.update(request, id, payload)
      ).rejects.toThrow(updateExpected)
      await expect(notificationsClient.find(request, id)).rejects.toThrow(
        findExpected
      )
    }
  )

  test('PATCH does not accept the creation-only 201 status', async () => {
    fetchMock.mockResolvedValue(Response.json(notification, { status: 201 }))
    await expect(
      notificationsClient.update(request, id, payload)
    ).rejects.toThrow('status 201')
  })

  test.each([
    {
      ...notification,
      notification: undefined,
      transportMethod: 'air-freight'
    },
    {}
  ])(
    'a malformed GET success response is not an absent draft: %j',
    async (response) => {
      fetchMock.mockResolvedValue(Response.json(response))
      await expect(notificationsClient.find(request, id)).rejects.toThrow()
    }
  )

  test.each([
    { ...notification, id: '90d79b91-40b1-4daf-ad0e-bf554aeb56f3' },
    { ...notification, reference: 'wrong-reference' },
    { ...notification, status: 'SUBMITTED' },
    { ...notification, organisationId: 'another' },
    {
      ...notification,
      notification: { transport: { mode: 'ROAD_VEHICLE' } }
    },
    {
      ...notification,
      notification: undefined,
      transportMethod: 'air-freight'
    },
    { ...notification, notification: null },
    { ...notification, notification: {} },
    { ...notification, notification: { transport: null } },
    { ...notification, notification: { transport: {} } },
    { ...notification, notification: { transport: { mode: null } } },
    { ...notification, notification: { transport: { mode: 'air-freight' } } },
    { ...notification, notification: { transport: { mode: 'RAIL' } } },
    { ...notification, createdAt: 'not-a-date' },
    { ...notification, updatedAt: 'not-a-date' },
    { ...notification, createdAt: undefined },
    { ...notification, updatedAt: undefined },
    {}
  ])('rejects invalid or mismatched save responses: %j', async (response) => {
    fetchMock.mockImplementation(async () => Response.json(response))
    await expect(
      notificationsClient.create(request, id, payload)
    ).rejects.toThrow()
    await expect(
      notificationsClient.update(request, id, payload)
    ).rejects.toThrow()
  })

  test('malformed JSON does not become a successful save', async () => {
    fetchMock.mockImplementation(async () => new Response('{'))
    await expect(
      notificationsClient.create(request, id, payload)
    ).rejects.toThrow(SyntaxError)
    await expect(
      notificationsClient.update(request, id, payload)
    ).rejects.toThrow(SyntaxError)
  })

  test.each([
    new Error('Network unavailable'),
    new DOMException('Timed out', 'TimeoutError')
  ])(
    'network and timeout errors propagate rather than create success: %s',
    async (error) => {
      fetchMock.mockRejectedValue(error)
      await expect(
        notificationsClient.create(request, id, payload)
      ).rejects.toThrow(error.message)
      await expect(
        notificationsClient.update(request, id, payload)
      ).rejects.toThrow(error.message)
      await expect(notificationsClient.find(request, id)).rejects.toThrow(
        error.message
      )
    }
  )
})
