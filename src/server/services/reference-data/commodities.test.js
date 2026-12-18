import { readFileSync } from 'node:fs'

const seededCommodities = JSON.parse(
  readFileSync(new URL('./commodities.json', import.meta.url), 'utf8')
)

function expectSeededCommodities(result) {
  expect(result.map(({ shortName, ...commodity }) => commodity)).toEqual(
    seededCommodities
  )
  expect(result.every(({ shortName }) => typeof shortName === 'string')).toBe(
    true
  )
  for (const [code, shortName] of [
    ['03043900', 'Fresh or chilled fillets of carp, eels and snakeheads'],
    ['03046900', 'Frozen fillets of carp, eels and snakeheads'],
    ['03024100', 'Fresh or chilled herring'],
    ['03021400', 'Fresh or chilled Atlantic salmon and Danube salmon'],
    ['03024330', 'Fresh or chilled sardines and sardinella']
  ]) {
    expect(result.find((commodity) => commodity.code === code)?.shortName).toBe(
      shortName
    )
  }
}

async function loadCommodityService(environment, nodeEnv = 'production') {
  vi.stubEnv('ENVIRONMENT', environment)
  vi.stubEnv('NODE_ENV', nodeEnv)
  vi.resetModules()
  const { getCommodities } = await import('./commodities.js')
  return getCommodities
}

describe('commodity reference data', () => {
  let logger

  beforeEach(() => {
    vi.stubEnv('REFERENCE_DATA_API_URL', 'https://reference.example')
    vi.stubEnv('COMMODITIES_PATH', '/commodities')
    logger = { warn: vi.fn() }
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  test('loads and caches valid commodity data from the configured API', async () => {
    const getCommodities = await loadCommodityService('test')
    const data = [
      {
        code: '03021400',
        name: 'Atlantic salmon "Salmo salar" and Danube salmon "Hucho hucho" (fresh)',
        shortName: 'Incorrect upstream label',
        species: [{ faoCode: 'SAL', commonName: 'Atlantic salmon' }]
      }
    ]
    const fetch = vi.fn().mockResolvedValue(Response.json(data))
    vi.stubGlobal('fetch', fetch)

    const result = await getCommodities(logger)
    expect(result).toEqual([
      { ...data[0], shortName: 'Atlantic salmon and Danube salmon' }
    ])
    await expect(getCommodities(logger)).resolves.toBe(result)
    expect(fetch).toHaveBeenCalledOnce()
  })

  test('rejects invalid species identities and retries after a failed load', async () => {
    const getCommodities = await loadCommodityService('prod')
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json([
          {
            code: '03021400',
            name: 'Salmon',
            species: [{ commonName: 'Atlantic salmon' }]
          }
        ])
      )
      .mockResolvedValueOnce(
        Response.json([
          {
            code: '03021400',
            name: 'Salmon',
            species: [{ faoCode: 'SAL', commonName: 'Atlantic salmon' }]
          }
        ])
      )
    vi.stubGlobal('fetch', fetch)

    await expect(getCommodities(logger)).rejects.toThrow(
      'Invalid species reference data'
    )
    await expect(getCommodities(logger)).resolves.toHaveLength(1)
  })

  test('an invalid response falls back to the fixture and is cached locally', async () => {
    const getCommodities = await loadCommodityService('local', 'development')
    const fetch = vi.fn().mockResolvedValue(Response.json({ invalid: true }))
    vi.stubGlobal('fetch', fetch)

    const result = await getCommodities(logger)
    expectSeededCommodities(result)
    await expect(getCommodities(logger)).resolves.toBe(result)
    expect(fetch).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalled()
  })

  test.each(['dev', 'test', 'ext-test'])(
    'uses seeded commodities when the API is unavailable in CDP %s',
    async (environment) => {
      const getCommodities = await loadCommodityService(environment)
      const outage = new Error('Reference data API is unavailable')
      const fetch = vi.fn().mockRejectedValue(outage)
      vi.stubGlobal('fetch', fetch)

      expectSeededCommodities(await getCommodities(logger))
      expect(fetch).toHaveBeenCalledOnce()
      expect(logger.warn).toHaveBeenCalledWith(
        { err: outage },
        expect.any(String)
      )
    }
  )

  test('uses seeded commodities without API configuration in CDP perf-test', async () => {
    vi.stubEnv('REFERENCE_DATA_API_URL', undefined)
    const getCommodities = await loadCommodityService('perf-test')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    expectSeededCommodities(await getCommodities(logger))
    expect(fetch).not.toHaveBeenCalled()
  })

  test.each([undefined, 'prod', 'infra-dev', 'management'])(
    'propagates API failures without using seeded data with ENVIRONMENT=%s',
    async (environment) => {
      const getCommodities = await loadCommodityService(environment)
      const outage = new Error('Reference data API is unavailable')
      const fetch = vi.fn().mockRejectedValue(outage)
      vi.stubGlobal('fetch', fetch)

      await expect(getCommodities(logger)).rejects.toBe(outage)
      expect(fetch).toHaveBeenCalledOnce()
      expect(logger.warn).not.toHaveBeenCalled()
    }
  )

  test.each([
    [
      'duplicate commodity codes',
      [
        { code: '03021400', name: 'Salmon', species: [] },
        { code: ' 03021400 ', name: 'Other salmon', species: [] }
      ],
      'Duplicate commodity code in reference data'
    ],
    [
      'a commodity without a name',
      [{ code: '03021400', name: ' ', species: [] }],
      'Invalid commodity reference data'
    ],
    [
      'a commodity without a species list',
      [{ code: '03021400', name: 'Salmon' }],
      'Invalid commodity reference data'
    ]
  ])('rejects reference data with %s', async (_label, data, message) => {
    const getCommodities = await loadCommodityService('prod')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(data)))

    await expect(getCommodities(logger)).rejects.toThrow(message)
  })

  test('rejects an unsuccessful API response and releases its body', async () => {
    const getCommodities = await loadCommodityService('prod')
    const cancel = vi.fn()
    const body = new ReadableStream({ cancel })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(body, { status: 503 }))
    )

    await expect(getCommodities(logger)).rejects.toThrow(
      'Reference data API returned 503'
    )
    expect(cancel).toHaveBeenCalled()
  })

  test('rejects an unsuccessful API response without a body', async () => {
    const getCommodities = await loadCommodityService('prod')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(null, { status: 500 }))
    )

    await expect(getCommodities(logger)).rejects.toThrow(
      'Reference data API returned 500'
    )
  })

  test('rejects indistinguishable species names in the same commodity', async () => {
    const getCommodities = await loadCommodityService('prod')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json([
          {
            code: '03021400',
            name: 'Salmon',
            species: [
              { faoCode: 'SAL', commonName: 'Salmon' },
              { faoCode: 'TRT', commonName: ' salmon ' }
            ]
          }
        ])
      )
    )
    await expect(getCommodities(logger)).rejects.toThrow(
      'Ambiguous species reference data'
    )
  })

  test('in CDP prod, missing configuration never uses seeded commodities', async () => {
    vi.stubEnv('REFERENCE_DATA_API_URL', undefined)
    const getCommodities = await loadCommodityService('prod', 'development')
    vi.stubGlobal('fetch', vi.fn())
    await expect(getCommodities(logger)).rejects.toThrow(
      'Reference data API URL or commodities path is not set'
    )
    expect(fetch).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })
})
