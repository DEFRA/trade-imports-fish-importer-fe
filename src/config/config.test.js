async function loadConfig(env) {
  vi.resetModules()
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value)
  }
  const { config } = await import('./config.js')
  return config
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('config notificationApiUrl', () => {
  test('uses localhost when ENVIRONMENT is not set', async () => {
    const config = await loadConfig({
      ENVIRONMENT: undefined,
      NOTIFICATION_API_URL: undefined
    })

    expect(config.get('cdpEnvironment')).toBe('local')
    expect(config.get('notificationApiUrl')).toBe('http://localhost:8085')
  })

  test('derives the backend URL from the CDP environment', async () => {
    const config = await loadConfig({
      ENVIRONMENT: 'dev',
      NOTIFICATION_API_URL: undefined
    })

    expect(config.get('notificationApiUrl')).toBe(
      'https://trade-imports-fish-be.dev.cdp-int.defra.cloud'
    )
  })

  test('prefers an explicit NOTIFICATION_API_URL', async () => {
    const config = await loadConfig({
      ENVIRONMENT: 'dev',
      NOTIFICATION_API_URL: 'http://backend.example:9000'
    })

    expect(config.get('notificationApiUrl')).toBe('http://backend.example:9000')
  })

  test('rejects an unknown ENVIRONMENT', async () => {
    await expect(loadConfig({ ENVIRONMENT: 'staging' })).rejects.toThrow(
      /cdpEnvironment/
    )
  })
})

describe('config cdpUploaderUrl', () => {
  test('uses CDP_UPLOADER_URL when set', async () => {
    const config = await loadConfig({
      CDP_UPLOADER_URL: 'http://uploader.example:3000'
    })

    expect(config.get('cdpUploaderUrl')).toBe('http://uploader.example:3000')
  })
})

describe('config cdpDocumentsBucket', () => {
  test('uses CDP_DOCUMENTS_BUCKET when set', async () => {
    const config = await loadConfig({
      CDP_DOCUMENTS_BUCKET: 'test-documents-bucket'
    })

    expect(config.get('cdpDocumentsBucket')).toBe('test-documents-bucket')
  })
})

describe('config cdpUploaderMaxFileSize', () => {
  test('reads CDP_UPLOADER_MAX_FILE_SIZE as a number of bytes', async () => {
    const config = await loadConfig({
      CDP_UPLOADER_MAX_FILE_SIZE: '5000000'
    })

    expect(config.get('cdpUploaderMaxFileSize')).toBe(5000000)
  })
})

describe('config cdpUploaderMimeTypes', () => {
  test('reads the comma-separated upload formats', async () => {
    const config = await loadConfig({
      CDP_UPLOADER_MIME_TYPES: 'image/png, application/pdf'
    })

    expect(config.get('cdpUploaderMimeTypes')).toEqual([
      'image/png',
      'application/pdf'
    ])
  })

  test.each(['', 'image/png,text/plain'])(
    'rejects invalid upload formats (%s)',
    async (mimeTypes) => {
      await expect(
        loadConfig({ CDP_UPLOADER_MIME_TYPES: mimeTypes })
      ).rejects.toThrow('Specify at least one supported upload MIME type')
    }
  )
})
