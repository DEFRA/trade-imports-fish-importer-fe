import { audit } from '@defra/cdp-auditing'
import { load } from 'cheerio'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
import { UploadStoreContentionError } from '#/server/services/supporting-documents/upload-store.js'
import {
  cookieHeader,
  receiveCookies
} from '#/test-helpers/notification-journey.js'
import { ROLES } from '#/server/common/constants/roles.js'

vi.mock('@defra/cdp-auditing', () => ({ audit: vi.fn() }))

vi.mock('#/server/services/notifications/client.js', () => ({
  notificationsClient: {
    find: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}))

const url = '/notification/upload-documents'
const uploaderBaseUrl = 'http://localhost:7337'
const defraIdOrigin = new URL(config.get('defraId.wellKnownUrl')).origin
const documentsBucket = 'test-documents-bucket'
const statusPath = '/uploads/upload-1/poll?version=2'
const uploaderSession = {
  uploadId: 'upload-1',
  uploadUrl: `${uploaderBaseUrl}/upload-and-scan/upload-1`,
  statusUrl: statusPath
}
const catchCertificate = {
  fileId: 'file-1',
  filename: 'catch-certificate.pdf',
  detectedContentType: 'application/pdf'
}
const invoice = {
  fileId: 'file-2',
  filename: 'invoice.png'
}
const auth = {
  strategy: 'session',
  credentials: {
    userId: 'test-user-importer-north-quay',
    roles: [ROLES.IMPORTER],
    scope: [ROLES.IMPORTER],
    organisationId: 'test-org-north-quay-seafood'
  }
}

function expectUploadPageWithError(response, message, controls = true) {
  const $ = load(response.payload)
  expect(response.headers['content-type']).toContain('text/html')
  expect($('title').text()).toContain('Error: Supporting documents')
  expect($('h1').text().trim()).toBe('Supporting documents')
  const summary = $('#upload-errors .govuk-error-summary')
  expect(summary.find('.govuk-error-summary__title').text().trim()).toBe(
    'There is a problem'
  )
  expect(summary.find('.govuk-error-summary__list a').text().trim()).toBe(
    message
  )
  expect($('table[data-upload-table]')).toHaveLength(controls ? 1 : 0)
  expect($('form[action="/notification/upload-documents"]')).toHaveLength(
    controls ? 1 : 0
  )
}

// Methods of backend calls other than opening the error page's new picker (initiate and registration).
function callsBesidesPicker() {
  return fetch.mock.calls
    .filter(([input]) => !/\/(initiate|document-uploads)$/.test(String(input)))
    .map(([, options]) => options?.method ?? 'GET')
}

// The file selector is always shown (FISB-78 designs), so validation errors link to it.
function expectFileSelectorError(response, message) {
  const $ = load(response.payload)
  expect($('#upload-errors .govuk-error-summary__list a').attr('href')).toBe(
    '#supporting-document'
  )
  expect($('#supporting-document-error').text().trim()).toBe(
    `Error: ${message}`
  )
  expect($('form[enctype="multipart/form-data"]').attr('action')).toMatch(
    new RegExp(`^${uploaderBaseUrl}/upload-and-scan/`)
  )
  expect($('#supporting-document').attr('disabled')).toBeUndefined()
  expect($('#choose-files')).toHaveLength(0)
}

// GOV.UK error summaries link to what needs fixing, so a failed-file error links to the first failed row's Remove.
function expectFailedFileError(response, removeId, buttonText) {
  const message = 'Remove or replace each failed file before continuing'
  expectUploadPageWithError(response, message)
  const $ = load(response.payload)
  expect($('#upload-errors .govuk-error-summary__list a').attr('href')).toBe(
    `#${removeId}`
  )
  const button = $(`#${removeId}`)
  expect(button.is('button')).toBe(true)
  expect(button.text().replaceAll(/\s+/g, ' ').trim()).toBe(buttonText)
  expect($('#supporting-document-error').text().trim()).toBe(
    `Error: ${message}`
  )
}

// Service failures are not validation errors, so they use a notification banner, not the error summary.
function expectUploadPageWithServiceError(response, message, controls = true) {
  const $ = load(response.payload)
  expect(response.headers['content-type']).toContain('text/html')
  expect($('title').text().trim()).toMatch(/^Supporting documents/)
  expect($('h1').text().trim()).toBe('Supporting documents')
  expect($('#upload-errors .govuk-error-summary')).toHaveLength(0)
  const banner = $('#upload-errors .govuk-notification-banner')
  expect(banner.attr('role')).toBe('alert')
  expect(banner.attr('tabindex')).toBe('-1')
  expect(
    banner
      .find('.govuk-notification-banner__heading')
      .toArray()
      .map((heading) => $(heading).text().trim())
  ).toContain(message)
  expect($('table[data-upload-table]')).toHaveLength(controls ? 1 : 0)
  expect($('form[action="/notification/upload-documents"]')).toHaveLength(
    controls ? 1 : 0
  )
}

const initiateCall = () =>
  fetch.mock.calls.find(([input]) => String(input).endsWith('/initiate'))

describe('upload supporting documents routes', () => {
  let server
  let nextUpload
  let loggedRejections = []
  const originalUploaderUrl = config.get('cdpUploaderUrl')
  const originalDocumentsBucket = config.get('cdpDocumentsBucket')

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
    receiveCookies(jar, started)
    return journeyId
  }

  async function saveTransportAndCommodity(jar) {
    const journeyId = await startJourney(jar)
    const transport = await server.inject({
      method: 'GET',
      url: '/notification/transport-details',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, transport)
    const $transport = load(transport.payload)
    const transported = await server.inject({
      method: 'POST',
      url: '/notification/transport-details',
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $transport('form input[name="crumb"]').val(),
        journeyId,
        transportMethod: 'ROAD_VEHICLE'
      }
    })
    receiveCookies(jar, transported)
    return journeyId
  }

  beforeAll(async () => {
    config.set('cdpUploaderUrl', uploaderBaseUrl)
    config.set('cdpDocumentsBucket', documentsBucket)
    server = await createServer()
    // hapi-pino gives each request its own child logger, so record rejection entries as they are written.
    server.ext('onRequest', (request, h) => {
      for (const level of ['info', 'warn']) {
        const write = request.logger[level].bind(request.logger)
        request.logger[level] = (fields, message) => {
          if (fields?.event?.action === 'supporting-document-rejected') {
            loggedRejections.push({ level, fields, message })
          }
          return write(fields, message)
        }
      }
      return h.continue
    })
    await server.initialize()
  })

  afterAll(async () => {
    config.set('cdpUploaderUrl', originalUploaderUrl)
    config.set('cdpDocumentsBucket', originalDocumentsBucket)
    await server.stop({ timeout: 0 })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    nextUpload = 1
    vi.resetAllMocks()
    loggedRejections = []
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (input) => {
        const { pathname } = new URL(input)
        if (pathname.endsWith('/document-uploads')) {
          return new Response(null, { status: 201 })
        }
        if (pathname.endsWith('/documents')) {
          return Response.json({ documents: [] })
        }
        if (pathname.endsWith('/initiate')) {
          const uploadId = `upload-${nextUpload++}`
          return Response.json({
            ...uploaderSession,
            uploadId,
            statusUrl: `/uploads/${uploadId}/poll?version=2`,
            uploadUrl: `${uploaderBaseUrl}/upload-and-scan/${uploadId}`
          })
        }
        if (pathname.endsWith('/poll')) {
          return Response.json({ uploadStatus: 'initiated' })
        }
        return Response.json(uploaderSession)
      })
    )
    notificationsClient.find.mockImplementation(async (_request, id) => ({
      id,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      organisationId: auth.credentials.organisationId,
      notification: {
        transport: { mode: 'ROAD_VEHICLE' }
      },
      commodities: [
        {
          commodityCode: '03021400',
          description: 'Fresh salmon',
          species: [
            {
              speciesCode: 'SAL',
              commonName: 'Atlantic salmon',
              netWeightKg: 500
            }
          ],
          totalNetWeightKg: 500
        }
      ]
    }))
    notificationsClient.create.mockImplementation(
      async (_request, id, payload) => ({
        id,
        reference: 'GBN-FIS-26-AXN04',
        status: 'DRAFT',
        organisationId: auth.credentials.organisationId,
        notification: payload.notification
      })
    )
    notificationsClient.update.mockImplementation(
      async (_request, id, payload) => ({
        id,
        reference: 'GBN-FIS-26-AXN04',
        status: 'DRAFT',
        organisationId: auth.credentials.organisationId,
        notification: payload.notification
      })
    )
  })

  test('registers GET and POST routes', () => {
    expect(
      server
        .table()
        .filter((route) => route.path.startsWith(url))
        .map((route) => route.path)
    ).toContain(url)
  })

  test('on CDP, the browser posts files to the relative upload path on this host', async () => {
    const originalEnvironment = config.get('cdpEnvironment')
    config.set('cdpEnvironment', 'dev')
    const respond = fetch.getMockImplementation()
    fetch.mockImplementation(async (input, init) =>
      String(input).endsWith('/initiate')
        ? Response.json({
            ...uploaderSession,
            uploadUrl: '/upload-and-scan/upload-1'
          })
        : respond(input, init)
    )
    try {
      const jar = {}
      await saveTransportAndCommodity(jar)
      const response = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })

      expect(response.statusCode).toBe(200)
      expect(
        load(response.payload)('form[enctype="multipart/form-data"]').attr(
          'action'
        )
      ).toBe('/upload-and-scan/upload-1')
      expect(
        response.headers['content-security-policy'].split(';')
      ).toContainEqual(expect.stringMatching(/^ ?form-action 'self'/))
      expect(JSON.parse(initiateCall()[1].body).redirect).toMatch(
        /^\/notification\/upload-documents\?draftId=/
      )
    } finally {
      config.set('cdpEnvironment', originalEnvironment)
    }
  })

  test('redirects direct visits to guidance', async () => {
    const response = await server.inject({ method: 'GET', url, auth })
    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/guidance')
  })

  test('renders the upload page after commodity details are saved', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const response = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, response)

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-security-policy'].split(';')).toContain(
      `form-action 'self' ${defraIdOrigin} ${uploaderBaseUrl}`
    )
    const $ = load(response.payload)
    expect($('title').text()).toContain('Supporting documents')
    expect($('.govuk-caption-l').text().trim()).toBe('Import notification')
    expect($('h1').text().trim()).toBe('Supporting documents')
    expect(
      $('main h2')
        .toArray()
        .map((heading) => $(heading).text().trim())
    ).toEqual(['Documents to upload', 'Uploaded documents', 'After you upload'])
    // As in the designs, the table and its heading appear only once there is a row.
    expect($('[data-uploaded-documents]').attr('hidden')).toBe('hidden')
    expect($('[data-uploaded-documents] #supporting-documents')).toHaveLength(1)
    expect($('#uploaded-documents-count').text().trim()).toBe(
      '0 documents uploaded'
    )
    expect($.text()).toContain(
      'The Port Health Authority may ask for additional information if further evidence is needed.'
    )
    expect($.text()).not.toContain('Prototype only')
    const summaryTemplate = load(
      $('template[data-upload-error-summary]').html()
    )
    expect(summaryTemplate('[data-module="govuk-error-summary"]')).toHaveLength(
      1
    )
    expect(summaryTemplate('.govuk-error-summary__list a').attr('href')).toBe(
      '#supporting-document'
    )
    const initiatePayload = JSON.parse(initiateCall()[1].body)
    expect(initiatePayload).not.toHaveProperty('metadata')
    expect(initiatePayload.s3Path).toBe('notifications/GBN-FIS-26-AXN04')
    expect(new URL(fetch.mock.calls[0][0]).pathname).toMatch(
      /^\/notifications\/[^/]+\/documents$/
    )
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      new URL(
        `/notifications/${journeyId}/document-uploads`,
        config.get('notificationApiUrl')
      ),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'content-type': 'application/json' })
      })
    )
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
      organisationId: auth.credentials.organisationId,
      uploadId: 'upload-1'
    })
    const uploadForm = $('form[enctype="multipart/form-data"]')
    const fileInput = uploadForm.find(
      '[data-module="govuk-file-upload"] input[type="file"]'
    )
    expect(uploadForm.attr('action')).toBe(
      `${uploaderBaseUrl}/upload-and-scan/upload-1`
    )
    expect(uploadForm.attr('method')).toBe('post')
    expect(uploadForm.attr('data-upload-batch-id')).toBe('upload-1')
    expect(JSON.parse($('#upload-results').attr('data-known-uploads'))).toEqual(
      []
    )
    expect(fileInput).toHaveLength(1)
    expect(fileInput.attr('name')).toBe('file')
    expect(fileInput.attr('multiple')).toBeDefined()
    expect(fileInput.attr('accept')).toBe(
      '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'
    )
    expect(
      uploadForm.find('label[for="supporting-document"]').text().trim()
    ).toBe('Upload your documents')
    expect(fileInput.attr('aria-describedby')).toBe('supporting-document-hint')
    expect($('#supporting-document-hint').text().trim()).toBe(
      'Upload files in PDF, JPEG or PNG format. Maximum file size: 10MB per file. Select no more than 20 files at a time.'
    )
    expect($('#uploaded-documents-count').text().trim()).toBe(
      '0 documents uploaded'
    )
    const startedAtField = uploadForm.find('input[name="uploadStartedAt"]')
    expect(startedAtField.attr('type')).toBe('hidden')
    expect(startedAtField.val()).toBe('')
    const noScriptUpload = uploadForm.find('button[data-upload-submit]')
    expect(noScriptUpload.text().trim()).toBe('Upload documents')
    const autoUploadHint = uploadForm.find('#upload-on-selection-hint')
    expect(autoUploadHint.attr('hidden')).toBeDefined()
    expect(autoUploadHint.text().trim()).toBe(
      'Your files will start uploading as soon as you choose them'
    )
    expect($('[data-upload-progress]').attr('role')).toBe('status')
    const $preview = load(
      `<table>${$('template[data-upload-preview]').html()}</table>`
    )
    expect($preview('.govuk-tag').text().trim()).toBe('Uploading')
    expect($preview('.govuk-tag').hasClass('govuk-tag--purple')).toBe(true)
    expect($preview('[data-upload-date]')).toHaveLength(1)
    expect($preview('button')).toHaveLength(0)
    expect(
      $('form[data-upload-wait-message]').attr('data-upload-wait-message')
    ).toBe('Wait for all files to finish uploading before continuing')
    expect($('input[name="journeyId"]').val()).toBe(journeyId)
    expect(
      $('table th[scope="col"]')
        .toArray()
        .map((cell) => $(cell).text())
    ).toEqual(['Document name', 'Status', 'Date uploaded', 'Actions'])
    expect($('table th').last().find('.govuk-visually-hidden').text()).toBe(
      'Actions'
    )
    expect($('table').attr('hidden')).toBeDefined()
    expect($('table tbody tr')).toHaveLength(0)
  })

  test('uses the same configured formats and size for guidance, initiation and rejection reasons', async () => {
    const jar = {}
    await saveTransportAndCommodity(jar)
    const originalMaxFileSize = config.get('cdpUploaderMaxFileSize')
    const originalMimeTypes = config.get('cdpUploaderMimeTypes')
    config.set('cdpUploaderMimeTypes', ['image/png'])
    config.set('cdpUploaderMaxFileSize', 8000000)

    try {
      const request = (path) =>
        server.inject({
          method: 'GET',
          url: path,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })
      const prepared = await request(url)
      receiveCookies(jar, prepared)
      const $ = load(prepared.payload)
      expect($('#supporting-document').attr('accept')).toBe('.png,image/png')
      expect($('#supporting-document-hint').text()).toContain(
        'Upload files in PNG format. Maximum file size: 8MB per file.'
      )
      expect(JSON.parse(initiateCall()[1].body)).toMatchObject({
        mimeTypes: ['image/png'],
        maxFileSize: 8000000
      })

      fetch.mockResolvedValueOnce(
        Response.json({
          uploadStatus: 'ready',
          form: {
            file: [
              {
                ...catchCertificate,
                fileStatus: 'rejected',
                errorCode: 'FILE_INVALID_TYPE'
              },
              {
                ...invoice,
                fileStatus: 'rejected',
                errorCode: 'FILE_TOO_LARGE'
              }
            ]
          }
        })
      )

      const results = load((await request(`${url}?uploadId=upload-1`)).payload)
      expect(results('table tbody').text()).toContain(
        'The selected file must be a PNG'
      )
      expect(results('table tbody').text()).toContain(
        'The selected file must be smaller than 8MB'
      )
    } finally {
      config.set('cdpUploaderMimeTypes', originalMimeTypes)
      config.set('cdpUploaderMaxFileSize', originalMaxFileSize)
    }
  })

  test.each([
    [2, 'Select no more than 2 files at a time'],
    [1, 'Select no more than 1 file at a time']
  ])(
    'gives the browser a configured selection limit of %i and its message',
    async (maxFiles, message) => {
      const jar = {}
      await saveTransportAndCommodity(jar)
      const originalMaxFiles = config.get('uploadMaxFilesPerSelection')
      config.set('uploadMaxFilesPerSelection', maxFiles)

      try {
        const page = await server.inject({
          method: 'GET',
          url,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })
        const form = load(page.payload)('form[enctype="multipart/form-data"]')
        expect(form.attr('data-upload-max-files')).toBe(String(maxFiles))
        expect(form.attr('data-upload-selection-limit-message')).toBe(message)
        expect(
          load(page.payload)('#supporting-document-hint').text()
        ).toContain(`${message}.`)
      } finally {
        config.set('uploadMaxFilesPerSelection', originalMaxFiles)
      }
    }
  )

  test('keeps the page usable when automatic upload initiation fails', async () => {
    const jar = {}
    await saveTransportAndCommodity(jar)
    const originalMaxFileSize = config.get('cdpUploaderMaxFileSize')
    const originalMaxFiles = config.get('uploadMaxFilesPerSelection')
    config.set('cdpUploaderMaxFileSize', 10000001)
    config.set('uploadMaxFilesPerSelection', 5)
    fetch
      .mockResolvedValueOnce(Response.json({ documents: [] }))
      .mockRejectedValueOnce(new Error('Uploader unavailable'))

    try {
      const response = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $ = load(response.payload)

      expect(response.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        response,
        'Uploads are not available at the moment. Try again later.'
      )
      expect(
        $('.govuk-notification-banner').parent().nextAll('h1, .govuk-caption-l')
      ).toHaveLength(2)
      // The selector stays in place, as in the designs, but cannot upload.
      const selector = $('#supporting-document')
      expect(selector.attr('type')).toBe('file')
      expect(selector.attr('disabled')).toBeDefined()
      expect($('label[for="supporting-document"]').text().trim()).toBe(
        'Upload your documents'
      )
      expect($('#supporting-document-hint').text()).toContain(
        'Maximum file size: 10001KB per file. Select no more than 5 files at a time.'
      )
      expect(selector.closest('form')).toHaveLength(0)
      expect($('[data-upload-submit]')).toHaveLength(0)
      expect($('#choose-files')).toHaveLength(0)
      expect($('form[action$="/initiate"]')).toHaveLength(0)
    } finally {
      config.set('cdpUploaderMaxFileSize', originalMaxFileSize)
      config.set('uploadMaxFilesPerSelection', originalMaxFiles)
    }
  })

  test.each([
    ['manual check', (draftId) => `${url}?draftId=${draftId}&check=1`],
    ['upload-ID lookup', () => `${url}?uploadId=upload-1`],
    ['automatic poll', () => `${url}/status/upload-1`]
  ])(
    'uses the saved CDP status URL for each %s',
    async (_check, statusRoute) => {
      const jar = {}
      const journeyId = await startJourney(jar)
      const page = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      receiveCookies(jar, page)
      expect(page.statusCode).toBe(200)
      expect(page.payload).not.toContain(statusPath)
      const [batch] = await server.app.supportingDocumentUploads.get(journeyId)
      await server.app.supportingDocumentUploads.set(journeyId, [
        { ...batch, status: 'pending' }
      ])

      fetch.mockClear()
      fetch.mockResolvedValueOnce(Response.json({ uploadStatus: 'pending' }))
      const response = await server.inject({
        method: 'GET',
        url: statusRoute(journeyId),
        auth,
        headers: { cookie: cookieHeader(jar) }
      })

      expect(response.statusCode).toBe(200)
      expect(
        fetch.mock.calls.filter(
          ([input]) => input === `${uploaderBaseUrl}${statusPath}`
        )
      ).toHaveLength(1)
    }
  )

  test.each([
    [
      'an empty no-JavaScript upload',
      {
        uploadId: 'returned-upload',
        returnId: 'return-1',
        status: 'initiated',
        statusUrl: `${uploaderBaseUrl}/status/returned-upload`,
        startedAt: new Date().toISOString()
      },
      (journeyId) => `${url}?draftId=${journeyId}&returnId=return-1`
    ],
    [
      'a failed saved-file removal',
      {
        uploadId: 'saved-upload',
        status: 'ready',
        saved: true,
        files: [{ ...catchCertificate, status: 'accepted' }],
        pendingRemovalFileIds: [catchCertificate.fileId]
      },
      () => url
    ]
  ])(
    'keeps the outcome of %s when uploads are also unavailable',
    async (outcome, record, pageUrl) => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await server.app.supportingDocumentUploads.set(journeyId, [record])
      const defaultFetch = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) => {
        const path = String(input)
        if (path.endsWith('/initiate')) {
          throw new Error('Uploader unavailable')
        }
        if (init?.method === 'DELETE') {
          return new Response(null, { status: 503 })
        }
        if (path.includes('/status/')) {
          return Response.json({ uploadStatus: 'initiated' })
        }
        return defaultFetch(input, init)
      })

      const response = await server.inject({
        method: 'GET',
        url: pageUrl(journeyId),
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $ = load(response.payload)
      const banner = $('.govuk-notification-banner__heading')
        .toArray()
        .map((heading) => $(heading).text().trim())

      expect(banner).toContain(
        'Uploads are not available at the moment. Try again later.'
      )
      expect($('#supporting-document').attr('disabled')).toBeDefined()
      if (outcome === 'an empty no-JavaScript upload') {
        expect(response.statusCode).toBe(400)
        expectUploadPageWithError(
          response,
          'Select at least one document to upload'
        )
      } else {
        expect(response.statusCode).toBe(503)
        expect(banner).toContain(
          'We could not remove the document. Try again later.'
        )
        expect(
          $(`[data-file-key="saved-upload/${catchCertificate.fileId}"]`)
            .closest('tr')
            .find('form[data-upload-removal]')
        ).toHaveLength(1)
      }
    }
  )

  test('drops returned and checked batches that come back without files and asks for a file', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'returned-upload',
        returnId: 'return-1',
        status: 'initiated',
        statusUrl: `${uploaderBaseUrl}/status/returned-upload`,
        startedAt: new Date().toISOString()
      },
      {
        uploadId: 'pending-upload',
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/pending-upload`,
        startedAt: new Date().toISOString()
      }
    ])
    fetch.mockResolvedValueOnce(Response.json({ uploadStatus: 'initiated' }))

    const returned = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&returnId=return-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(returned.statusCode).toBe(400)
    expect(load(returned.payload)('.govuk-error-summary').text()).toContain(
      'Select at least one document to upload'
    )
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'pending-upload', status: 'pending' },
      { status: 'initiated' }
    ])

    fetch.mockResolvedValueOnce(Response.json({ uploadStatus: 'initiated' }))
    const checked = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&check=1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(checked.statusCode).toBe(400)
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'upload-1', status: 'initiated' },
      { uploadId: 'upload-2', status: 'initiated' }
    ])
  })

  test('keeps a slow scan Uploading past 10 minutes and attaches it when it passes', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const startedAt = new Date(Date.now() - 11 * 60 * 1000).toISOString()
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'slow-upload',
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/slow-upload`,
        startedAt,
        uploadedAt: startedAt,
        files: [
          {
            ...catchCertificate,
            status: 'pending',
            uploadStartedAt: startedAt
          }
        ]
      }
    ])
    const get = () =>
      server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })

    const page = await get()
    expect(page.statusCode).toBe(200)
    expect(load(page.payload)('table tbody .govuk-tag').text().trim()).toBe(
      'Uploading'
    )

    const blocked = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: load(page.payload)('input[name="crumb"]').val(),
        journeyId
      }
    })
    expect(blocked.statusCode).toBe(400)

    fetch.mockResolvedValueOnce(
      Response.json({
        uploadStatus: 'ready',
        form: {
          uploadStartedAt: startedAt,
          file: { ...catchCertificate, fileStatus: 'complete' }
        }
      })
    )
    const polled = await server.inject({
      method: 'GET',
      url: `${url}/status/slow-upload`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(polled.result).toEqual({
      status: 'ready',
      fileStatuses: ['accepted']
    })
    expect(
      load((await get()).payload)('table tbody .govuk-tag')
        .text()
        .trim()
    ).toBe('Uploaded')
    expect(
      fetch.mock.calls.filter(([input]) =>
        String(input).endsWith('/document-uploads/slow-upload/document-sets')
      )
    ).toHaveLength(1)
  })

  test.each([
    'sequential',
    'concurrent',
    'reload after unavailable',
    'late return'
  ])('keeps separately registered sessions for %s tab loads', async (mode) => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const get = (path = url, headers = {}) =>
      server.inject({
        method: 'GET',
        url: path,
        auth,
        headers: { cookie: cookieHeader(jar), ...headers }
      })
    const action = (page) => load(page.payload)('form[enctype]').attr('action')
    const respond = fetch.getMockImplementation()
    const sessions = new Map()
    const registrations = new Set()
    const attached = []
    let failInitiation = mode === 'reload after unavailable'
    let finishTransfer
    let startTransfer
    const transferStarted = new Promise((resolve) => {
      startTransfer = resolve
    })
    const transferHeld = new Promise((resolve) => {
      finishTransfer = resolve
    })
    let release
    const bothInitiated = new Promise((resolve) => {
      release = resolve
    })
    fetch.mockImplementation(async (input, init) => {
      const { pathname } = new URL(input)
      if (pathname.endsWith('/initiate')) {
        if (failInitiation) {
          failInitiation = false
          return new Response(null, { status: 503 })
        }
        const uploadId = `tab-${sessions.size + 1}`
        sessions.set(uploadId, {
          redirect: JSON.parse(init.body).redirect,
          consumed: false
        })
        if (sessions.size === 2) {
          release()
        }
        if (mode === 'concurrent') {
          await bothInitiated
        }
        return Response.json({
          uploadId,
          uploadUrl: `${uploaderBaseUrl}/upload-and-scan/${uploadId}`,
          statusUrl: `${uploaderBaseUrl}/status/${uploadId}`
        })
      }
      if (pathname === `/notifications/${journeyId}/document-uploads`) {
        registrations.add(JSON.parse(init.body).uploadId)
      }
      const [operation, uploadId] = pathname.slice(1).split('/')
      if (operation === 'upload-and-scan') {
        const session = sessions.get(uploadId)
        if (session.consumed) {
          return new Response(null, { status: 422 })
        }
        session.consumed = true
        if (mode === 'late return' && uploadId === 'tab-1') {
          startTransfer()
          await transferHeld
        }
        return new Response(null, {
          status: 303,
          headers: { location: session.redirect }
        })
      }
      if (operation === 'status') {
        if (
          !sessions.get(uploadId).consumed ||
          (mode === 'late return' && uploadId === 'tab-1' && !second)
        ) {
          return Response.json({ uploadStatus: 'initiated' })
        }
        return Response.json({
          uploadStatus: 'ready',
          form: { file: { ...catchCertificate, fileStatus: 'complete' } }
        })
      }
      if (pathname.endsWith('/document-sets')) {
        if (!registrations.has(uploadId) || !sessions.get(uploadId)?.consumed) {
          return new Response(null, { status: 404 })
        }
        attached.push(uploadId)
        return new Response(null, { status: 201 })
      }
      return respond(input, init)
    })

    let first
    let second
    let submission
    if (mode === 'concurrent') {
      ;[first, second] = await Promise.all([get(), get()])
    } else if (mode === 'late return') {
      first = await get()
      receiveCookies(jar, first)
      const store = server.app.supportingDocumentUploads
      const [batch] = await store.get(journeyId)
      let now = Date.parse(batch.startedAt) + 10 * 60 * 1000 - 1
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
      try {
        submission = fetch(action(first), { method: 'POST' })
        await transferStarted
        now += 2
        second = await get()
        expect(second.statusCode).toBe(200)
      } finally {
        finishTransfer()
        clock.mockRestore()
      }
    } else {
      const unavailable =
        mode === 'reload after unavailable' ? await get() : null
      if (unavailable) {
        receiveCookies(jar, unavailable)
        expect(
          load(unavailable.payload)('#supporting-document').attr('disabled')
        ).toBeDefined()
      }
      first = await get()
      receiveCookies(jar, first)
      second = await get()
    }

    const ids = [action(first), action(second)].map((value) =>
      value.split('/').at(-1)
    )
    const store = server.app.supportingDocumentUploads
    if (mode === 'concurrent') {
      expect(new Set(ids).size).toBe(2)
      expect(registrations).toEqual(new Set(ids))
      expect(
        (await store.get(journeyId)).map(({ uploadId }) => uploadId).sort()
      ).toEqual(ids.toSorted())
      expect(action(await get(url, { 'x-upload-picker': ids[0] }))).toBe(
        action(first)
      )
      expect(
        action(await get(url, { 'x-upload-results-only': '1' }))
      ).toBeUndefined()
      expect(registrations).toEqual(new Set(ids))
    }

    for (const page of [first, second]) {
      const submitted = await (page === first && submission
        ? submission
        : fetch(action(page), { method: 'POST' }))
      expect(submitted.status).toBe(303)
      const returned = await get(submitted.headers.get('location'))
      expect(returned.statusCode).toBe(200)
    }
    expect(new Set(ids).size).toBe(2)
    expect(attached).toEqual(ids)
    expect(
      (await store.get(journeyId))
        .filter(({ saved }) => saved)
        .map(({ uploadId }) => uploadId)
        .sort()
    ).toEqual(ids.toSorted())
  })

  test.each([
    [404, false],
    [503, true]
  ])('keeps an old unused picker after status %i: %s', async (status, kept) => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const store = server.app.supportingDocumentUploads
    await store.set(journeyId, [
      {
        uploadId: 'unused',
        status: 'initiated',
        statusUrl: `${uploaderBaseUrl}/status/unused`,
        startedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString()
      }
    ])
    fetch.mockResolvedValueOnce(new Response(null, { status }))
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(page.statusCode).toBe(200)
    expect(load(page.payload)('table tbody tr')).toHaveLength(0)
    expect(
      (await store.get(journeyId)).map(({ uploadId }) => uploadId)
    ).toEqual(kept ? ['unused', 'upload-1'] : ['upload-1'])
  })

  test('retains a returned upload as pending when its status check fails', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'returned-upload',
        returnId: 'return-1',
        status: 'initiated',
        statusUrl: `${uploaderBaseUrl}/status/returned-upload`,
        startedAt: new Date().toISOString()
      }
    ])
    fetch.mockRejectedValueOnce(new Error('Uploader unavailable'))

    const response = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&returnId=return-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })

    expect(response.statusCode).toBe(200)
    expect(response.payload).toContain(
      'We could not check the upload status. Try again shortly.'
    )
    // Polling refreshes again only when this failure clears.
    expect(
      load(response.payload)('[data-upload-status-id="returned-upload"]').attr(
        'data-status-failure'
      )
    ).toBe('true')
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'returned-upload', status: 'pending', statusFailure: true },
      { status: 'initiated' }
    ])
  })

  test('checks pending batches concurrently and retains a failed batch for retry', async () => {
    const jar = {}
    const journeyId = await startJourney(jar)
    await server.app.supportingDocumentUploads.set(
      journeyId,
      ['upload-1', 'upload-2', 'upload-3'].map((uploadId) => ({
        uploadId,
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/${uploadId}`,
        startedAt: new Date().toISOString()
      }))
    )
    const first = Promise.withResolvers()
    fetch
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(
        Response.json({
          uploadStatus: 'ready',
          form: { file: { ...invoice, fileStatus: 'complete' } }
        })
      )
      .mockRejectedValueOnce(new Error('Network unavailable'))

    const responsePromise = server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&check=1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    } finally {
      first.resolve(
        Response.json({
          uploadStatus: 'ready',
          form: { file: { ...catchCertificate, fileStatus: 'complete' } }
        })
      )
    }

    expect((await responsePromise).statusCode).toBe(200)
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      {
        uploadId: 'upload-1',
        status: 'ready',
        files: [{ fileId: catchCertificate.fileId, status: 'accepted' }]
      },
      {
        uploadId: 'upload-2',
        status: 'ready',
        files: [{ fileId: invoice.fileId, status: 'accepted' }]
      },
      { uploadId: 'upload-3', status: 'pending', statusFailure: true },
      { status: 'initiated' }
    ])
  })

  test('shows each file in one batch and updates the table after scanning', async () => {
    const jar = {}
    const journeyId = await startJourney(jar)
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const { redirect: uploaderReturn } = JSON.parse(initiateCall()[1].body)
    expect(uploaderReturn).toMatch(
      /^\/notification\/upload-documents\?draftId=[^&]+&returnId=[^&]+$/
    )
    const pending = {
      uploadStatus: 'pending',
      form: {
        uploadStartedAt: '2026-12-11T09:05:00.000Z',
        file: [
          { ...catchCertificate, fileStatus: 'pending' },
          { ...invoice, fileStatus: 'pending' }
        ]
      }
    }
    const nextUrl = `${uploaderBaseUrl}/upload-and-scan/next`
    fetch.mockResolvedValueOnce(Response.json(pending)).mockResolvedValueOnce(
      Response.json({
        uploadId: 'next',
        uploadUrl: nextUrl,
        statusUrl: '/uploads/next/poll?version=2'
      })
    )
    const checking = await server.inject({
      method: 'GET',
      url: uploaderReturn,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(checking.statusCode).toBe(200)
    expect(
      new URLSearchParams(uploaderReturn.split('?')[1]).get('draftId')
    ).toBe(journeyId)
    expect(fetch).toHaveBeenCalledWith(
      `${uploaderBaseUrl}${statusPath}`,
      expect.anything()
    )
    const $checking = load(checking.payload)
    const refreshUrl = $checking('[data-upload-progress]').attr(
      'data-upload-refresh-url'
    )
    expect(refreshUrl).toMatch(/^\S+\?visitId=[^&]+$/)
    expect($checking('table').attr('hidden')).toBeUndefined()
    const rows = $checking('table tbody tr').toArray()
    expect(rows.map((row) => $checking(row).find('th').text().trim())).toEqual([
      catchCertificate.filename,
      invoice.filename
    ])
    expect(
      rows.map((row) => $checking(row).find('td').first().text().trim())
    ).toEqual(['Uploading', 'Uploading'])
    expect(
      $checking('table tbody .govuk-tag')
        .toArray()
        .every((tag) => $checking(tag).hasClass('govuk-tag--purple'))
    ).toBe(true)
    expect(
      $checking('form[enctype="multipart/form-data"]').attr('action')
    ).toBe(nextUrl)
    expect($checking('button').text()).not.toContain('Check upload status')
    const $noScripts = load(checking.payload, { scriptingEnabled: false })
    const manual = $noScripts('noscript form')
    expect(manual.attr('method')).toBe('get')
    expect(manual.find('input[name="draftId"]').val()).toBe(journeyId)
    expect(manual.find('input[name="check"]').val()).toBe('1')
    expect(manual.find('button').text().trim()).toBe('Check upload status')

    fetch.mockResolvedValueOnce(
      Response.json({
        uploadStatus: 'pending',
        form: {
          file: [
            { ...catchCertificate, fileStatus: 'complete' },
            { ...invoice, fileStatus: 'pending' }
          ]
        }
      })
    )
    const partiallyScanned = await server.inject({
      method: 'GET',
      url: `${url}/status/upload-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(partiallyScanned.result).toEqual({
      status: 'pending',
      fileStatuses: ['accepted', 'pending']
    })
    const partialPage = await server.inject({
      method: 'GET',
      url: refreshUrl,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $partial = load(partialPage.payload)
    expect(
      $partial('table tbody tr')
        .toArray()
        .map((row) => $partial(row).find('.govuk-tag').text().trim())
    ).toEqual(['Uploading', 'Uploading'])
    expect(
      $partial('table tbody th')
        .toArray()
        .map((cell) => $partial(cell).attr('data-file-status'))
    ).toEqual(['Uploading', 'Uploading'])
    expect($partial('#uploaded-documents-count').text().trim()).toBe(
      '0 documents uploaded'
    )

    fetch.mockResolvedValueOnce(
      Response.json({
        uploadStatus: 'ready',
        form: {
          uploadStartedAt: '2026-12-11T09:05:00.000Z',
          file: [
            { ...catchCertificate, fileStatus: 'complete' },
            {
              ...invoice,
              fileStatus: 'rejected',
              errorMessage: 'The file is empty'
            }
          ]
        },
        numberOfRejectedFiles: 1
      })
    )
    const polled = await server.inject({
      method: 'GET',
      url: `${url}/status/upload-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(polled.result).toEqual({
      status: 'ready',
      fileStatuses: ['accepted', 'rejected']
    })

    const completed = await server.inject({
      method: 'GET',
      url: refreshUrl,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $completed = load(completed.payload)
    const completedRows = $completed('table tbody tr')
    expect(completedRows).toHaveLength(2)
    expect(completedRows.first().text()).toContain('Uploaded')
    const failedRow = completedRows.last()
    const failedStatus = failedRow.find('td').first()
    expect(failedRow.find('th').text()).toBe(invoice.filename)
    expect(failedStatus.find('.govuk-tag--red').text().trim()).toBe('Failed')
    expect(failedStatus.find('p').text()).toBe('The file is empty')
    expect(failedRow.find('a')).toHaveLength(0)
    expect(failedRow.find('button').text().trim()).toBe(
      `Remove ${invoice.filename}`
    )
    expect(
      completedRows
        .toArray()
        .map((row) => $completed(row).find('td').eq(1).text().trim())
    ).toEqual(['11/12/2026 09:05', '11/12/2026 09:05'])
    expect($completed('noscript')).toHaveLength(0)
    expect(
      completedRows.toArray().map((row) => $completed(row).find('th').data())
    ).toEqual([
      { fileKey: 'upload-1/file-1', fileStatus: 'Uploaded' },
      {
        fileKey: 'upload-1/file-2',
        fileStatus: 'Failed',
        fileFailureReason: 'The file is empty'
      }
    ])
    const action = completedRows.first().find('td').last().find('form')
    expect(action.attr('action')).toBe(`${url}/remove/upload-1/file-1`)
    expect(action.find('button').attr('aria-label')).toBeUndefined()
    expect(action.find('button').text().trim()).toBe(
      `Remove ${catchCertificate.filename}`
    )
    expect(action.find('button .govuk-visually-hidden').text().trim()).toBe(
      catchCertificate.filename
    )

    await server.inject({
      method: 'GET',
      url: '/notification/commodity-details',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const revisited = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $revisited = load(revisited.payload)
    expect($revisited('tbody tr')).toHaveLength(1)
    expect($revisited('tbody th').text()).toBe(catchCertificate.filename)
    expect($revisited('tbody .govuk-tag--green').text().trim()).toBe('Uploaded')
    expect($revisited('tbody td').eq(1).text().trim()).toBe('11/12/2026 09:05')
    expect($revisited.text()).not.toContain(invoice.filename)
    const continued = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $revisited('input[name="crumb"]').first().val(),
        journeyId
      }
    })
    expect(continued.headers.location).toBe(
      '/notification/review-extracted-information'
    )
  })

  test.each([
    [
      'one attached document',
      [
        {
          uploadId: 'upload-1',
          status: 'ready',
          saved: true,
          uploadedAt: '2026-12-11T10:30:00.000Z',
          files: [
            {
              ...catchCertificate,
              status: 'accepted',
              uploadStartedAt: '2026-12-02T10:10:00.000Z'
            }
          ]
        }
      ],
      '1 document uploaded',
      ['02/12/2026 10:10']
    ],
    [
      'only attached, accepted documents',
      [
        {
          uploadId: 'upload-1',
          status: 'ready',
          saved: true,
          uploadedAt: '2026-07-02T09:30:00.000Z',
          files: [
            {
              ...catchCertificate,
              status: 'accepted',
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            },
            {
              ...invoice,
              status: 'accepted',
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            },
            {
              fileId: 'file-3',
              filename: 'empty.pdf',
              status: 'rejected',
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            }
          ]
        },
        {
          uploadId: 'upload-2',
          status: 'ready',
          uploadedAt: '2026-07-02T09:30:00.000Z',
          files: [
            {
              fileId: 'file-4',
              filename: 'unsaved.pdf',
              status: 'accepted',
              uploadStartedAt: '2026-07-02T09:20:00.000Z'
            }
          ]
        }
      ],
      '2 documents uploaded',
      ['02/07/2026 10:10', '02/07/2026 10:10', '02/07/2026 10:20']
    ]
  ])(
    'counts %s and shows UK upload times',
    async (_case, records, count, dates) => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await server.app.supportingDocumentUploads.set(journeyId, records)
      fetch.mockResolvedValue(new Response(null, { status: 500 }))

      const response = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $ = load(response.payload)

      expect($('#uploaded-documents-count').text().trim()).toBe(count)
      expect(
        $('table tbody tr')
          .toArray()
          .map((row) => $(row).find('td').eq(1).text().trim())
      ).toEqual(dates)
    }
  )

  test('opens a new selector with its own session on return', async () => {
    const jar = {}
    await startJourney(jar)
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    fetch.mockResolvedValueOnce(
      Response.json({ uploadStatus: 'ready', form: {} })
    )
    const uploadUrl = `${uploaderBaseUrl}/upload-and-scan/upload-2`
    const statusUrl = 'https://uploader.example.test/status/upload-2'
    fetch.mockClear()
    fetch.mockResolvedValueOnce(
      Response.json({ uploadId: 'upload-2', uploadUrl, statusUrl })
    )
    const returned = await server.inject({
      method: 'GET',
      url: `${url}?uploadId=upload-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(load(returned.payload)('form[enctype]').attr('action')).toBe(
      uploadUrl
    )
    expect(returned.payload).not.toContain(statusUrl)
  })

  test.each(['CDP initiation', 'backend registration'])(
    'does not expose or cache a new upload when %s fails',
    async (failure) => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const readyUploads = [
        {
          uploadId: 'ready-upload',
          status: 'ready',
          saved: true,
          files: [{ ...catchCertificate, status: 'accepted' }]
        }
      ]
      await server.app.supportingDocumentUploads.set(journeyId, readyUploads)
      if (failure === 'CDP initiation') {
        fetch.mockRejectedValueOnce(new Error('Uploader unavailable'))
      } else {
        fetch
          .mockResolvedValueOnce(Response.json(uploaderSession))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
      }

      const response = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })

      expect(response.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        response,
        'Uploads are not available at the moment. Try again later.'
      )
      expect(load(response.payload)('form[enctype]')).toHaveLength(0)
      expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
        readyUploads
      )
    }
  )

  test('returns lost when the status route has no matching upload', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const readyRecords = [
      {
        uploadId: 'ready-upload',
        status: 'ready',
        saved: true,
        files: [{ ...catchCertificate, status: 'accepted' }]
      },
      {
        ...uploaderSession,
        status: 'initiated',
        startedAt: new Date().toISOString()
      }
    ]
    await server.app.supportingDocumentUploads.set(journeyId, readyRecords)
    const checked = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&check=1`,
      auth,
      headers: { cookie: cookieHeader(jar), 'x-upload-picker': 'upload-1' }
    })
    expect(checked.statusCode).toBe(200)
    expect(fetch).not.toHaveBeenCalled()
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject(readyRecords)

    const response = await server.inject({
      method: 'GET',
      url: `${url}/status/missing-upload`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })

    expect(response.statusCode).toBe(404)
    expect(response.result).toEqual({ status: 'lost' })
    expect(fetch).not.toHaveBeenCalled()
  })

  test('returns lost for a status check after the cached uploads have expired', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    fetch.mockClear()

    const response = await server.inject({
      method: 'GET',
      url: `${url}/status/upload-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })

    expect(response.statusCode).toBe(404)
    expect(response.result).toEqual({ status: 'lost' })
    expect(fetch).not.toHaveBeenCalled()
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toBeNull()
  })

  test('passes the request trace ID to the notification backend', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    fetch.mockClear()

    const response = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar), 'x-cdp-request-id': 'trace-123' }
    })

    expect(response.statusCode).toBe(200)
    const backendCalls = fetch.mock.calls
      .filter(([input]) =>
        new URL(input).pathname.startsWith(`/notifications/${journeyId}/`)
      )
      .map(([input, init]) => [
        new URL(input).pathname,
        init.headers['x-cdp-request-id']
      ])
    expect(backendCalls).toEqual([
      [`/notifications/${journeyId}/documents`, 'trace-123'],
      [`/notifications/${journeyId}/document-uploads`, 'trace-123']
    ])
  })

  test('reports status-check failures and marks uploads lost when missing upstream', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'failed-status',
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/failed-status`,
        startedAt: new Date().toISOString()
      },
      {
        uploadId: 'lost-upstream',
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/lost-upstream`,
        startedAt: new Date().toISOString()
      }
    ])
    fetch
      .mockRejectedValueOnce(new Error('Uploader unavailable'))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))

    const failure = await server.inject({
      method: 'GET',
      url: `${url}/status/failed-status`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const lost = await server.inject({
      method: 'GET',
      url: `${url}/status/lost-upstream`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })

    expect(failure.statusCode).toBe(503)
    expect(failure.result).toEqual({ status: 'pending', statusFailure: true })
    expect(lost.statusCode).toBe(200)
    expect(lost.result).toEqual({ status: 'lost', fileStatuses: [] })
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'failed-status', status: 'pending', statusFailure: true },
      { uploadId: 'lost-upstream', status: 'lost' }
    ])

    const alreadyLost = await server.inject({
      method: 'GET',
      url: `${url}/status/lost-upstream`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(alreadyLost.statusCode).toBe(200)
    expect(alreadyLost.result).toEqual({ status: 'lost', fileStatuses: [] })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  test('rejects save when no accepted file has been uploaded', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const $ = load(page.payload)

    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $('form input[name="crumb"]').val(),
        journeyId
      }
    })

    const message =
      'Upload at least one document successfully before continuing'
    expect(response.statusCode).toBe(400)
    expectUploadPageWithError(response, message)
    expectFileSelectorError(response, message)
  })

  test('links the error to the upload section heading when saving while uploads are unavailable', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const defaultFetch = fetch.getMockImplementation()
    fetch.mockImplementation((input, init) =>
      String(input).endsWith('/initiate')
        ? Promise.reject(new Error('Uploader unavailable'))
        : defaultFetch(input, init)
    )
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)

    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: load(page.payload)('form input[name="crumb"]').val(),
        journeyId
      }
    })
    const message =
      'Upload at least one document successfully before continuing'
    expect(response.statusCode).toBe(400)
    expectUploadPageWithError(response, message)
    const $ = load(response.payload)
    // A disabled control cannot take focus, so the link goes to the section heading instead.
    expect($('#upload-errors .govuk-error-summary__list a').attr('href')).toBe(
      '#documents-to-upload'
    )
    expect($('#documents-to-upload').attr('tabindex')).toBe('-1')
    expect($('#supporting-document-error').text().trim()).toBe(
      `Error: ${message}`
    )
    expect($('#supporting-document').attr('disabled')).toBeDefined()
    expect($('.govuk-notification-banner__heading').text().trim()).toBe(
      'Uploads are not available at the moment. Try again later.'
    )
    // The error summary takes focus on load, so the banner must not take it too.
    expect($('#upload-errors .govuk-error-summary').attr('data-module')).toBe(
      'govuk-error-summary'
    )
    expect(
      $('.govuk-notification-banner').attr('data-disable-auto-focus')
    ).toBe('true')
  })

  test('redirects uploads and save before commodity details are saved', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    notificationsClient.find.mockResolvedValue({
      id: journeyId,
      reference: 'GBN-FIS-26-AXN04',
      status: 'DRAFT',
      organisationId: auth.credentials.organisationId,
      notification: { transport: { mode: 'ROAD_VEHICLE' } }
    })
    const transport = await server.inject({
      method: 'GET',
      url: '/notification/transport-details',
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, transport)
    const $transport = load(transport.payload)
    const uploadPage = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, uploadPage)
    const status = await server.inject({
      method: 'GET',
      url: `${url}/status/missing-upload`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, status)
    const remove = await server.inject({
      method: 'POST',
      url: `${url}/remove/missing-upload`,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $transport('form input[name="crumb"]').val(),
        journeyId
      }
    })
    receiveCookies(jar, remove)
    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $transport('form input[name="crumb"]').val(),
        journeyId
      }
    })

    expect(uploadPage.statusCode).toBe(303)
    expect(uploadPage.headers.location).toBe('/notification/commodity-details')
    expect(status.statusCode).toBe(303)
    expect(status.headers.location).toBe('/notification/commodity-details')
    expect(remove.statusCode).toBe(303)
    expect(remove.headers.location).toBe('/notification/commodity-details')
    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe('/notification/commodity-details')
    expect(fetch).not.toHaveBeenCalled()
  })

  test('rejects save while an upload is pending', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'upload-1',
        status: 'pending',
        startedAt: new Date().toISOString()
      }
    ])
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const $ = load(page.payload)
    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $('form input[name="crumb"]').val(),
        journeyId
      }
    })

    const message = 'Wait for all files to finish uploading before continuing'
    expect(response.statusCode).toBe(400)
    expectUploadPageWithError(response, message)
    expectFileSelectorError(response, message)
    expect(load(response.payload)('#supporting-documents-error')).toHaveLength(
      0
    )
  })

  test('removes only the requested file from an uploaded batch', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'upload-1',
        status: 'ready',
        files: [
          { ...catchCertificate, status: 'accepted' },
          { ...invoice, status: 'accepted' }
        ]
      }
    ])
    fetch
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(
        Response.json({ ...uploaderSession, uploadId: 'upload-2' })
      )
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const $ = load(page.payload)
    fetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
    const response = await server.inject({
      method: 'POST',
      url: '/notification/upload-documents/remove/upload-1/file-1',
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $('form input[name="crumb"]').val(),
        journeyId
      }
    })

    expect(response.statusCode).toBe(303)
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual([
      {
        uploadId: 'upload-1',
        status: 'ready',
        saved: true,
        files: [{ ...invoice, status: 'accepted' }]
      },
      expect.objectContaining({ uploadId: 'upload-2', status: 'initiated' })
    ])
  })

  test('removes the last file or discards a batch without altering pending files', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'ready-upload',
        status: 'ready',
        files: [{ ...catchCertificate, status: 'accepted' }]
      },
      {
        uploadId: 'pending-upload',
        status: 'pending',
        files: []
      }
    ])
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const crumb = load(page.payload)('form input[name="crumb"]').val()
    const remove = (path) =>
      server.inject({
        method: 'POST',
        url: `${url}/remove/${path}`,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { crumb, journeyId }
      })

    await remove('pending-upload/file-2')
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'ready-upload', status: 'ready' },
      { uploadId: 'pending-upload', status: 'pending' },
      { status: 'initiated' }
    ])

    await remove('ready-upload/file-1')
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual([
      {
        uploadId: 'pending-upload',
        status: 'pending',
        files: [],
        removedFileIds: ['file-2']
      },
      expect.objectContaining({ status: 'initiated' })
    ])

    await remove('pending-upload')
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([{ status: 'initiated' }])
  })

  test('keeps a batch discarded while its status is being checked out of the page', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const pendingForm = {
      file: [
        { ...catchCertificate, fileStatus: 'pending' },
        { ...invoice, fileStatus: 'pending' }
      ]
    }
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'upload-1',
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/upload-1`,
        startedAt: new Date().toISOString(),
        files: [catchCertificate, invoice].map((file) => ({
          ...file,
          status: 'pending'
        }))
      }
    ])
    nextUpload = 2
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const crumb = load(page.payload)('form input[name="crumb"]').val()
    const statusResult = Promise.withResolvers()
    fetch.mockClear()
    fetch.mockReturnValueOnce(statusResult.promise)

    const checking = server.inject({
      method: 'GET',
      url: `${url}/status/upload-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      const removed = await server.inject({
        method: 'POST',
        url: `${url}/remove/upload-1`,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { crumb, journeyId }
      })
      expect(removed.statusCode).toBe(303)
    } finally {
      statusResult.resolve(
        Response.json({ uploadStatus: 'pending', form: pendingForm })
      )
    }

    const result = await checking
    expect(result.statusCode).toBe(200)
    expect(result.result).toEqual({ status: 'pending', fileStatuses: [] })
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'upload-1', removedFileIds: ['file-1', 'file-2'] },
      { uploadId: 'upload-2', status: 'initiated' }
    ])
  })

  test.each(['', '/remove/upload-1/file-1', '/remove/upload-1'])(
    'redirects a stale upload form (%s) to Supporting documents without acting',
    async (action) => {
      const jar = {}
      const oldJourneyId = await saveTransportAndCommodity(jar)
      const page = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      receiveCookies(jar, page)
      const crumb = load(page.payload)('form input[name="crumb"]').val()
      const journeyId = await saveTransportAndCommodity(jar)
      const store = server.app.supportingDocumentUploads
      const records = [
        {
          uploadId: 'upload-1',
          status: 'pending',
          files: [{ fileId: 'file-1', filename: 'catch.pdf' }]
        }
      ]
      await store.set(journeyId, records)
      fetch.mockClear()

      const response = await server.inject({
        method: 'POST',
        url: `${url}${action}`,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { crumb, journeyId: oldJourneyId }
      })

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(url)
      expect(fetch).not.toHaveBeenCalled()
      expect(await store.get(journeyId)).toEqual(records)
    }
  )

  describe('attaching on CDP ready', () => {
    const documentSetsUrl = (uploadId) =>
      new URL(
        `/document-uploads/${uploadId}/document-sets`,
        config.get('notificationApiUrl')
      ).toString()
    const documentSetCalls = () =>
      fetch.mock.calls.filter(([input]) =>
        String(input).includes('/document-sets')
      )
    function mockSetResponses(...statuses) {
      const respond = fetch.getMockImplementation()
      fetch.mockImplementation((input, init) =>
        String(input) === documentSetsUrl('upload-1')
          ? new Response(null, { status: statuses.shift() ?? 500 })
          : respond(input, init)
      )
    }
    const readyBatch = (uploadId = 'upload-1', extra = {}) => ({
      uploadId,
      status: 'ready',
      uploadedAt: '2026-12-11T10:10:00.000Z',
      files: [
        { ...catchCertificate, status: 'accepted', fileStatus: 'complete' }
      ],
      ...extra
    })

    async function openPage(jar, path = url, headers = {}) {
      const response = await server.inject({
        method: 'GET',
        url: path,
        auth,
        headers: { cookie: cookieHeader(jar), ...headers }
      })
      receiveCookies(jar, response)
      const $ = load(response.payload)
      return {
        response,
        $,
        statuses: () =>
          $('table tbody tr')
            .toArray()
            .map((row) =>
              $(row).find('td').first().find('.govuk-tag').text().trim()
            ),
        count: () => $('#uploaded-documents-count').text().trim(),
        error: () => $('.govuk-error-summary__list').text().trim(),
        serviceError: () =>
          $('.govuk-notification-banner__heading').text().trim(),
        crumb: $('form input[name="crumb"]').val(),
        visitId: $('form input[name="visitId"]').val()
      }
    }

    async function saveAndContinue(jar, journeyId, crumb, visitId) {
      return server.inject({
        method: 'POST',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { crumb, journeyId, visitId }
      })
    }

    // Failed files belong to the visit that uploaded them, so seed them into a started visit.
    async function seedInVisit(records) {
      const { jar, journeyId } = await seed([])
      const first = await openPage(jar)
      const visitId = new URL(
        first.$('[data-upload-progress]').attr('data-upload-refresh-url'),
        'http://localhost'
      ).searchParams.get('visitId')
      nextUpload = 100
      await server.app.supportingDocumentUploads.set(
        journeyId,
        records.map((record) => ({ ...record, visitId }))
      )
      fetch.mockClear()
      const open = () => openPage(jar, `${url}?visitId=${visitId}`)
      return { jar, journeyId, visitId, open }
    }

    async function seed(records) {
      const jar = {}
      nextUpload = records.length + 1
      const journeyId = await saveTransportAndCommodity(jar)
      await server.app.supportingDocumentUploads.set(journeyId, records)
      fetch.mockClear()
      return { jar, journeyId }
    }

    test('attaches a mixed batch but blocks continuing until the rejected file is removed', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await openPage(jar)
      const accepted = {
        ...catchCertificate,
        contentType: 'application/pdf',
        fileStatus: 'complete',
        contentLength: 123,
        checksumSha256: 'checksum',
        s3Key: 'notifications/upload-1/file-1',
        s3Bucket: 'test-bucket'
      }
      const rejected = {
        ...invoice,
        filename: 'empty.pdf',
        fileStatus: 'rejected',
        errorCode: 'EMPTY',
        errorParams: { empty: true },
        errorMessage: 'The file is empty'
      }
      fetch.mockClear()
      fetch
        .mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: { file: [accepted, rejected] }
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 201 }))

      const page = await openPage(jar, `${url}?uploadId=upload-1`)

      const [[setUrl, setRequest]] = documentSetCalls()
      expect(setUrl.toString()).toBe(documentSetsUrl('upload-1'))
      expect(setRequest.method).toBe('POST')
      expect(JSON.parse(setRequest.body)).toEqual({
        organisationId: auth.credentials.organisationId,
        uploadStatus: 'ready',
        files: [accepted, { ...rejected, errorParams: undefined }]
      })
      // A missing field (rather than a submitted empty field) has no known time.
      expect(setRequest.body).not.toContain('uploadStartedAt')
      expect(setRequest.body).not.toContain('removed')
      expect(page.statuses()).toEqual(['Uploaded', 'Failed'])
      expect(loggedRejections).toEqual([
        {
          level: 'info',
          fields: {
            event: {
              action: 'supporting-document-rejected',
              category: 'file',
              kind: 'event',
              outcome: 'failure',
              reason: 'EMPTY'
            },
            error: { code: 'EMPTY', message: rejected.errorMessage },
            user: { id: auth.credentials.userId },
            'cdp-uploader': { uploadId: 'upload-1', fileId: rejected.fileId }
          },
          message: `Supporting document empty.pdf rejected for organisation ${auth.credentials.organisationId}`
        }
      ])
      expect(audit).not.toHaveBeenCalled()
      expect(page.$('table tbody .govuk-tag').first().attr('class')).toContain(
        'govuk-tag--green'
      )
      expect(page.count()).toBe('1 document uploaded')

      fetch.mockClear()
      const blocked = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )
      expect(blocked.statusCode).toBe(400)
      expectFailedFileError(
        blocked,
        `remove-upload-1-${rejected.fileId}`,
        'Remove empty.pdf'
      )
      const errorPage = load(blocked.payload)
      expect(errorPage('[data-file-status="Failed"]').text().trim()).toBe(
        rejected.filename
      )
      expect(callsBesidesPicker()).toEqual(['GET'])
      fetch.mockClear()

      const removal = await remove(
        jar,
        journeyId,
        page.crumb,
        'upload-1/file-2'
      )
      expect(removal.statusCode).toBe(303)
      // The rejection stays recorded; a failed file is only cleared from this visit's table.
      expect(fetch).not.toHaveBeenCalled()

      const afterRemoval = await openPage(jar, removal.headers.location)
      expect(afterRemoval.statuses()).toEqual(['Uploaded'])
      expect(afterRemoval.$('tbody th').text().trim()).toBe(
        catchCertificate.filename
      )
      const response = await saveAndContinue(
        jar,
        journeyId,
        afterRemoval.crumb,
        afterRemoval.visitId
      )
      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(
        '/notification/review-extracted-information'
      )
    })

    test('saves a rejection-only batch and keeps its rejection record when the file is removed', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await openPage(jar)
      const rejected = {
        fileId: '9020ed91-f6f6-4f0f-8132-f24afb751aeb',
        filename: 'empty.pdf',
        fileStatus: 'rejected',
        errorCode: 'FILE_EMPTY',
        errorMessage: 'The selected file is empty'
      }
      fetch.mockClear()
      fetch
        .mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: { file: [rejected] }
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 201 }))

      const page = await openPage(jar, `${url}?uploadId=upload-1`)
      expect(page.count()).toBe('0 documents uploaded')
      const action = page
        .$('[data-file-status="Failed"]')
        .closest('tr')
        .find('form')
        .attr('action')
      expect(action).toBe(`${url}/remove/upload-1/${rejected.fileId}`)

      const setCalls = documentSetCalls()
      fetch.mockClear()
      const response = await remove(
        jar,
        journeyId,
        page.crumb,
        action.slice(`${url}/remove/`.length)
      )

      expect(response.statusCode).toBe(303)
      expect(documentSetCalls()).toEqual([])
      expect(setCalls).toHaveLength(1)
      const [[setUrl, setRequest]] = setCalls
      expect(setUrl.toString()).toBe(documentSetsUrl('upload-1'))
      expect(setRequest.method).toBe('POST')
      expect(JSON.parse(setRequest.body)).toEqual({
        organisationId: auth.credentials.organisationId,
        uploadStatus: 'ready',
        files: [rejected]
      })
      const afterRemoval = await openPage(jar, response.headers.location)
      expect(afterRemoval.$('tbody th').text()).not.toContain(rejected.filename)

      // Page loads and Continue settle saved removals, but a cleared rejection was never attached.
      await saveAndContinue(
        jar,
        journeyId,
        afterRemoval.crumb,
        afterRemoval.visitId
      )
      expect(
        fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE')
      ).toEqual([])
    })

    test('records an already removed rejection without blocking Continue', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-1', { saved: true }),
        readyBatch('upload-2', {
          files: [{ ...invoice, status: 'rejected' }],
          removedFileIds: [invoice.fileId]
        })
      ])
      fetch.mockResolvedValueOnce(new Response(null, { status: 201 }))
      const page = await openPage(jar)

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )
      expect(response.statusCode).toBe(303)
      const [[setUrl, setRequest]] = documentSetCalls()
      expect(setUrl.toString()).toBe(documentSetsUrl('upload-2'))
      // A cleared failed file keeps its rejection record instead of being marked removed.
      expect(JSON.parse(setRequest.body).files).toEqual([
        { ...invoice, fileStatus: 'rejected' }
      ])
    })

    test.each([
      [
        'allows Continue with a pending rejected-file removal',
        true,
        true,
        null
      ],
      [
        'requires an attached file despite a pending rejected-file removal',
        true,
        false,
        'Upload at least one document successfully before continuing'
      ],
      [
        'blocks Continue for a rejection not pending removal',
        false,
        true,
        'Remove or replace each failed file before continuing'
      ]
    ])('%s', async (_label, pendingRemoval, hasAttached, message) => {
      const batch = readyBatch()
      const { jar, journeyId, open } = await seedInVisit([
        {
          ...batch,
          saved: true,
          files: [
            ...(hasAttached ? batch.files : []),
            { ...invoice, status: 'rejected' }
          ],
          ...(pendingRemoval && { pendingRemovalFileIds: [invoice.fileId] })
        }
      ])
      if (pendingRemoval) {
        fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
      }
      const page = await open()
      // A failed DELETE shows the file again so it can be removed once more.
      expect(page.statuses()).toContain('Failed')
      fetch.mockClear()

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      // Continue first retries the unconfirmed removal.
      expect(callsBesidesPicker()).toEqual(
        pendingRemoval ? ['DELETE', 'GET'] : ['GET']
      )
      if (message) {
        expect(response.statusCode).toBe(400)
        expectUploadPageWithError(response, message)
        if (!pendingRemoval) {
          expectFailedFileError(
            response,
            `remove-upload-1-${invoice.fileId}`,
            `Remove ${invoice.filename}`
          )
        }
      } else {
        expect(response.statusCode).toBe(303)
        expect(response.headers.location).toBe(
          '/notification/review-extracted-information'
        )
      }
    })

    test('shows an upload that CDP no longer has as Failed with the could-not-be-uploaded reason', async () => {
      const { jar, open } = await seedInVisit([
        readyBatch('upload-1', { saved: true }),
        {
          uploadId: 'upload-2',
          status: 'pending',
          statusUrl: `${uploaderBaseUrl}/status/upload-2`,
          startedAt: new Date().toISOString()
        }
      ])
      // Polling announces a change by matching each row's file key before and after.
      const row = (page) => page.$('tbody [data-file-key="upload-2/0"]')
      const uploading = await open()
      expect(row(uploading).attr('data-file-status')).toBe('Uploading')

      fetch.mockResolvedValueOnce(new Response(null, { status: 404 }))
      const polled = await server.inject({
        method: 'GET',
        url: `${url}/status/upload-2`,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      expect(polled.result).toEqual({ status: 'lost', fileStatuses: [] })

      const page = await open()
      const reason = 'The selected file could not be uploaded – try again'
      expect(page.statuses()).toEqual(['Uploaded', 'Failed'])
      expect(row(page).attr('data-file-status')).toBe('Failed')
      expect(row(page).attr('data-file-failure-reason')).toBe(reason)
      expect(row(page).closest('tr').find('td').first().text()).toContain(
        reason
      )
      expect(row(page).closest('tr').find('a')).toHaveLength(0)
    })

    test('blocks Continue while a lost upload is listed as Failed', async () => {
      const { jar, journeyId, open } = await seedInVisit([
        readyBatch('upload-1', { saved: true }),
        { uploadId: 'upload-2', status: 'lost', files: [] }
      ])
      const page = await open()
      expect(page.statuses()).toEqual(['Uploaded', 'Failed'])

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(400)
      expectFailedFileError(
        response,
        'remove-upload-2',
        'Remove upload 2 (file details unavailable)'
      )
    })

    test('removes each file of a lost upload and then allows Continue', async () => {
      // The picker records its visit, so a lost upload is listed on that visit.
      const { jar, journeyId, open } = await seedInVisit([
        readyBatch('upload-1', { saved: true }),
        {
          uploadId: 'upload-2',
          status: 'lost',
          files: [
            { ...catchCertificate, fileId: 'lost-1', status: 'pending' },
            { ...invoice, fileId: 'lost-2', status: 'pending' }
          ]
        }
      ])
      const page = await open()
      expect(page.statuses()).toEqual(['Uploaded', 'Failed', 'Failed'])

      fetch.mockClear()
      const first = await remove(jar, journeyId, page.crumb, 'upload-2/lost-1')
      expect(first.statusCode).toBe(303)
      const afterFirst = await open()
      expect(afterFirst.statuses()).toEqual(['Uploaded', 'Failed'])
      expect(afterFirst.$('[data-file-status="Failed"]').text().trim()).toBe(
        invoice.filename
      )

      await remove(jar, journeyId, afterFirst.crumb, 'upload-2/lost-2')
      const afterBoth = await open()
      expect(afterBoth.statuses()).toEqual(['Uploaded'])
      // CDP no longer has the upload and no set was written, so nothing is deleted from the BE.
      expect(documentSetCalls()).toHaveLength(0)

      const response = await saveAndContinue(
        jar,
        journeyId,
        afterBoth.crumb,
        afterBoth.visitId
      )
      expect(response.statusCode).toBe(303)
    })

    test('records an all-rejected batch and raises one security event across pending and ready checks', async () => {
      const jar = {}
      await saveTransportAndCommodity(jar)
      await openPage(jar)
      fetch.mockClear()
      const defaultFetch = fetch.getMockImplementation()
      let uploadStatus = 'pending'
      fetch.mockImplementation((input, init) => {
        const path = String(input)
        if (path.endsWith(statusPath)) {
          return Response.json({
            uploadStatus,
            form: {
              uploadStartedAt: '2026-12-11T09:05:00.000Z',
              file: {
                ...catchCertificate,
                fileStatus: 'rejected',
                hasError: true,
                errorCode: 'FILE_VIRUS',
                errorMessage: 'The selected file contains a virus',
                s3Key: 'quarantine/rejected-file',
                s3Bucket: 'quarantine'
              }
            }
          })
        }
        if (path.endsWith('/document-sets')) {
          return new Response(null, { status: 201 })
        }
        return defaultFetch(input, init)
      })

      const page = await openPage(jar, `${url}?uploadId=upload-1`)
      expect(documentSetCalls()).toHaveLength(0)
      uploadStatus = 'ready'
      const polled = await server.inject({
        method: 'GET',
        url: `${url}/status/upload-1`,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      expect(polled.result).toEqual({
        status: 'ready',
        fileStatuses: ['rejected']
      })
      const reloaded = await openPage(jar, `${url}?uploadId=upload-1`)

      const safeMessage =
        'This file could not be uploaded. Try a different file, or contact us if this keeps happening'
      expect(page.count()).toBe('0 documents uploaded')
      expect(
        page.$('[data-upload-progress]').attr('data-returned-upload-id')
      ).toBe('upload-1')
      expect(
        reloaded.$('[data-upload-progress]').attr('data-returned-upload-id')
      ).toBeUndefined()
      expect(page.response.payload).not.toContain('quarantine')
      expect(page.response.payload).not.toContain(
        'The selected file contains a virus'
      )
      expect(page.$('tbody .govuk-tag--red').text().trim()).toBe('Failed')
      expect(
        page
          .$('tbody [data-file-failure-reason]')
          .attr('data-file-failure-reason')
      ).toBe(safeMessage)
      expect(documentSetCalls()).toHaveLength(1)
      const [[, setRequest]] = documentSetCalls()
      expect(JSON.parse(setRequest.body)).toEqual({
        organisationId: auth.credentials.organisationId,
        uploadStatus: 'ready',
        files: [
          {
            ...catchCertificate,
            fileStatus: 'rejected',
            errorCode: 'FILE_VIRUS',
            errorMessage: safeMessage,
            uploadStartedAt: '2026-12-11T09:05:00.000Z'
          }
        ]
      })
      // CDP keeps only allowed ECS fields, so the file name and organisation go in the message.
      expect(loggedRejections).toEqual([
        {
          level: 'warn',
          fields: {
            event: {
              action: 'supporting-document-rejected',
              category: 'malware',
              kind: 'alert',
              outcome: 'failure',
              reason: 'FILE_VIRUS'
            },
            error: { code: 'FILE_VIRUS', message: safeMessage },
            user: { id: auth.credentials.userId },
            'cdp-uploader': {
              uploadId: 'upload-1',
              fileId: catchCertificate.fileId
            }
          },
          message: `Supporting document ${catchCertificate.filename} rejected for organisation ${auth.credentials.organisationId}`
        }
      ])
      // CDP routes audit-level lines to its audit stream, which keeps the full security event.
      expect(audit).toHaveBeenCalledExactlyOnceWith(
        {
          event: {
            action: 'supporting-document-rejected',
            category: 'malware',
            kind: 'alert',
            outcome: 'failure',
            reason: 'FILE_VIRUS'
          },
          user: { id: auth.credentials.userId },
          organization: { id: auth.credentials.organisationId },
          file: { name: catchCertificate.filename },
          'cdp-uploader': {
            uploadId: 'upload-1',
            fileId: catchCertificate.fileId
          }
        },
        'Supporting document rejected because CDP Uploader found a virus'
      )
    })

    test('attaches a batch once and does not send it again', async () => {
      const { jar } = await seed([readyBatch()])
      fetch.mockResolvedValue(new Response(null, { status: 201 }))

      await openPage(jar)
      const page = await openPage(jar)

      expect(documentSetCalls()).toHaveLength(1)
      expect(page.statuses()).toEqual(['Uploaded'])
      expect(page.$('[data-uploaded-documents]').attr('hidden')).toBeUndefined()
    })

    test.each([
      [
        'server error',
        () => Promise.resolve(new Response(null, { status: 500 }))
      ],
      ['redirect', () => Promise.resolve(new Response(null, { status: 302 }))],
      [
        'unexpected success status',
        () => Promise.resolve(new Response(null, { status: 204 }))
      ],
      ['network error', () => Promise.reject(new Error('Network unavailable'))]
    ])(
      'keeps a batch uploading after a %s and retries the same set on the next load',
      async (_label, fail) => {
        const { jar, journeyId } = await seed([readyBatch()])
        fetch.mockImplementationOnce(fail)

        const first = await openPage(jar)

        expect(first.statuses()).toEqual(['Uploading'])
        expect(first.count()).toBe('0 documents uploaded')
        expect(first.error()).toBe('')
        expect(first.$('[data-upload-status-id="upload-1"]')).toHaveLength(1)
        expect(
          JSON.parse(first.$('#upload-results').attr('data-known-uploads'))
        ).toContain('upload-1')
        const blocked = await saveAndContinue(
          jar,
          journeyId,
          first.crumb,
          first.visitId
        )
        expect(blocked.statusCode).toBe(400)

        mockSetResponses(200)
        const retried = await openPage(jar)

        const [firstAttempt, retry] = documentSetCalls()
        expect(retry[1].body).toBe(firstAttempt[1].body)
        expect(retried.statuses()).toEqual(['Uploaded'])
        expect(retried.count()).toBe('1 document uploaded')
      }
    )

    test('shows an error and blocks continuing when the retry also fails', async () => {
      const { jar, journeyId } = await seed([readyBatch()])
      mockSetResponses(503, 503, 503)
      await openPage(jar)

      const page = await openPage(jar)

      expect(page.statuses()).toEqual(['Uploading'])
      expect(page.serviceError()).toBe(
        'We could not save your supporting documents. Try again later.'
      )
      expect(page.$('[data-upload-status-id]')).toHaveLength(0)
      const blocked = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )
      expect(blocked.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        blocked,
        'We could not save your supporting documents. Try again later.'
      )
    })

    test('retries an exhausted set only when the importer continues', async () => {
      const { jar, journeyId } = await seed([readyBatch()])
      mockSetResponses(503, 503, 201)
      for (let attempt = 0; attempt < 2; attempt++) {
        await openPage(jar)
      }

      const page = await openPage(jar)
      expect(documentSetCalls()).toHaveLength(2)

      const result = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(result.statusCode).toBe(303)
      expect(result.headers.location).toBe(
        '/notification/review-extracted-information'
      )
      const calls = documentSetCalls()
      expect(calls).toHaveLength(3)
      expect(calls[2][1].body).toBe(calls[0][1].body)
    })

    test('blocks Continue after a conflict without retrying it', async () => {
      const { jar, journeyId } = await seed([readyBatch()])
      fetch.mockResolvedValueOnce(new Response(null, { status: 409 }))

      const first = await openPage(jar)
      const second = await openPage(jar)

      const blocked = await saveAndContinue(
        jar,
        journeyId,
        second.crumb,
        second.visitId
      )
      expect(blocked.statusCode).toBe(503)
      expect(documentSetCalls()).toHaveLength(1)
      expect(first.serviceError()).toBe(
        'We could not save your supporting documents. Try again later.'
      )
      expect(second.statuses()).toEqual(['Uploading'])
      expect(second.count()).toBe('0 documents uploaded')
    })

    test('attaches each batch independently when one fails', async () => {
      const { jar } = await seed([
        readyBatch('upload-1'),
        readyBatch('upload-2', {
          files: [{ ...invoice, status: 'accepted', fileStatus: 'complete' }]
        })
      ])
      fetch.mockImplementation(async (input) =>
        String(input).includes('upload-1')
          ? new Response(null, { status: 500 })
          : new Response(null, { status: 201 })
      )

      const page = await openPage(jar)

      expect(page.statuses()).toEqual(['Uploading', 'Uploaded'])
      expect(page.count()).toBe('1 document uploaded')
    })

    test.each([
      [201, { status: 'ready', fileStatuses: ['accepted'] }],
      [500, { status: 'attaching', fileStatuses: ['accepted'] }]
    ])(
      'attaches from the status check and reports %s',
      async (setStatus, expected) => {
        const { jar } = await seed([
          {
            uploadId: 'upload-1',
            status: 'pending',
            statusUrl: statusPath,
            startedAt: new Date().toISOString()
          }
        ])
        await openPage(jar)
        fetch.mockClear()
        fetch
          .mockResolvedValueOnce(
            Response.json({
              uploadStatus: 'ready',
              form: { file: { ...catchCertificate, fileStatus: 'complete' } }
            })
          )
          .mockResolvedValueOnce(new Response(null, { status: setStatus }))

        const polled = await server.inject({
          method: 'GET',
          url: `${url}/status/upload-1`,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })

        expect(documentSetCalls()).toHaveLength(1)
        expect(polled.result).toEqual(expected)
      }
    )

    test('dates each file from its selection time, sends it in the set write and reuses it on retry', async () => {
      const jar = {}
      await saveTransportAndCommodity(jar)
      await openPage(jar)
      fetch.mockClear()
      fetch
        .mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: {
              uploadStartedAt: '2026-07-02T09:10:00.000Z',
              file: [
                { ...catchCertificate, fileStatus: 'complete' },
                { ...invoice, fileStatus: 'complete' }
              ]
            }
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 500 }))

      const first = await openPage(jar, `${url}?uploadId=upload-1`)

      const dates = (page) =>
        page
          .$('table tbody tr')
          .toArray()
          .map((row) => page.$(row).find('td').eq(1).text().trim())
      expect(first.statuses()).toEqual(['Uploading', 'Uploading'])
      expect(dates(first)).toEqual(['02/07/2026 10:10', '02/07/2026 10:10'])
      expect(first.$('thead [data-sortable]')).toHaveLength(3)
      expect(
        first.$('tbody [data-timestamp]').first().attr('data-timestamp')
      ).toBe('2026-07-02T09:10:00.000Z')

      mockSetResponses(200)
      const retried = await openPage(jar)

      const [firstAttempt, retry] = documentSetCalls()
      expect(
        JSON.parse(firstAttempt[1].body).files.map(
          ({ fileId, uploadStartedAt }) => [fileId, uploadStartedAt]
        )
      ).toEqual([
        ['file-1', '2026-07-02T09:10:00.000Z'],
        ['file-2', '2026-07-02T09:10:00.000Z']
      ])
      expect(retry[1].body).toBe(firstAttempt[1].body)
      expect(retried.statuses()).toEqual(['Uploaded', 'Uploaded'])
      expect(dates(retried)).toEqual(['02/07/2026 10:10', '02/07/2026 10:10'])
    })

    const noScriptStatus = (uploadStatus, file = catchCertificate) =>
      Response.json({
        uploadStatus,
        form: {
          uploadStartedAt: '',
          file: {
            ...file,
            fileStatus: uploadStatus === 'ready' ? 'complete' : 'pending'
          }
        }
      })

    test('blocks Continue while an upload from another picker is scanning after a missed redirect', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-0', { saved: true })
      ])
      await openPage(jar)
      const page = await openPage(jar)
      const respond = fetch.getMockImplementation()
      fetch.mockImplementation((input, init) =>
        new URL(input).pathname === '/uploads/upload-2/poll'
          ? noScriptStatus('pending', invoice)
          : respond(input, init)
      )

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(400)
      expectUploadPageWithError(
        response,
        'Wait for all files to finish uploading before continuing'
      )
      expect(documentSetCalls()).toHaveLength(0)
    })

    test.each([
      ['attaches before continuing', 201, 303, null],
      [
        'blocks Continue after a failed attachment',
        500,
        400,
        'Wait for all files to finish uploading before continuing'
      ],
      [
        'blocks Continue after an attachment conflict',
        409,
        503,
        'We could not save your supporting documents. Try again later.'
      ]
    ])(
      '%s for a ready batch after a missed redirect',
      async (_label, attachStatus, expectedStatus, error) => {
        const { jar, journeyId } = await seed([
          readyBatch('upload-0', { saved: true })
        ])
        const page = await openPage(jar)
        const respond = fetch.getMockImplementation()
        fetch.mockImplementation((input, init) => {
          if (new URL(input).pathname === '/uploads/upload-2/poll') {
            return noScriptStatus('ready', invoice)
          }
          if (String(input) === documentSetsUrl('upload-2')) {
            return new Response(null, { status: attachStatus })
          }
          return respond(input, init)
        })

        const response = await saveAndContinue(
          jar,
          journeyId,
          page.crumb,
          page.visitId
        )

        expect(response.statusCode).toBe(expectedStatus)
        const calls = documentSetCalls()
        expect(calls).toHaveLength(1)
        const [[input, { body }]] = calls
        expect(String(input)).toBe(documentSetsUrl('upload-2'))
        expect(JSON.parse(body).files).toEqual([
          expect.objectContaining({
            fileId: invoice.fileId,
            fileStatus: 'complete'
          })
        ])
        if (expectedStatus === 503) {
          expectUploadPageWithServiceError(response, error)
        } else if (error) {
          expectUploadPageWithError(response, error)
        } else {
          expect(response.headers.location).toBe(
            '/notification/review-extracted-information'
          )
        }
      }
    )

    test('blocks Continue with an attached document until a missed redirect can be checked', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-0', { saved: true })
      ])
      const page = await openPage(jar)
      const respond = fetch.getMockImplementation()
      const check = vi
        .fn()
        .mockReturnValueOnce(new Response(null, { status: 503 }))
        .mockReturnValueOnce(noScriptStatus('ready', invoice))
      fetch.mockImplementation((input, init) => {
        if (new URL(input).pathname === '/uploads/upload-2/poll') {
          return check()
        }
        if (String(input) === documentSetsUrl('upload-2')) {
          return new Response(null, { status: 201 })
        }
        return respond(input, init)
      })

      const blocked = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(blocked.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        blocked,
        'We could not save your supporting documents. Try again later.'
      )
      expect(documentSetCalls()).toHaveLength(0)

      const continued = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(continued.statusCode).toBe(303)
      expect(continued.headers.location).toBe(
        '/notification/review-extracted-information'
      )
      expect(documentSetCalls().map(([input]) => String(input))).toEqual([
        documentSetsUrl('upload-2')
      ])
    })

    test('recovers the first attachment on Continue after a temporary status failure', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const page = await openPage(jar)
      mockSetResponses(201)
      const respond = fetch.getMockImplementation()
      const check = vi
        .fn()
        .mockReturnValueOnce(new Response(null, { status: 503 }))
        .mockReturnValueOnce(noScriptStatus('ready'))
      fetch.mockImplementation((input, init) =>
        String(input).endsWith(statusPath) ? check() : respond(input, init)
      )

      const blocked = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )
      expect(blocked.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        blocked,
        'We could not save your supporting documents. Try again later.'
      )
      expect(documentSetCalls()).toHaveLength(0)

      const continued = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )
      expect(continued.statusCode).toBe(303)
      expect(continued.headers.location).toBe(
        '/notification/review-extracted-information'
      )
      expect(documentSetCalls()).toHaveLength(1)
    })

    test.each(['pending', 'ready'])(
      'recovers a %s batch on reload after a missed redirect',
      async (status) => {
        const jar = {}
        const journeyId = await saveTransportAndCommodity(jar)
        await openPage(jar)
        mockSetResponses(201)
        const respond = fetch.getMockImplementation()
        const check = vi
          .fn(() => noScriptStatus('ready'))
          .mockReturnValueOnce(noScriptStatus(status))
        fetch.mockImplementation((input, init) => {
          if (String(input).endsWith(statusPath)) {
            return check()
          }
          return respond(input, init)
        })
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
          const observed = new Date(Date.now() + 60_000)
          vi.setSystemTime(observed)
          let page = await openPage(jar)
          expect(page.statuses()).toEqual([
            status === 'pending' ? 'Uploading' : 'Uploaded'
          ])
          expect(check).toHaveBeenCalledTimes(1)
          if (status === 'pending') {
            expect(page.$('[data-upload-status-id="upload-1"]')).toHaveLength(1)
            expect(documentSetCalls()).toHaveLength(0)
            vi.setSystemTime(new Date(observed.getTime() + 60_000))
            page = await openPage(jar, `${url}?draftId=${journeyId}&check=1`)
            expect(page.statuses()).toEqual(['Uploaded'])
          }
          await openPage(jar)
          expect(check).toHaveBeenCalledTimes(status === 'pending' ? 2 : 1)
          expect(documentSetCalls()).toHaveLength(1)
          expect(
            JSON.parse(documentSetCalls()[0][1].body).files[0].uploadStartedAt
          ).toBe(observed.toISOString())
          expect(
            await server.app.supportingDocumentUploads.get(journeyId)
          ).toContainEqual(
            expect.objectContaining({ uploadId: 'upload-1', saved: true })
          )
        } finally {
          vi.useRealTimers()
        }
      }
    )

    test('keeps a missed redirect hidden and retryable while initiated or unavailable', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await openPage(jar)
      const respond = fetch.getMockImplementation()
      const check = vi
        .fn()
        .mockReturnValueOnce(Response.json({ uploadStatus: 'initiated' }))
        .mockReturnValueOnce(new Response(null, { status: 503 }))
        .mockReturnValueOnce(noScriptStatus('pending'))
      fetch.mockImplementation((input, init) =>
        String(input).endsWith(statusPath) ? check() : respond(input, init)
      )
      await openPage(jar, url, { 'x-upload-results-only': '1' })
      await openPage(jar, url, { 'x-upload-picker': 'upload-1' })
      expect(check).not.toHaveBeenCalled()
      for (const calls of [1, 2]) {
        const page = await openPage(jar)
        expect(page.statuses()).toEqual([])
        expect(page.response.statusCode).toBe(200)
        expect(check).toHaveBeenCalledTimes(calls)
        expect(
          (await server.app.supportingDocumentUploads.get(journeyId))[0]
        ).toMatchObject({
          uploadId: 'upload-1',
          status: 'initiated'
        })
      }
      expect((await openPage(jar)).statuses()).toEqual(['Uploading'])
    })

    test('uses the first uploader return for an empty no-JavaScript time through polling and retry', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await openPage(jar)
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date('2026-07-02T09:10:30.000Z'))
        fetch.mockResolvedValueOnce(noScriptStatus('pending'))
        const first = await openPage(jar, `${url}?uploadId=upload-1`)
        expect(first.$('tbody [data-timestamp]').text().trim()).toBe(
          '02/07/2026 10:10'
        )
        vi.setSystemTime(new Date('2026-07-02T09:11:00.000Z'))
        fetch
          .mockResolvedValueOnce(noScriptStatus('ready'))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
        await openPage(jar, `${url}?draftId=${journeyId}&check=1`)
        mockSetResponses(200)
        const confirmed = await openPage(jar)
        const [firstWrite, retry] = documentSetCalls()
        expect(JSON.parse(firstWrite[1].body).files[0].uploadStartedAt).toBe(
          '2026-07-02T09:10:30.000Z'
        )
        expect(retry[1].body).toBe(firstWrite[1].body)
        expect(confirmed.statuses()).toEqual(['Uploaded'])
        expect(confirmed.$('tbody [data-timestamp]').text().trim()).toBe(
          '02/07/2026 10:10'
        )
      } finally {
        vi.useRealTimers()
      }
    })

    test.each([
      ['missing value', undefined],
      ['invalid value', 'not-a-date']
    ])(
      'leaves the date blank for a %s rather than substituting the return time',
      async (_label, uploadStartedAt) => {
        const jar = {}
        await saveTransportAndCommodity(jar)
        await openPage(jar)
        fetch.mockClear()
        fetch
          .mockResolvedValueOnce(
            Response.json({
              uploadStatus: 'ready',
              form: {
                ...(uploadStartedAt !== undefined && { uploadStartedAt }),
                file: { ...catchCertificate, fileStatus: 'complete' }
              }
            })
          )
          .mockResolvedValueOnce(new Response(null, { status: 201 }))

        const page = await openPage(jar, `${url}?uploadId=upload-1`)

        const row = page.$('table tbody tr')
        expect(page.statuses()).toEqual(['Uploaded'])
        expect(row.find('td').eq(1).text().trim()).toBe('')
        expect(row.text()).not.toMatch(/null|undefined|Invalid/)
      }
    )

    async function remove(jar, journeyId, crumb, path) {
      return server.inject({
        method: 'POST',
        url: `${url}/remove/${path}`,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { crumb, journeyId }
      })
    }

    test('keeps a document removed in another tab out of the results when initiating an upload', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-1', {
          saved: true,
          files: [catchCertificate, invoice].map((file) => ({
            ...file,
            status: 'accepted'
          }))
        })
      ])
      fetch.mockRejectedValueOnce(new Error('Automatic initiation failed'))
      const page = await openPage(jar)
      const defaultFetch = fetch.getMockImplementation()
      let removal
      fetch.mockImplementation(async (input, init) => {
        if (init.method === 'DELETE') {
          return new Response(null, { status: 204 })
        }
        if (new URL(input).pathname.endsWith('/document-uploads')) {
          removal = await remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        }
        return defaultFetch(input, init)
      })

      const initiated = await openPage(jar)

      expect(removal.statusCode).toBe(303)
      expect(initiated.response.statusCode).toBe(200)
      const updated = await openPage(jar)
      expect(updated.$('tbody th').text().trim()).toBe(invoice.filename)
      expect(updated.count()).toBe('1 document uploaded')
      expect(updated.$('form[enctype]').attr('action')).not.toBe(
        initiated.$('form[enctype]').attr('action')
      )
    })

    test('replays a committed set unchanged before deleting a file after a lost response', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-1', {
          files: [catchCertificate, invoice].map((file) => ({
            ...file,
            status: 'accepted',
            fileStatus: 'complete'
          }))
        })
      ])
      const defaultFetch = fetch.getMockImplementation()
      let committed
      fetch.mockImplementation(async (input, init) => {
        if (init.method === 'DELETE') return new Response(null, { status: 204 })
        if (!String(input).endsWith('/document-sets')) {
          return defaultFetch(input, init)
        }
        if (committed) {
          return new Response(null, {
            status: committed === init.body ? 200 : 409
          })
        }
        committed = init.body
        throw new Error('Connection lost after commit')
      })
      const first = await openPage(jar)
      expect(first.statuses()).toEqual(['Uploading', 'Uploading'])
      const removed = await remove(
        jar,
        journeyId,
        first.crumb,
        'upload-1/file-1'
      )
      expect(removed.statusCode).toBe(303)
      const page = await openPage(jar)
      const calls = documentSetCalls()
      expect(calls[1][0].pathname).toBe(calls[0][0].pathname)
      expect(page.error()).toBe('')
      expect(page.statuses()).toEqual(['Uploaded'])
      expect(page.$('tbody th').text().trim()).toBe(invoice.filename)
      expect(calls.map(([, init]) => init.method)).toEqual([
        'POST',
        'POST',
        'DELETE'
      ])
      expect(calls[1][1].body).toBe(committed)
      expect(calls[2][0].pathname).toBe(
        '/document-uploads/upload-1/document-sets/files/file-1'
      )
    })

    test('confirms the unchanged set on Remove after automatic retries are exhausted', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-1', {
          files: [catchCertificate, invoice].map((file) => ({
            ...file,
            status: 'accepted',
            fileStatus: 'complete'
          }))
        })
      ])
      const defaultFetch = fetch.getMockImplementation()
      let attempts = 0
      fetch.mockImplementation(async (input, init) => {
        if (init.method === 'DELETE') {
          return new Response(null, { status: 204 })
        }
        if (String(input).endsWith('/document-sets')) {
          attempts++
          return new Response(null, { status: attempts <= 2 ? 503 : 200 })
        }
        return defaultFetch(input, init)
      })

      await openPage(jar)
      await openPage(jar)
      const stopped = await openPage(jar)
      expect(documentSetCalls()).toHaveLength(2)
      expect(stopped.serviceError()).toBe(
        'We could not save your supporting documents. Try again later.'
      )

      const response = await remove(
        jar,
        journeyId,
        stopped.crumb,
        'upload-1/file-1'
      )

      expect(response.statusCode).toBe(303)
      const calls = documentSetCalls()
      expect(calls.map(([, init]) => init.method)).toEqual([
        'POST',
        'POST',
        'POST',
        'DELETE'
      ])
      expect(calls[1][1].body).toBe(calls[0][1].body)
      expect(calls[2][1].body).toBe(calls[0][1].body)
      expect(calls[3][0].pathname).toBe(
        '/document-uploads/upload-1/document-sets/files/file-1'
      )
      const page = await openPage(jar)
      expect(page.$('tbody th').text().trim()).toBe(invoice.filename)
      expect(page.count()).toBe('1 document uploaded')
    })

    test('retains the batch when the explicit confirmation fails after automatic retries', async () => {
      const { jar, journeyId } = await seed([readyBatch()])
      const defaultFetch = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) =>
        String(input).endsWith('/document-sets') && init.method === 'POST'
          ? new Response(null, { status: 503 })
          : defaultFetch(input, init)
      )
      await openPage(jar)
      const page = await openPage(jar)

      const response = await remove(
        jar,
        journeyId,
        page.crumb,
        'upload-1/file-1'
      )

      expect(response.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        response,
        'We could not save your supporting documents. Try again later.'
      )
      const calls = documentSetCalls()
      expect(calls.map(([, init]) => init.method)).toEqual([
        'POST',
        'POST',
        'POST'
      ])
      expect(calls[2][1].body).toBe(calls[0][1].body)
      expect(
        await server.app.supportingDocumentUploads.get(journeyId)
      ).toContainEqual(
        expect.objectContaining({
          uploadId: 'upload-1',
          attachFailures: 3,
          files: expect.arrayContaining([
            expect.objectContaining({ fileId: 'file-1' })
          ])
        })
      )
      await openPage(jar)
      expect(documentSetCalls()).toHaveLength(3)
    })

    test.each([
      ['automatic attachment', [409]],
      ['explicit confirmation', [503, 503, 409]]
    ])('blocks Remove after a conflict on %s', async (_label, statuses) => {
      const { jar, journeyId } = await seed([readyBatch()])
      const defaultFetch = fetch.getMockImplementation()
      let attempts = 0
      fetch.mockImplementation(async (input, init) =>
        String(input).endsWith('/document-sets') && init.method === 'POST'
          ? new Response(null, { status: statuses[attempts++] ?? 200 })
          : defaultFetch(input, init)
      )
      let page
      for (let i = 0; i < Math.min(statuses.length, 2); i++) {
        page = await openPage(jar)
      }

      const first = await remove(jar, journeyId, page.crumb, 'upload-1/file-1')
      const second = await remove(jar, journeyId, page.crumb, 'upload-1/file-1')

      for (const response of [first, second]) {
        expect(response.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          response,
          'We could not save your supporting documents. Try again later.'
        )
      }
      const calls = documentSetCalls()
      expect(calls.map(([, init]) => init.method)).toEqual(
        statuses.map(() => 'POST')
      )
      expect(calls.every(([, init]) => init.body === calls[0][1].body)).toBe(
        true
      )
      expect(
        await server.app.supportingDocumentUploads.get(journeyId)
      ).toContainEqual(
        expect.objectContaining({
          uploadId: 'upload-1',
          attachConflict: true,
          files: expect.arrayContaining([
            expect.objectContaining({ fileId: 'file-1' })
          ])
        })
      )
    })

    const pendingBatch = (files, extra = {}) => ({
      uploadId: 'upload-1',
      status: 'pending',
      statusUrl: statusPath,
      startedAt: new Date().toISOString(),
      files: files.map((file) => ({
        ...file,
        status: 'pending',
        uploadStartedAt: '2026-07-02T09:10:00.000Z'
      })),
      ...extra
    })

    test.each([
      [
        'FILE_VIRUS',
        'This file could not be uploaded. Try a different file, or contact us if this keeps happening'
      ],
      ['FILE_EMPTY', 'The selected file is empty'],
      ['FILE_TOO_LARGE', 'The selected file must be smaller than 10MB'],
      ['FILE_INVALID_TYPE', 'The selected file must be a PDF, JPEG or PNG'],
      [
        'FILE_UPLOAD_FAILED',
        'The selected file could not be uploaded – try again'
      ],
      ['FILE_DOWNLOAD_FAILED', 'The selected file could not be downloaded']
    ])(
      'shows the %s reason beneath Failed, with no link to the file',
      async (errorCode, reason) => {
        const jar = {}
        await saveTransportAndCommodity(jar)
        await openPage(jar)
        fetch.mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: {
              uploadStartedAt: '2026-12-11T09:05:00.000Z',
              file: {
                ...invoice,
                fileStatus: 'rejected',
                errorCode,
                errorMessage: 'Uploader diagnostic'
              }
            }
          })
        )

        const page = await openPage(jar, `${url}?uploadId=upload-1`)

        const row = page.$('tbody tr')
        expect(row.find('th').text().trim()).toBe(invoice.filename)
        const status = row.find('td').first()
        expect(status.find('.govuk-tag--red').text().trim()).toBe('Failed')
        expect(status.find('p').text()).toBe(reason)
        expect(row.find('td').eq(1).text().trim()).toBe('11/12/2026 09:05')
        expect(row.find('a')).toHaveLength(0)
        expect(page.response.payload).not.toContain('Uploader diagnostic')
      }
    )

    test('keeps an accepted file when an older pending status arrives later', async () => {
      const { jar } = await seedInVisit([
        {
          ...pendingBatch([invoice]),
          files: [
            {
              ...catchCertificate,
              status: 'accepted',
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            },
            {
              ...invoice,
              status: 'pending',
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            }
          ]
        }
      ])
      fetch.mockResolvedValueOnce(
        Response.json({
          uploadStatus: 'pending',
          form: {
            file: [
              { ...catchCertificate, fileStatus: 'pending' },
              { ...invoice, fileStatus: 'pending' }
            ]
          }
        })
      )

      const response = await server.inject({
        method: 'GET',
        url: `${url}/status/upload-1`,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })

      expect(response.result).toEqual({
        status: 'pending',
        fileStatuses: ['accepted', 'pending']
      })
    })

    test('keeps a rejection when an older pending status arrives later, without auditing it again', async () => {
      const virusMessage =
        'This file could not be uploaded. Try a different file, or contact us if this keeps happening'
      const { jar, open } = await seedInVisit([
        {
          ...pendingBatch([invoice]),
          files: [
            {
              ...catchCertificate,
              status: 'rejected',
              errorCode: 'FILE_VIRUS',
              errorMessage: virusMessage,
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            },
            {
              ...invoice,
              status: 'pending',
              uploadStartedAt: '2026-07-02T09:10:00.000Z'
            }
          ]
        }
      ])
      const checkStatus = () =>
        server.inject({
          method: 'GET',
          url: `${url}/status/upload-1`,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })
      // A status request that started before CDP rejected the file returns last.
      fetch.mockResolvedValueOnce(
        Response.json({
          uploadStatus: 'pending',
          form: {
            file: [
              { ...catchCertificate, fileStatus: 'pending' },
              { ...invoice, fileStatus: 'pending' }
            ]
          }
        })
      )
      await checkStatus()

      const page = await open()
      expect(page.statuses()).toEqual(['Failed', 'Uploading'])
      expect(
        page.$('tbody tr').first().find('td').first().find('p').text()
      ).toBe(virusMessage)

      fetch
        .mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: {
              file: [
                {
                  ...catchCertificate,
                  fileStatus: 'rejected',
                  errorCode: 'FILE_VIRUS',
                  errorMessage: 'The selected file contains a virus'
                },
                { ...invoice, fileStatus: 'complete' }
              ]
            }
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 201 }))
      await checkStatus()

      expect(audit).not.toHaveBeenCalled()
    })

    test('keeps checking and saves a rejection-only batch from an earlier visit that is still scanning', async () => {
      const rejectedEarlier = {
        ...pendingBatch([]),
        visitId: '00000000-0000-4000-8000-000000000001',
        files: [
          {
            ...invoice,
            status: 'rejected',
            errorCode: 'FILE_EMPTY',
            errorMessage: 'The selected file is empty',
            uploadFile: {
              ...invoice,
              fileStatus: 'rejected',
              errorCode: 'FILE_EMPTY',
              errorMessage: 'The selected file is empty'
            }
          }
        ]
      }
      const { jar, journeyId } = await seed([
        rejectedEarlier,
        readyBatch('upload-2', { saved: true })
      ])
      let uploadStatus = 'pending'
      const respond = fetch.getMockImplementation()
      fetch.mockImplementation((input, init) =>
        String(input).endsWith(statusPath)
          ? Response.json({
              uploadStatus,
              form: {
                file: {
                  ...invoice,
                  fileStatus: 'rejected',
                  errorCode: 'FILE_EMPTY',
                  errorMessage: 'The file is empty'
                }
              }
            })
          : respond(input, init)
      )

      // A new visit lists no row for it, but the page must keep checking it.
      const page = await openPage(jar)
      expect(page.statuses()).toEqual(['Uploaded'])
      expect(page.$('[data-upload-status-id="upload-1"]')).toHaveLength(1)

      // Without JavaScript, Save and continue checks it and writes its rejection record.
      uploadStatus = 'ready'
      fetch.mockClear()
      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(303)
      const writes = documentSetCalls().filter(([input]) =>
        String(input).includes('/upload-1/')
      )
      expect(writes).toHaveLength(1)
      expect(JSON.parse(writes[0][1].body).files).toEqual([
        expect.objectContaining({
          fileId: invoice.fileId,
          fileStatus: 'rejected',
          errorCode: 'FILE_EMPTY'
        })
      ])
    })

    test('shows only Uploading, Uploaded and Failed, with the reason beneath Failed', async () => {
      const { open } = await seedInVisit([
        readyBatch('upload-1', {
          saved: true,
          files: [
            { ...catchCertificate, status: 'accepted', fileStatus: 'complete' },
            {
              ...invoice,
              status: 'rejected',
              fileStatus: 'rejected',
              errorMessage: 'The selected file is empty'
            }
          ]
        }),
        { uploadId: 'upload-2', status: 'lost', files: [] },
        pendingBatch([{ fileId: 'file-3', filename: 'scan.pdf' }], {
          uploadId: 'upload-3'
        })
      ])

      const { $, statuses } = await open()

      expect(statuses()).toEqual(['Uploading', 'Uploaded', 'Failed', 'Failed'])
      expect(
        $('tbody th')
          .toArray()
          .map((cell) => $(cell).attr('data-file-status'))
      ).toEqual(['Uploading', 'Uploaded', 'Failed', 'Failed'])
      expect($('tbody .govuk-tag--red')).toHaveLength(2)
      expect($('tbody tr').eq(2).find('td').first().find('p').text()).toBe(
        'The selected file is empty'
      )
    })

    test('keeps the other failed files listed after removing one in the same visit', async () => {
      const { jar, journeyId, open } = await seedInVisit([
        readyBatch('upload-1', {
          saved: true,
          files: [catchCertificate, invoice].map((file) => ({
            ...file,
            status: 'rejected',
            errorMessage: 'The selected file is empty'
          }))
        })
      ])
      const page = await open()
      const form = page.$(`form[action="${url}/remove/upload-1/file-1"]`)

      const removed = await server.inject({
        method: 'POST',
        url: form.attr('action'),
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: {
          crumb: page.crumb,
          journeyId,
          visitId: form.find('input[name="visitId"]').val()
        }
      })

      expect(removed.statusCode).toBe(303)
      const after = await openPage(jar, removed.headers.location)
      expect(after.$('tbody th').text().trim()).toBe(invoice.filename)
      expect(after.statuses()).toEqual(['Failed'])
    })

    test('keeps failed files listed and blocking Continue in a tab after another tab opens the draft', async () => {
      const { jar, journeyId, visitId, open } = await seedInVisit([
        readyBatch('upload-1', { saved: true }),
        readyBatch('upload-2', {
          saved: true,
          files: [
            {
              ...invoice,
              status: 'rejected',
              errorMessage: 'The selected file is empty'
            }
          ]
        })
      ])

      const otherTab = await openPage(jar)
      // Background refreshes repeat the same URL, so each one must stay in this tab's visit.
      await open()
      const refreshed = await open()
      const saveForm = refreshed.$(`form[action="${url}"]`)
      const blocked = await server.inject({
        method: 'POST',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: {
          crumb: refreshed.crumb,
          journeyId,
          visitId: saveForm.find('input[name="visitId"]').val()
        }
      })

      expect(otherTab.statuses()).toEqual(['Uploaded'])
      expect(refreshed.statuses()).toEqual(['Uploaded', 'Failed'])
      expect(saveForm.find('input[name="visitId"]').val()).toBe(visitId)
      expect(blocked.statusCode).toBe(400)
      expectFailedFileError(
        blocked,
        `remove-upload-2-${invoice.fileId}`,
        `Remove ${invoice.filename}`
      )
    })

    test('shows the latest documents when initiation fails after another tab removed one', async () => {
      const accepted = (file) => ({
        ...file,
        status: 'accepted',
        fileStatus: 'complete'
      })
      const { journeyId, open } = await seedInVisit([
        readyBatch('upload-1', {
          saved: true,
          files: [accepted(catchCertificate), accepted(invoice)]
        })
      ])
      const respond = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) => {
        if (!String(input).endsWith('/initiate')) {
          return respond(input, init)
        }
        // Another tab removes the invoice while this page waits for CDP Uploader.
        const [batch] =
          await server.app.supportingDocumentUploads.get(journeyId)
        await server.app.supportingDocumentUploads.set(journeyId, [
          { ...batch, files: [batch.files[0]] }
        ])
        throw new Error('Uploader unavailable')
      })

      const page = await open()

      expect(page.response.statusCode).toBe(503)
      expect(page.$('tbody th').text().trim()).toBe(catchCertificate.filename)
      expect(page.count()).toBe('1 document uploaded')
    })

    test('shows the documents it has when initiation fails and the upload store cannot be read', async () => {
      const { open } = await seedInVisit([
        readyBatch('upload-1', { saved: true })
      ])
      const store = server.app.supportingDocumentUploads
      const respond = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) => {
        if (!String(input).endsWith('/initiate')) {
          return respond(input, init)
        }
        vi.spyOn(store, 'get').mockRejectedValueOnce(
          new Error('Store unavailable')
        )
        throw new Error('Uploader unavailable')
      })

      const page = await open()

      expect(page.response.statusCode).toBe(503)
      expect(page.$('tbody th').text().trim()).toBe(catchCertificate.filename)
    })

    test('links the failed-file error to Remove while uploads are unavailable', async () => {
      const { jar, journeyId, open } = await seedInVisit([
        readyBatch('upload-1', {
          saved: true,
          files: [
            {
              ...invoice,
              status: 'rejected',
              errorMessage: 'The selected file is empty'
            }
          ]
        })
      ])
      const page = await open()
      const respond = fetch.getMockImplementation()
      fetch.mockImplementation((input, init) =>
        String(input).endsWith('/initiate')
          ? Promise.reject(new Error('Uploader unavailable'))
          : respond(input, init)
      )

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(400)
      expect(
        load(response.payload)('#supporting-document').attr('disabled')
      ).toBeDefined()
      expectFailedFileError(
        response,
        `remove-upload-1-${invoice.fileId}`,
        `Remove ${invoice.filename}`
      )
    })

    test('announces failures once on return when another tab already checked the batch', async () => {
      // Another tab's page load or Continue found the batch ready before its uploader redirect arrived.
      const { jar, journeyId } = await seedInVisit([
        readyBatch('upload-1', {
          saved: true,
          returnId: 'return-1',
          files: [
            {
              ...invoice,
              status: 'rejected',
              errorMessage: 'The selected file is empty'
            }
          ]
        })
      ])
      const returnUrl = `${url}?draftId=${journeyId}&returnId=return-1`

      const returned = await openPage(jar, returnUrl)
      const reloaded = await openPage(jar, returnUrl)

      expect(returned.statuses()).toEqual(['Failed'])
      expect(
        returned.$('[data-upload-progress]').attr('data-returned-upload-id')
      ).toBe('upload-1')
      expect(
        reloaded.$('[data-upload-progress]').attr('data-returned-upload-id')
      ).toBeUndefined()
    })

    test('shows and announces failures from an upload returning after another tab opened the draft', async () => {
      const jar = {}
      await saveTransportAndCommodity(jar)
      const first = await openPage(jar)
      const { redirect } = JSON.parse(initiateCall()[1].body)
      await openPage(jar)
      fetch.mockClear()
      fetch
        .mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: {
              file: {
                ...invoice,
                fileStatus: 'rejected',
                errorCode: 'FILE_EMPTY',
                errorMessage: 'The file is empty'
              }
            }
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 201 }))

      const returned = await openPage(jar, redirect)

      expect(first.response.statusCode).toBe(200)
      expect(returned.statuses()).toEqual(['Failed'])
      expect(
        returned.$('[data-upload-progress]').attr('data-returned-upload-id')
      ).toBe('upload-1')
      const refreshUrl = returned
        .$('[data-upload-progress]')
        .attr('data-upload-refresh-url')
      expect((await openPage(jar, refreshUrl)).statuses()).toEqual(['Failed'])
    })

    test('gives every row its own Remove, named after its file or upload, instead of Discard buttons', async () => {
      const { open } = await seedInVisit([
        pendingBatch([catchCertificate, invoice]),
        {
          uploadId: 'upload-2',
          status: 'pending',
          statusUrl: statusPath,
          statusFailure: true,
          startedAt: '2026-07-02T09:11:00.000Z',
          uploadedAt: '2026-07-02T09:11:00.000Z',
          files: []
        },
        { uploadId: 'upload-3', status: 'lost', files: [] }
      ])
      fetch.mockResolvedValue(
        Response.json({ uploadStatus: 'pending', form: {} })
      )

      const { $ } = await open()

      expect($.text()).not.toContain('Discard upload')
      const rows = $('table tbody tr').toArray()
      expect(rows).toHaveLength(4)
      const removes = rows.map((row) => ({
        action: $(row).find('form[data-upload-removal]').attr('action'),
        name: $(row).find('form[data-upload-removal] button').text().trim()
      }))
      expect(removes).toEqual([
        {
          action: `${url}/remove/upload-1/file-1`,
          name: 'Remove catch-certificate.pdf'
        },
        {
          action: `${url}/remove/upload-1/file-2`,
          name: 'Remove invoice.png'
        },
        {
          action: `${url}/remove/upload-2`,
          name: 'Remove upload 2 (file details unavailable)'
        },
        {
          action: `${url}/remove/upload-3`,
          name: 'Remove upload 3 (file details unavailable)'
        }
      ])
      expect($(rows[2]).find('td').eq(0).text()).toContain(
        'We could not check the upload status. Try again shortly.'
      )
      expect($('form[data-upload-removal]')).toHaveLength(4)
    })

    test('shows an error on the file selector when a no-JavaScript upload is sent without files', async () => {
      const { jar, journeyId } = await seed([
        {
          uploadId: 'upload-1',
          returnId: 'return-1',
          status: 'initiated',
          statusUrl: statusPath,
          startedAt: new Date().toISOString()
        }
      ])
      fetch.mockResolvedValueOnce(
        Response.json({ uploadStatus: 'ready', form: { uploadStartedAt: '' } })
      )

      const { response, $ } = await openPage(
        jar,
        `${url}?draftId=${journeyId}&returnId=return-1`
      )

      expect(response.statusCode).toBe(400)
      expect($('title').text().trim()).toMatch(/^Error: Supporting documents/)
      expect($('table tbody tr')).toHaveLength(0)
      expect($.text()).not.toContain('No files were uploaded')
      const link = $('.govuk-error-summary__list a')
      expect(link.text().trim()).toBe('Select at least one document to upload')
      expect(link.attr('href')).toBe('#supporting-document')
      expect($('#supporting-document-error').text()).toContain(
        'Select at least one document to upload'
      )
      expect(
        (await server.app.supportingDocumentUploads.get(journeyId)).map(
          ({ uploadId }) => uploadId
        )
      ).toEqual(['upload-2'])
    })

    test('sends removed: true for a file removed while uploading and attaches the others', async () => {
      const { jar, journeyId } = await seed([
        pendingBatch([catchCertificate, invoice])
      ])
      fetch.mockResolvedValueOnce(
        Response.json({
          uploadStatus: 'pending',
          form: {
            uploadStartedAt: '2026-07-02T09:10:00.000Z',
            file: [
              { ...catchCertificate, fileStatus: 'pending' },
              { ...invoice, fileStatus: 'pending' }
            ]
          }
        })
      )
      const uploading = await openPage(jar, `${url}?uploadId=upload-1`)
      const removeAction = uploading
        .$('table tbody tr')
        .first()
        .find('form')
        .attr('action')
      expect(removeAction).toBe(`${url}/remove/upload-1/file-1`)

      const removed = await remove(
        jar,
        journeyId,
        uploading.crumb,
        'upload-1/file-1'
      )
      expect(removed.statusCode).toBe(303)
      const afterRemove = await openPage(jar)
      expect(
        afterRemove
          .$('table tbody th')
          .toArray()
          .map((cell) => afterRemove.$(cell).text().trim())
      ).toEqual([invoice.filename])
      expect(afterRemove.statuses()).toEqual(['Uploading'])

      fetch.mockClear()
      fetch
        .mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: {
              uploadStartedAt: '2026-07-02T09:10:00.000Z',
              file: [
                { ...catchCertificate, fileStatus: 'complete' },
                { ...invoice, fileStatus: 'complete' }
              ]
            }
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 201 }))
      const attached = await openPage(
        jar,
        `${url}?check=1&draftId=${journeyId}`
      )

      const [[, setRequest]] = documentSetCalls()
      const files = JSON.parse(setRequest.body).files
      expect(files.map(({ fileId, removed }) => [fileId, removed])).toEqual([
        ['file-1', true],
        ['file-2', undefined]
      ])
      expect(
        attached
          .$('table tbody th')
          .toArray()
          .map((cell) => attached.$(cell).text().trim())
      ).toEqual([invoice.filename])
      expect(attached.statuses()).toEqual(['Uploaded'])
      expect(attached.count()).toBe('1 document uploaded')
    })

    describe('when every file in an uploading batch is removed', () => {
      const cdpStatus = (fileStatus) =>
        Response.json({
          uploadStatus: fileStatus === 'pending' ? 'pending' : 'ready',
          form: {
            uploadStartedAt: '2026-07-02T09:10:00.000Z',
            file: [
              { ...catchCertificate, fileStatus },
              { ...invoice, fileStatus }
            ]
          }
        })

      async function removeAll() {
        const { jar, journeyId } = await seed([
          readyBatch('upload-0', {
            saved: true,
            files: [
              {
                fileId: 'file-0',
                filename: 'attached.pdf',
                status: 'accepted'
              }
            ]
          }),
          {
            ...uploaderSession,
            uploadId: 'unused',
            uploadUrl: `${uploaderBaseUrl}/upload-and-scan/unused`,
            statusUrl: `${uploaderBaseUrl}/uploads/unused/poll?version=2`,
            status: 'initiated',
            startedAt: new Date().toISOString()
          },
          pendingBatch([catchCertificate, invoice])
        ])
        const page = await openPage(jar)
        await remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await remove(jar, journeyId, page.crumb, 'upload-1/file-2')
        fetch.mockClear()
        return { jar, journeyId, crumb: page.crumb }
      }

      const removalWrites = () =>
        documentSetCalls()
          .filter(([input]) => String(input).includes('upload-1'))
          .map(([, request]) => request.body)

      const expectAllRemoved = (body) =>
        expect(
          JSON.parse(body).files.map(({ fileId, removed }) => [fileId, removed])
        ).toEqual([
          ['file-1', true],
          ['file-2', true]
        ])

      test('keeps checking the hidden batch and sends removed: true on a plain page load', async () => {
        const { jar } = await removeAll()
        fetch.mockResolvedValueOnce(cdpStatus('pending'))

        const waiting = await openPage(jar)

        expect(waiting.$('table tbody th').text()).not.toContain(
          catchCertificate.filename
        )
        expect(
          waiting
            .$('[data-upload-status-id="upload-1"]')
            .attr('data-file-statuses')
        ).toBe('')
        expect(removalWrites()).toHaveLength(0)

        fetch
          .mockResolvedValueOnce(cdpStatus('complete'))
          .mockResolvedValueOnce(new Response(null, { status: 201 }))
        const sent = await openPage(jar)

        expect(removalWrites()).toHaveLength(1)
        expectAllRemoved(removalWrites()[0])
        expect(sent.$('[data-upload-status-id="upload-1"]')).toHaveLength(0)
        expect(sent.count()).toBe('1 document uploaded')
        expect(sent.error()).toBe('')
      })

      test('sends removed: true from the status check and keeps polling until it lands', async () => {
        const { jar } = await removeAll()
        const poll = () =>
          server.inject({
            method: 'GET',
            url: `${url}/status/upload-1`,
            auth,
            headers: { cookie: cookieHeader(jar) }
          })
        fetch
          .mockResolvedValueOnce(cdpStatus('complete'))
          .mockResolvedValueOnce(new Response(null, { status: 500 }))

        expect((await poll()).result).toEqual({
          status: 'attaching',
          fileStatuses: []
        })

        fetch.mockResolvedValueOnce(new Response(null, { status: 200 }))
        expect((await poll()).result).toEqual({
          status: 'ready',
          fileStatuses: []
        })
        const [first, retry] = removalWrites()
        expectAllRemoved(first)
        expect(retry).toBe(first)
      })

      test('sends removed: true before continuing when CDP is ready', async () => {
        const { jar, journeyId, crumb } = await removeAll()
        mockSetResponses(201)
        const respond = fetch.getMockImplementation()
        fetch.mockImplementation((input, init) =>
          String(input).endsWith(statusPath)
            ? cdpStatus('complete')
            : respond(input, init)
        )

        const response = await saveAndContinue(jar, journeyId, crumb)

        expect(response.statusCode).toBe(303)
        expect(removalWrites()).toHaveLength(1)
        expectAllRemoved(removalWrites()[0])
      })

      test('keeps retrying the hidden removal write without showing an error', async () => {
        const { jar } = await removeAll()
        const refresh = () =>
          openPage(jar, url, { 'x-upload-results-only': '1' })
        fetch
          .mockResolvedValueOnce(cdpStatus('complete'))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))

        await refresh()
        await refresh()
        const third = await refresh()

        expect(third.error()).toBe('')
        expect(third.$('[data-upload-status-id="upload-1"]')).toHaveLength(1)

        fetch.mockResolvedValueOnce(new Response(null, { status: 200 }))
        const landed = await refresh()

        const bodies = removalWrites()
        expect(bodies).toHaveLength(4)
        expect(new Set(bodies).size).toBe(1)
        expect(landed.$('[data-upload-status-id="upload-1"]')).toHaveLength(0)
      })

      test('stops retrying after a conflict without blocking the page', async () => {
        const { jar, journeyId } = await removeAll()
        fetch
          .mockResolvedValueOnce(cdpStatus('complete'))
          .mockResolvedValueOnce(new Response(null, { status: 409 }))

        await openPage(jar)
        const after = await openPage(jar)

        expect(removalWrites()).toHaveLength(1)
        expect(after.error()).toBe('')
        expect(after.$('[data-upload-status-id="upload-1"]')).toHaveLength(0)
        const response = await saveAndContinue(
          jar,
          journeyId,
          after.crumb,
          after.visitId
        )
        expect(response.statusCode).toBe(303)
      })
    })

    test('lets the importer continue after removing the last uploading file when another is uploaded', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-0', { saved: true }),
        pendingBatch([invoice])
      ])
      fetch.mockResolvedValue(
        Response.json({
          uploadStatus: 'pending',
          form: { file: { ...invoice, fileStatus: 'pending' } }
        })
      )
      const page = await openPage(jar)

      await remove(jar, journeyId, page.crumb, 'upload-1/file-2')
      fetch.mockClear()
      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(
        '/notification/review-extracted-information'
      )
      expect(documentSetCalls()).toHaveLength(0)
    })

    test('restores attached rows from the backend when the frontend cache is empty', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      fetch.mockImplementation(async (input) => {
        const { pathname } = new URL(input)
        if (pathname.endsWith('/documents')) {
          return Response.json({
            documents: [
              {
                fileId: 'restored-1',
                uploadId: 'old-upload',
                filename: 'cert.pdf',
                uploadStartedAt: '2026-07-02T09:10:00Z'
              },
              {
                fileId: 'restored-2',
                uploadId: 'old-upload',
                filename: null,
                uploadStartedAt: null
              }
            ]
          })
        }
        if (pathname.endsWith('/document-uploads')) {
          return new Response(null, { status: 201 })
        }
        return Response.json(uploaderSession)
      })

      const page = await openPage(jar)

      const restoreCalls = fetch.mock.calls.filter(([input]) =>
        String(input).includes('/documents?')
      )
      expect(restoreCalls).toHaveLength(1)
      const [restoreUrl, restoreRequest] = restoreCalls[0]
      expect(new URL(restoreUrl).pathname).toBe(
        `/notifications/${journeyId}/documents`
      )
      expect(new URL(restoreUrl).searchParams.get('organisationId')).toBe(
        auth.credentials.organisationId
      )
      expect(restoreRequest.method).toBe('GET')
      const rows = page.$('table tbody tr').toArray()
      expect(
        rows.map((row) => [
          page.$(row).find('th').text().trim(),
          page.$(row).find('td').eq(1).text().trim()
        ])
      ).toEqual([
        ['cert.pdf', '02/07/2026 10:10'],
        ['', '']
      ])
      expect(page.statuses()).toEqual(['Uploaded', 'Uploaded'])
      expect(page.count()).toBe('2 documents uploaded')
      expect(page.$('table tbody').text()).not.toMatch(/null|undefined/)
      expect(page.$('form[enctype="multipart/form-data"]')).toHaveLength(1)

      fetch.mockClear()
      fetch.mockResolvedValue(new Response(null, { status: 204 }))
      const pickerId = page.$('form[enctype]').attr('data-upload-batch-id')
      await openPage(jar, url, { 'x-upload-picker': pickerId })
      expect(fetch).not.toHaveBeenCalled()

      await remove(jar, journeyId, page.crumb, 'old-upload/restored-1')
      const [deleteUrl, deleteRequest] = fetch.mock.calls[0]
      expect(deleteUrl.pathname).toBe(
        '/document-uploads/old-upload/document-sets/files/restored-1'
      )
      expect(deleteRequest.method).toBe('DELETE')
    })

    test('removes only the requested attached document after the cache is emptied', async () => {
      const { jar, journeyId } = await seed([
        readyBatch('upload-1', {
          saved: true,
          files: [catchCertificate, invoice].map((file) => ({
            ...file,
            status: 'accepted'
          }))
        })
      ])
      const page = await openPage(jar)
      await server.app.supportingDocumentUploads.set(journeyId, [])
      fetch.mockClear()
      fetch
        .mockResolvedValueOnce(
          Response.json({
            documents: [catchCertificate, invoice].map((file) => ({
              ...file,
              uploadId: 'upload-1',
              uploadStartedAt: null
            }))
          })
        )
        .mockResolvedValueOnce(new Response(null, { status: 204 }))

      const response = await remove(
        jar,
        journeyId,
        page.crumb,
        'upload-1/file-1'
      )

      expect(
        fetch.mock.calls.map(([endpoint, init]) => [
          init.method,
          endpoint.pathname
        ])
      ).toEqual([
        ['GET', `/notifications/${journeyId}/documents`],
        ['DELETE', '/document-uploads/upload-1/document-sets/files/file-1']
      ])
      expect(response.statusCode).toBe(303)
      const redirected = await openPage(jar, response.headers.location)
      expect(redirected.$('tbody th').text().trim()).toBe(invoice.filename)
      expect(redirected.count()).toBe('1 document uploaded')
    })

    const restoreCalls = () =>
      fetch.mock.calls.filter(([input]) =>
        String(input).includes('/documents?')
      )
    test('restores selection order when the second batch finishes first', async () => {
      const jar = {}
      await saveTransportAndCommodity(jar)
      fetch.mockResolvedValueOnce(
        Response.json({
          documents: [
            {
              ...invoice,
              uploadId: 'second',
              uploadStartedAt: '2026-07-02T09:10:30Z'
            },
            {
              ...catchCertificate,
              uploadId: 'first',
              uploadStartedAt: '2026-07-02T09:10:01Z'
            }
          ]
        })
      )
      const page = await openPage(jar)
      expect(
        page
          .$('tbody th')
          .toArray()
          .map((cell) => page.$(cell).text().trim())
      ).toEqual([catchCertificate.filename, invoice.filename])
    })

    test('shows tab B first when selected before tab A, live and after restoration', async () => {
      const file = (filename, uploadStartedAt) => ({
        fileId: filename,
        filename,
        status: 'accepted',
        uploadStartedAt
      })
      const sameTimeAsTabA = '2026-07-02T09:10:30Z'
      const batches = [
        ['undated', [file('undated.pdf')]],
        [
          'tab-a',
          [
            file('a-catch.pdf', sameTimeAsTabA),
            file('a-appendix.pdf', '2026-07-02T09:10:00Z')
          ]
        ],
        ['tie', [file('tie.pdf', sameTimeAsTabA)]],
        ['tab-b', [file('b-catch.pdf', '2026-07-02T09:10:01Z')]],
        ['invalid-date', [file('invalid-date.pdf', 'not a date')]]
      ]
      const { jar, journeyId } = await seed(
        batches.map(([uploadId, files]) =>
          readyBatch(uploadId, { saved: true, files })
        )
      )
      const filenames = ({ $ }) =>
        $('tbody th')
          .toArray()
          .map((cell) => $(cell).text().trim())

      const live = await openPage(jar)
      expect(filenames(live)).toEqual([
        'b-catch.pdf',
        'a-catch.pdf',
        'a-appendix.pdf',
        'tie.pdf',
        'undated.pdf',
        'invalid-date.pdf'
      ])

      await server.app.supportingDocumentUploads.set(journeyId, [])
      fetch.mockResolvedValueOnce(
        Response.json({
          documents: batches.flatMap(([uploadId, files]) =>
            files.map((document) => ({ ...document, uploadId }))
          )
        })
      )
      expect(filenames(await openPage(jar))).toEqual([
        'b-catch.pdf',
        'a-catch.pdf',
        'a-appendix.pdf',
        'tie.pdf',
        'undated.pdf',
        'invalid-date.pdf'
      ])
    })

    const restoreFailure =
      'We could not load your supporting documents. Refresh the page to try again.'

    function failRestore(fail) {
      const defaultFetch = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) =>
        new URL(input).pathname.endsWith('/documents')
          ? fail()
          : defaultFetch(input, init)
      )
      return defaultFetch
    }

    test.each([
      ['400', 500, () => new Response('bad org', { status: 400 })],
      ['404', 500, () => new Response('missing', { status: 404 })],
      ['409', 500, () => new Response('org-b', { status: 409 })],
      ['500', 503, () => new Response('boom', { status: 500 })],
      [
        'an invalid body',
        503,
        () => Response.json({ documents: [{ fileId: 1, uploadId: 'boom' }] })
      ],
      [
        'a network error',
        503,
        () => Promise.reject(new Error('socket hang up'))
      ]
    ])(
      'shows an error without details when restoring fails with %s and retries on refresh',
      async (_label, pageStatus, fail) => {
        const jar = {}
        const journeyId = await saveTransportAndCommodity(jar)
        await openPage(jar)
        await server.app.supportingDocumentUploads.set(journeyId, [])
        const defaultFetch = failRestore(fail)

        const status = await server.inject({
          method: 'GET',
          url: `${url}/status/upload-1`,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })
        expect(status.statusCode).toBe(404)
        const page = await openPage(jar)

        expect(page.response.statusCode).toBe(pageStatus)
        expectUploadPageWithServiceError(page.response, restoreFailure, false)
        expect(page.response.payload).not.toMatch(
          /bad org|missing|org-b|boom|socket hang up|status \d/
        )
        expect(page.$('main table, main form')).toHaveLength(0)
        // The guidance and the selector stay, as in the designs, but nothing can be uploaded or saved.
        expect(page.$('#documents-to-upload').text()).toBe(
          'Documents to upload'
        )
        expect(page.$('#supporting-document').attr('disabled')).toBeDefined()
        expect(page.$('#supporting-document-hint').text()).toContain(
          'Maximum file size'
        )
        expect(page.$('main').text()).toContain('After you upload')
        expect(
          page
            .$('[data-upload-restore-failed]')
            .attr('data-upload-restore-failed')
        ).toBe(journeyId)
        expect(page.serviceError()).toBe(restoreFailure)
        expect(page.count()).toBe('')

        fetch.mockClear()
        fetch.mockImplementation(defaultFetch)
        const retried = await openPage(jar)
        expect(restoreCalls()).toHaveLength(1)
        expect(retried.response.statusCode).toBe(200)
        expect(retried.error()).toBe('')
      }
    )

    test('blocks Save and continue when the restore fails', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const page = await openPage(jar)
      await server.app.supportingDocumentUploads.set(journeyId, [])
      failRestore(() => new Response(null, { status: 409 }))

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(500)
      expectUploadPageWithServiceError(response, restoreFailure, false)
    })

    test('shows the upload error page rather than removing when the restore fails', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const page = await openPage(jar)
      await server.app.supportingDocumentUploads.set(journeyId, [])
      fetch.mockClear()
      failRestore(() => new Response(null, { status: 503 }))

      const response = await remove(
        jar,
        journeyId,
        page.crumb,
        'upload-1/file-1'
      )

      expect(response.statusCode).toBe(503)
      expectUploadPageWithServiceError(response, restoreFailure, false)
      expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['GET'])
    })

    test('continues from restored rows when the frontend cache is empty', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const page = await openPage(jar)
      await server.app.supportingDocumentUploads.set(journeyId, [])
      const defaultFetch = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) =>
        new URL(input).pathname.endsWith('/documents')
          ? Response.json({
              documents: [
                {
                  fileId: 'restored-1',
                  uploadId: 'old-upload',
                  filename: 'cert.pdf',
                  uploadStartedAt: '2026-07-02T09:10:00Z'
                }
              ]
            })
          : defaultFetch(input, init)
      )

      const response = await saveAndContinue(
        jar,
        journeyId,
        page.crumb,
        page.visitId
      )

      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(
        '/notification/review-extracted-information'
      )
    })

    test('keeps an attached row with no filename or upload time as blank cells', async () => {
      const { jar } = await seed([
        readyBatch('upload-1', {
          saved: true,
          files: [
            {
              fileId: 'file-1',
              filename: null,
              status: 'accepted',
              uploadStartedAt: null
            }
          ]
        })
      ])

      const page = await openPage(jar)

      const row = page.$('table tbody tr')
      expect(row).toHaveLength(1)
      expect(row.find('th').text().trim()).toBe('')
      expect(row.find('td').eq(1).text().trim()).toBe('')
      expect(page.statuses()).toEqual(['Uploaded'])
      expect(page.count()).toBe('1 document uploaded')
      expect(row.text()).not.toMatch(/null|undefined|Not available/)
    })

    describe('discarding a whole upload', () => {
      // Document writes only; an error page's new picker registration is not one.
      const backendCalls = () =>
        fetch.mock.calls
          .filter(
            ([input]) =>
              String(input).includes('/document-') &&
              !String(input).endsWith('/document-uploads')
          )
          .map(([input, init]) => `${init.method} ${new URL(input).pathname}`)
      // Cached batches, without the new picker an error page opens.
      const batches = async (journeyId) =>
        (await server.app.supportingDocumentUploads.get(journeyId)).filter(
          ({ status }) => status !== 'initiated'
        )
      const deleteUrl = (fileId) =>
        `DELETE /document-uploads/upload-1/document-sets/files/${fileId}`

      // The Discard form was rendered earlier; the cache has since moved on.
      async function stalePage(records) {
        const { jar, journeyId } = await seed([])
        nextUpload = 9
        const page = await openPage(jar)
        await server.app.supportingDocumentUploads.set(journeyId, records)
        fetch.mockClear()
        const discard = () => remove(jar, journeyId, page.crumb, 'upload-1')
        return { jar, journeyId, discard }
      }

      function routeFetch(routes) {
        const defaultFetch = fetch.getMockImplementation()
        fetch.mockImplementation(async (input, init) => {
          const route = routes(new URL(input).pathname, init)
          return route ? route() : defaultFetch(input, init)
        })
      }

      const attachedFiles = [catchCertificate, invoice].map((file) => ({
        ...file,
        status: 'accepted',
        fileStatus: 'complete'
      }))

      test('detaches attached files before forgetting the batch', async () => {
        const { jar, journeyId, discard } = await stalePage([
          readyBatch('upload-1', {
            saved: true,
            files: [
              ...attachedFiles,
              {
                fileId: 'file-3',
                filename: 'virus.pdf',
                status: 'rejected',
                errorMessage: 'The selected file contains a virus'
              }
            ]
          })
        ])
        routeFetch((_path, init) =>
          init.method === 'DELETE'
            ? () => new Response(null, { status: 204 })
            : null
        )

        const response = await discard()

        expect(response.statusCode).toBe(303)
        expect(backendCalls()).toEqual([
          deleteUrl('file-1'),
          deleteUrl('file-2')
        ])
        expect(
          await server.app.supportingDocumentUploads.get(journeyId)
        ).toEqual([])
        expect((await openPage(jar)).count()).toBe('0 documents uploaded')
      })

      test('restores attached files from the backend before detaching them', async () => {
        const { journeyId, discard } = await stalePage([])
        routeFetch((path, init) => {
          if (init.method === 'DELETE') {
            return () => new Response(null, { status: 204 })
          }
          return path.endsWith('/documents')
            ? () =>
                Response.json({
                  documents: attachedFiles.map(({ fileId, filename }) => ({
                    fileId,
                    filename,
                    uploadId: 'upload-1',
                    uploadStartedAt: '2026-12-11T10:10:00Z'
                  }))
                })
            : null
        })

        const response = await discard()

        expect(response.statusCode).toBe(303)
        expect(backendCalls()).toEqual([
          deleteUrl('file-1'),
          deleteUrl('file-2')
        ])
        expect(
          await server.app.supportingDocumentUploads.get(journeyId)
        ).toEqual([])
      })

      test('replays an exhausted attachment unchanged before detaching files from a stale Discard form', async () => {
        const { jar, journeyId } = await seed([
          pendingBatch([catchCertificate, invoice])
        ])
        const page = await openPage(jar)
        // Discard forms are no longer rendered, but one already on screen can still be submitted.
        expect(page.$(`form[action="${url}/remove/upload-1"]`)).toHaveLength(0)

        let committed
        let recovered = false
        routeFetch((path, init) => {
          if (init.method === 'DELETE') {
            return () => new Response(null, { status: 204 })
          }
          if (!path.endsWith('/document-sets')) {
            return null
          }
          return () => {
            if (committed) {
              return new Response(null, {
                status: committed !== init.body ? 409 : recovered ? 200 : 503
              })
            }
            committed = init.body
            throw new Error('Connection lost after commit')
          }
        })
        fetch.mockResolvedValueOnce(
          Response.json({
            uploadStatus: 'ready',
            form: { file: attachedFiles }
          })
        )
        await openPage(jar, `${url}?uploadId=upload-1`)
        const exhausted = await openPage(jar)
        expect(exhausted.serviceError()).toBe(
          'We could not save your supporting documents. Try again later.'
        )
        recovered = true
        await openPage(jar)
        expect(documentSetCalls()).toHaveLength(2)
        fetch.mockClear()

        const response = await remove(jar, journeyId, page.crumb, 'upload-1')

        expect(response.statusCode).toBe(303)
        expect(backendCalls()).toEqual([
          'POST /document-uploads/upload-1/document-sets',
          deleteUrl('file-1'),
          deleteUrl('file-2')
        ])
        expect(fetch.mock.calls[0][1].body).toBe(committed)
        expect(
          await server.app.supportingDocumentUploads.get(journeyId)
        ).not.toContainEqual(expect.objectContaining({ uploadId: 'upload-1' }))
      })

      test('does not retry or discard a batch after an attachment conflict', async () => {
        const batch = readyBatch('upload-1', {
          files: attachedFiles,
          attachFailures: 2,
          attachConflict: true
        })
        const { journeyId, discard } = await stalePage([batch])

        const response = await discard()

        expect(response.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          response,
          'We could not save your supporting documents. Try again later.'
        )
        expect(backendCalls()).toEqual([])
        expect(await batches(journeyId)).toEqual([batch])
      })

      test('keeps the batch and shows an error when the set write cannot be confirmed', async () => {
        const batch = readyBatch('upload-1', {
          files: attachedFiles,
          attachFailures: 1
        })
        const { journeyId, discard } = await stalePage([batch])
        routeFetch((path) =>
          path.endsWith('/document-sets')
            ? () => new Response(null, { status: 503 })
            : null
        )

        const response = await discard()

        expect(response.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          response,
          'We could not save your supporting documents. Try again later.'
        )
        expect(backendCalls()).toEqual([
          'POST /document-uploads/upload-1/document-sets'
        ])
        expect(await batches(journeyId)).toEqual([
          { ...batch, attachFailures: 2 }
        ])
      })

      test('keeps files that could not be detached and shows an error', async () => {
        const { journeyId, discard } = await stalePage([
          readyBatch('upload-1', { saved: true, files: attachedFiles })
        ])
        routeFetch((path, init) =>
          init.method === 'DELETE'
            ? () =>
                new Response(null, {
                  status: path.endsWith('/file-2') ? 503 : 204
                })
            : null
        )

        const response = await discard()

        expect(response.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          response,
          'We could not remove the document. Try again later.'
        )
        expect(await batches(journeyId)).toEqual([
          readyBatch('upload-1', {
            saved: true,
            files: [attachedFiles[1]],
            pendingRemovalFileIds: ['file-2']
          })
        ])
      })

      test('marks pending files removed so they are sent with removed: true', async () => {
        const { jar, journeyId, discard } = await stalePage([
          pendingBatch([catchCertificate, invoice])
        ])

        const response = await discard()

        expect(response.statusCode).toBe(303)
        expect(backendCalls()).toEqual([])
        expect(
          await server.app.supportingDocumentUploads.get(journeyId)
        ).toEqual([
          expect.objectContaining({
            uploadId: 'upload-1',
            status: 'pending',
            removedFileIds: ['file-1', 'file-2']
          })
        ])

        fetch
          .mockResolvedValueOnce(
            Response.json({
              uploadStatus: 'ready',
              form: {
                file: [
                  { ...catchCertificate, fileStatus: 'complete' },
                  { ...invoice, fileStatus: 'complete' }
                ]
              }
            })
          )
          .mockResolvedValueOnce(new Response(null, { status: 201 }))
        const page = await openPage(jar)

        expect(page.$('table tbody tr')).toHaveLength(0)
        const [, init] = fetch.mock.calls.find(([input]) =>
          String(input).endsWith('/document-sets')
        )
        expect(
          JSON.parse(init.body).files.map(({ fileId, removed }) => ({
            fileId,
            removed
          }))
        ).toEqual([
          { fileId: 'file-1', removed: true },
          { fileId: 'file-2', removed: true }
        ])
      })
    })

    describe('overlapping requests for one draft', () => {
      const packingList = { fileId: 'file-3', filename: 'packing-list.pdf' }
      let originalUpdate

      beforeEach(() => {
        originalUpdate = server.app.supportingDocumentUploads.update
      })

      afterEach(() => {
        server.app.supportingDocumentUploads.update = originalUpdate
      })

      function deferred() {
        let release
        const promise = new Promise((resolve) => {
          release = resolve
        })
        return { promise, resolve: release }
      }

      test('keeps the first no-JavaScript timestamp across overlapping returns', async () => {
        const jar = {}
        await saveTransportAndCommodity(jar)
        await openPage(jar)
        const firstRequested = deferred()
        const secondRequested = deferred()
        const pending = deferred()
        const ready = deferred()
        fetch
          .mockImplementationOnce(() => {
            firstRequested.resolve()
            return pending.promise
          })
          .mockImplementationOnce(() => {
            secondRequested.resolve()
            return ready.promise
          })
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
          const t1 = '2026-07-02T09:10:30.000Z'
          vi.setSystemTime(new Date(t1))
          const path = `${url}?uploadId=upload-1`
          const earlier = openPage(jar, path)
          await firstRequested.promise
          vi.setSystemTime(new Date('2026-07-02T09:11:00.000Z'))
          const later = openPage(jar, path)
          await secondRequested.promise
          pending.resolve(noScriptStatus('pending'))
          expect((await earlier).statuses()).toEqual(['Uploading'])
          fetch.mockResolvedValueOnce(new Response(null, { status: 201 }))
          ready.resolve(noScriptStatus('ready'))
          const page = await later
          expect(page.statuses()).toEqual(['Uploaded'])
          expect
            .soft(page.$('tbody [data-timestamp]').text().trim())
            .toBe('02/07/2026 10:10')
          expect(
            JSON.parse(documentSetCalls()[0][1].body).files[0].uploadStartedAt
          ).toBe(t1)
        } finally {
          vi.useRealTimers()
        }
      })

      // Holds the next request's cache write until released, so another request can finish first.
      function holdNextWrite() {
        const store = server.app.supportingDocumentUploads
        const reached = deferred()
        const released = deferred()
        store.update = async (...args) => {
          store.update = originalUpdate
          reached.resolve()
          await released.promise
          return originalUpdate(...args)
        }
        return { reached: reached.promise, release: released.resolve }
      }

      // Models the BE contract: one write-once set per upload, identical replays and idempotent deletes.
      function fakeBackend(committed = {}) {
        const sets = new Map(
          Object.entries(committed).map(([uploadId, files]) => [
            uploadId,
            {
              payload: null,
              files: files.map(({ fileId }) => ({ fileId, attached: true }))
            }
          ])
        )
        const ready = new Map()
        const held = new Map()
        let failSetWrites = 0
        const respond = fetch.getMockImplementation()
        fetch.mockImplementation(async (input, init = {}) => {
          const target = String(input)
          const poll = target.match(/\/uploads\/([^/]+)\/poll/)
          if (poll) {
            if (!ready.has(poll[1])) {
              return Response.json({ uploadStatus: 'initiated' })
            }
            return Response.json({
              uploadStatus: 'ready',
              form: {
                uploadStartedAt: '2026-07-02T09:10:00.000Z',
                file: ready
                  .get(poll[1])
                  .map((file) => ({ ...file, fileStatus: 'complete' }))
              }
            })
          }
          const { pathname } = new URL(input)
          const setWrite = pathname.match(
            /^\/document-uploads\/([^/]+)\/document-sets$/
          )
          if (setWrite) {
            const uploadId = setWrite[1]
            const payload = JSON.stringify(JSON.parse(init.body).files)
            const existing = sets.get(uploadId)
            let status = 201
            if (!existing) {
              sets.set(uploadId, {
                payload,
                files: JSON.parse(payload).map(
                  ({ fileId, fileStatus, removed }) => ({
                    fileId,
                    attached: fileStatus === 'complete' && !removed
                  })
                )
              })
            } else {
              status = existing.payload === payload ? 200 : 409
            }
            const hold = held.get(uploadId)
            if (hold) {
              held.delete(uploadId)
              hold.arrived.resolve()
              await hold.released.promise
            }
            if (failSetWrites > 0) {
              failSetWrites -= 1
              return new Response(null, { status: 503 })
            }
            return new Response(null, { status })
          }
          const removal = pathname.match(
            /^\/document-uploads\/([^/]+)\/document-sets\/files\/([^/]+)$/
          )
          if (removal) {
            const file = sets
              .get(removal[1])
              ?.files.find(({ fileId }) => fileId === removal[2])
            if (!file?.attached) {
              return new Response(null, { status: 404 })
            }
            file.attached = false
            return new Response(null, { status: 204 })
          }
          return respond(input, init)
        })
        return {
          uploaderReady(uploadId, files) {
            ready.set(uploadId, files)
          },
          // The set commits, but its response is held until released.
          holdSetWrite(uploadId) {
            const hold = { arrived: deferred(), released: deferred() }
            held.set(uploadId, hold)
            return {
              arrived: hold.arrived.promise,
              release: hold.released.resolve
            }
          },
          failNextSetWrites(count) {
            failSetWrites = count
          },
          attached: () =>
            [...sets.entries()].flatMap(([uploadId, set]) =>
              set.files
                .filter(({ attached }) => attached)
                .map(({ fileId }) => `${uploadId}/${fileId}`)
            )
        }
      }

      const pendingUpload = (uploadId, files) =>
        pendingBatch(files, {
          uploadId,
          statusUrl: `/uploads/${uploadId}/poll`
        })
      const savedUpload = (uploadId, files) =>
        readyBatch(uploadId, {
          saved: true,
          files: files.map((file) => ({ ...file, status: 'accepted' }))
        })

      function poll(jar, uploadId) {
        return server.inject({
          method: 'GET',
          url: `${url}/status/${uploadId}`,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })
      }

      async function uploadedRows(jar, journeyId) {
        const page = await openPage(jar, `${url}?check=1&draftId=${journeyId}`)
        return page
          .$('table tbody tr')
          .toArray()
          .filter(
            (row) => page.$(row).find('td').first().text().trim() === 'Uploaded'
          )
          .map((row) => page.$(row).find('th').text().trim())
      }

      test.each(['upload-1/file-1', 'upload-1'])(
        'blocks Continue after deleting the only document via %s if cache cleanup is contended',
        async (path) => {
          const backend = fakeBackend({ 'upload-1': [catchCertificate] })
          const { jar, journeyId } = await seed([
            savedUpload('upload-1', [catchCertificate])
          ])
          const page = await openPage(jar)
          const store = server.app.supportingDocumentUploads
          store.update = async (...args) => {
            if (!backend.attached().length) {
              throw new UploadStoreContentionError(journeyId)
            }
            return originalUpdate(...args)
          }

          const removal = await remove(jar, journeyId, page.crumb, path)
          expect(removal.statusCode).toBe(503)
          expect(backend.attached()).toEqual([])

          // Continue cannot confirm the removal while the cache stays contended.
          const continued = await saveAndContinue(
            jar,
            journeyId,
            page.crumb,
            page.visitId
          )
          expect(continued.statusCode).toBe(503)
          expectUploadPageWithServiceError(
            continued,
            'We could not save your supporting documents. Try again later.'
          )
          expect(load(removal.payload)('table tbody tr')).toHaveLength(0)

          store.update = originalUpdate
          fetch.mockClear()
          const retried = await openPage(jar)
          expect(retried.response.statusCode).toBe(200)
          expect(retried.statuses()).toEqual([])
          const deletes = fetch.mock.calls.filter(
            ([, init]) => init.method === 'DELETE'
          )
          expect(deletes).toHaveLength(1)
          const index = fetch.mock.calls.indexOf(deletes[0])
          expect((await fetch.mock.results[index].value).status).toBe(404)
          expect(
            (await server.app.supportingDocumentUploads.get(journeyId)).some(
              ({ uploadId }) => uploadId === 'upload-1'
            )
          ).toBe(false)
        }
      )

      test.each(['status check', 'Remove'])(
        'blocks Continue until a removal is confirmed, then resumes it on %s',
        async (retry) => {
          const files = [catchCertificate, invoice]
          const backend = fakeBackend({ 'upload-1': files })
          const { jar, journeyId } = await seed([
            savedUpload('upload-1', files)
          ])
          const page = await openPage(jar)
          const store = server.app.supportingDocumentUploads
          store.update = async (...args) => {
            if (backend.attached().length === 1) {
              throw new UploadStoreContentionError(journeyId)
            }
            return originalUpdate(...args)
          }

          const first = await remove(
            jar,
            journeyId,
            page.crumb,
            'upload-1/file-1'
          )
          expect(first.statusCode).toBe(503)
          expect(load(first.payload)('#uploaded-documents-count').text()).toBe(
            '1 document uploaded'
          )
          const continued = await saveAndContinue(
            jar,
            journeyId,
            page.crumb,
            page.visitId
          )
          expect(continued.statusCode).toBe(503)
          expectUploadPageWithServiceError(
            continued,
            'We could not save your supporting documents. Try again later.'
          )

          store.update = originalUpdate
          const response =
            retry === 'Remove'
              ? await remove(jar, journeyId, page.crumb, 'upload-1/file-1')
              : await poll(jar, 'upload-1')
          expect(response.statusCode).toBe(retry === 'Remove' ? 303 : 200)
          const [batch] = await store.get(journeyId)
          expect(batch.files.map(({ fileId }) => fileId)).toEqual(['file-2'])
          expect(batch.pendingRemovalFileIds).toBeUndefined()
          expect(backend.attached()).toEqual(['upload-1/file-2'])
        }
      )

      test('keeps a pending file removed when polling attaches its batch during Remove', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [catchCertificate, invoice])
        const { jar, journeyId } = await seed([
          pendingUpload('upload-1', [catchCertificate, invoice])
        ])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const removing = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        expect((await poll(jar, 'upload-1')).statusCode).toBe(200)
        write.release()

        expect((await removing).statusCode).toBe(303)
        expect(await uploadedRows(jar, journeyId)).toEqual([invoice.filename])
        expect(backend.attached()).toEqual(['upload-1/file-2'])
      })

      test('detaches a file removed while its attachment request is in flight', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [catchCertificate, invoice])
        const setWrite = backend.holdSetWrite('upload-1')
        const { jar, journeyId } = await seed([
          pendingUpload('upload-1', [catchCertificate, invoice])
        ])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const removing = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        const polling = poll(jar, 'upload-1')
        await setWrite.arrived
        write.release()
        expect((await removing).statusCode).toBe(303)
        setWrite.release()
        expect((await polling).statusCode).toBe(200)

        expect(await uploadedRows(jar, journeyId)).toEqual([invoice.filename])
        expect(backend.attached()).toEqual(['upload-1/file-2'])
      })

      test('keeps both removal markers when two pending files are removed together', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [
          catchCertificate,
          invoice,
          packingList
        ])
        const { jar, journeyId } = await seed([
          pendingUpload('upload-1', [catchCertificate, invoice, packingList])
        ])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const first = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1/file-2'))
            .statusCode
        ).toBe(303)
        write.release()
        expect((await first).statusCode).toBe(303)

        const [batch] =
          await server.app.supportingDocumentUploads.get(journeyId)
        expect([...batch.removedFileIds].sort()).toEqual(['file-1', 'file-2'])
        expect(await uploadedRows(jar, journeyId)).toEqual([
          packingList.filename
        ])
        expect(backend.attached()).toEqual(['upload-1/file-3'])
      })

      test('does not restore a saved file removed by an overlapping Remove', async () => {
        const files = [catchCertificate, invoice, packingList]
        const backend = fakeBackend({ 'upload-1': files })
        const { jar, journeyId } = await seed([savedUpload('upload-1', files)])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const first = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1/file-2'))
            .statusCode
        ).toBe(303)
        write.release()
        expect((await first).statusCode).toBe(303)

        expect(await uploadedRows(jar, journeyId)).toEqual([
          packingList.filename
        ])
        expect(backend.attached()).toEqual(['upload-1/file-3'])
      })

      test('reports a saved file removal that failed while Continue was checking an upload picker', async () => {
        const files = [catchCertificate, invoice]
        fakeBackend({ 'upload-1': files })
        const { jar, journeyId } = await seed([savedUpload('upload-1', files)])
        const page = await openPage(jar)
        const backendFetch = fetch.getMockImplementation()
        const checking = deferred()
        const resume = deferred()
        let holdCheck = true
        fetch.mockImplementation(async (input, init = {}) => {
          if (holdCheck && new URL(input).pathname.endsWith('/poll')) {
            holdCheck = false
            checking.resolve()
            await resume.promise
          }
          if (init.method === 'DELETE') {
            return new Response(null, { status: 503 })
          }
          return backendFetch(input, init)
        })
        const deletes = () =>
          fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE')

        const continuing = saveAndContinue(
          jar,
          journeyId,
          page.crumb,
          page.visitId
        )
        await checking.promise
        const removed = await remove(
          jar,
          journeyId,
          page.crumb,
          'upload-1/file-1'
        )
        expect(removed.statusCode).toBe(503)
        expect(deletes()).toHaveLength(1)
        resume.resolve()
        const response = await continuing

        expect(response.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          response,
          'We could not remove the document. Try again later.'
        )
        expect(deletes()).toHaveLength(2)
      })

      test('blocks Save and continue after the last documents are removed together', async () => {
        const files = [catchCertificate, invoice]
        const backend = fakeBackend({ 'upload-1': files })
        const { jar, journeyId } = await seed([savedUpload('upload-1', files)])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const first = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        await remove(jar, journeyId, page.crumb, 'upload-1/file-2')
        write.release()
        expect((await first).statusCode).toBe(303)

        const saved = await saveAndContinue(
          jar,
          journeyId,
          page.crumb,
          page.visitId
        )
        expect(saved.statusCode).toBe(400)
        expectUploadPageWithError(
          saved,
          'Upload at least one document successfully before continuing'
        )
        expect(backend.attached()).toEqual([])
      })

      test('keeps unrelated batches attached while another batch changes', async () => {
        const backend = fakeBackend({
          'upload-1': [catchCertificate, invoice]
        })
        backend.uploaderReady('upload-2', [packingList])
        const { jar, journeyId } = await seed([
          savedUpload('upload-1', [catchCertificate, invoice]),
          pendingUpload('upload-2', [packingList])
        ])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const removing = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        expect((await poll(jar, 'upload-2')).statusCode).toBe(200)
        write.release()
        expect((await removing).statusCode).toBe(303)

        const records =
          await server.app.supportingDocumentUploads.get(journeyId)
        expect(
          records.map(({ uploadId, status, saved }) => ({
            uploadId,
            status,
            saved
          }))
        ).toEqual([
          { uploadId: 'upload-1', status: 'ready', saved: true },
          { uploadId: 'upload-2', status: 'ready', saved: true },
          { uploadId: 'upload-3', status: 'initiated', saved: undefined }
        ])
        expect(records[0].files.map(({ fileId }) => fileId)).toEqual(['file-2'])
        expect(backend.attached()).toEqual([
          'upload-1/file-2',
          'upload-2/file-3'
        ])
      })

      test('deletes every file when Discard overlaps the batch being attached', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [catchCertificate, invoice])
        const { jar, journeyId } = await seed([
          pendingUpload('upload-1', [catchCertificate, invoice])
        ])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const discarding = remove(jar, journeyId, page.crumb, 'upload-1')
        await write.reached
        expect((await poll(jar, 'upload-1')).statusCode).toBe(200)
        write.release()

        expect((await discarding).statusCode).toBe(303)
        expect(
          (await server.app.supportingDocumentUploads.get(journeyId)).map(
            ({ uploadId }) => uploadId
          )
        ).toEqual(['upload-2'])
        expect(backend.attached()).toEqual([])
      })

      test('keeps the file visible and retryable if confirmation fails after the batch became ready', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [catchCertificate, invoice])
        const { jar, journeyId } = await seed([
          pendingUpload('upload-1', [catchCertificate, invoice])
        ])
        const page = await openPage(jar)

        // The polling write commits but its response is lost, then the confirmation fails too.
        backend.failNextSetWrites(2)
        const write = holdNextWrite()
        const removing = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        await poll(jar, 'upload-1')
        write.release()

        const failed = await removing
        expect(failed.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          failed,
          'We could not save your supporting documents. Try again later.'
        )
        const [batch] =
          await server.app.supportingDocumentUploads.get(journeyId)
        expect(batch).toMatchObject({ status: 'ready' })
        expect(batch.saved).toBeUndefined()
        expect(batch.removedFileIds).toBeUndefined()

        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1/file-1'))
            .statusCode
        ).toBe(303)
        expect(await uploadedRows(jar, journeyId)).toEqual([invoice.filename])
        expect(backend.attached()).toEqual(['upload-1/file-2'])
      })

      test('returns a retryable error without changing uploads when the cache stays contended', async () => {
        const files = [catchCertificate, invoice]
        const backend = fakeBackend({ 'upload-1': files })
        backend.uploaderReady('upload-2', [packingList])
        const { jar, journeyId } = await seed([
          savedUpload('upload-1', files),
          pendingUpload('upload-2', [packingList])
        ])
        const page = await openPage(jar)
        const before = await server.app.supportingDocumentUploads.get(journeyId)
        server.app.supportingDocumentUploads.update = async () => {
          throw new UploadStoreContentionError(journeyId)
        }

        const removed = await remove(
          jar,
          journeyId,
          page.crumb,
          'upload-1/file-1'
        )
        expect(removed.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          removed,
          'We could not save your supporting documents. Try again later.'
        )
        expect(backend.attached()).toEqual([
          'upload-1/file-1',
          'upload-1/file-2'
        ])
        const polled = await poll(jar, 'upload-2')
        expect(polled.statusCode).toBe(503)
        expect(JSON.parse(polled.payload)).toEqual({
          message:
            'We could not save your supporting documents. Try again later.'
        })

        server.app.supportingDocumentUploads.update = originalUpdate
        expect(
          await server.app.supportingDocumentUploads.get(journeyId)
        ).toEqual(before)
        // The failed marker write never called DELETE, so retry the Remove.
        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1/file-1'))
            .statusCode
        ).toBe(303)
        expect((await poll(jar, 'upload-2')).statusCode).toBe(200)
        expect((await uploadedRows(jar, journeyId)).toSorted()).toEqual([
          invoice.filename,
          packingList.filename
        ])
        expect(backend.attached()).toEqual([
          'upload-1/file-2',
          'upload-2/file-3'
        ])
      })

      test('fails the request instead of offering a retry when the upload cache is unavailable', async () => {
        const backend = fakeBackend({ 'upload-1': [catchCertificate] })
        const { jar, journeyId } = await seed([
          savedUpload('upload-1', [catchCertificate])
        ])
        const page = await openPage(jar)
        server.app.supportingDocumentUploads.update = async () => {
          throw new Error('Redis connection lost')
        }

        const response = await remove(
          jar,
          journeyId,
          page.crumb,
          'upload-1/file-1'
        )

        expect(response.statusCode).toBe(500)
        const $ = load(response.payload)
        expect($('main p').text().trim()).toBe('Something went wrong')
        expect($('table[data-upload-table]')).toHaveLength(0)
        expect(backend.attached()).toEqual(['upload-1/file-1'])
      })

      test('sends one DELETE when the same saved file is removed twice at once', async () => {
        const files = [catchCertificate, invoice]
        const backend = fakeBackend({ 'upload-1': files })
        const { jar, journeyId } = await seed([savedUpload('upload-1', files)])
        const page = await openPage(jar)
        fetch.mockClear()

        const write = holdNextWrite()
        const first = remove(jar, journeyId, page.crumb, 'upload-1/file-1')
        await write.reached
        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1/file-1'))
            .statusCode
        ).toBe(303)
        write.release()
        expect((await first).statusCode).toBe(303)

        expect(
          fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE')
        ).toHaveLength(1)
        expect(await uploadedRows(jar, journeyId)).toEqual([invoice.filename])
        expect(backend.attached()).toEqual(['upload-1/file-2'])
      })

      test('deletes the attached files when Remove of an upload with no files listed yet overlaps its attachment', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [catchCertificate, invoice])
        const { jar, journeyId } = await seed([pendingUpload('upload-1', [])])
        const page = await openPage(jar)

        const write = holdNextWrite()
        const discarding = remove(jar, journeyId, page.crumb, 'upload-1')
        await write.reached
        expect((await poll(jar, 'upload-1')).statusCode).toBe(200)
        expect(backend.attached()).toEqual([
          'upload-1/file-1',
          'upload-1/file-2'
        ])
        write.release()

        expect((await discarding).statusCode).toBe(303)
        expect(backend.attached()).toEqual([])
        expect(
          (await server.app.supportingDocumentUploads.get(journeyId)).map(
            ({ uploadId }) => uploadId
          )
        ).toEqual(['upload-2'])
      })

      test('reports an upload removed during its status check as lost without attaching it', async () => {
        const backend = fakeBackend()
        backend.uploaderReady('upload-1', [catchCertificate])
        const { jar, journeyId } = await seed([pendingUpload('upload-1', [])])
        const page = await openPage(jar)
        const statusRequested = deferred()
        const statusHeld = deferred()
        const respond = fetch.getMockImplementation()
        fetch.mockImplementationOnce(async (input, init) => {
          statusRequested.resolve()
          await statusHeld.promise
          return respond(input, init)
        })

        const polling = poll(jar, 'upload-1')
        await statusRequested.promise
        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1')).statusCode
        ).toBe(303)
        statusHeld.resolve()

        const polled = await polling
        expect(polled.statusCode).toBe(200)
        expect(polled.result).toEqual({ status: 'lost', fileStatuses: [] })
        expect(backend.attached()).toEqual([])
        expect(
          (await server.app.supportingDocumentUploads.get(journeyId)).map(
            ({ uploadId }) => uploadId
          )
        ).toEqual(['upload-2'])
      })

      test('keeps a Remove made while another request was restoring documents from the backend', async () => {
        const files = [catchCertificate, invoice]
        const backend = fakeBackend({ 'upload-1': files })
        const { jar, journeyId } = await seed([])
        const page = await openPage(jar)
        await server.app.supportingDocumentUploads.set(journeyId, [])
        const respond = fetch.getMockImplementation()
        const restoreRequested = deferred()
        const restoreHeld = deferred()
        let restores = 0
        fetch.mockImplementation(async (input, init) => {
          if (!new URL(input).pathname.endsWith('/documents')) {
            return respond(input, init)
          }
          const documents = files
            .filter(({ fileId }) =>
              backend.attached().includes(`upload-1/${fileId}`)
            )
            .map((file) => ({ ...file, uploadId: 'upload-1' }))
          restores += 1
          if (restores === 1) {
            restoreRequested.resolve()
            await restoreHeld.promise
          }
          return Response.json({ documents })
        })

        const loading = openPage(jar)
        await restoreRequested.promise
        expect(
          (await remove(jar, journeyId, page.crumb, 'upload-1/file-1'))
            .statusCode
        ).toBe(303)
        restoreHeld.resolve()

        const loaded = await loading
        expect(loaded.response.statusCode).toBe(200)
        expect(
          loaded
            .$('tbody th')
            .toArray()
            .map((cell) => loaded.$(cell).text().trim())
        ).toEqual([invoice.filename])
        expect(loaded.count()).toBe('1 document uploaded')
        expect(backend.attached()).toEqual(['upload-1/file-2'])
      })
    })
  })

  describe('saved documents', () => {
    const savedBatch = {
      uploadId: 'upload-1',
      status: 'ready',
      saved: true,
      files: [
        { ...catchCertificate, status: 'accepted' },
        { ...invoice, status: 'accepted' }
      ]
    }

    test.each([
      ['still fails', 503, 503],
      ['succeeds', 204, 303]
    ])(
      'settles a pending saved-file removal before continuing when DELETE %s',
      async (_label, deleteStatus, expectedStatus) => {
        const jar = {}
        const journeyId = await saveTransportAndCommodity(jar)
        await server.app.supportingDocumentUploads.set(journeyId, [
          { ...savedBatch, pendingRemovalFileIds: ['file-1'] }
        ])
        const defaultFetch = fetch.getMockImplementation()
        let deleteResponse = 503
        fetch.mockImplementation(async (input, init) =>
          init?.method === 'DELETE'
            ? new Response(null, { status: deleteResponse })
            : defaultFetch(input, init)
        )
        const page = await server.inject({
          method: 'GET',
          url,
          auth,
          headers: { cookie: cookieHeader(jar) }
        })
        receiveCookies(jar, page)
        deleteResponse = deleteStatus
        fetch.mockClear()

        const response = await server.inject({
          method: 'POST',
          url,
          auth,
          headers: { cookie: cookieHeader(jar) },
          payload: {
            crumb: load(page.payload)('form input[name="crumb"]').val(),
            journeyId
          }
        })

        expect(
          fetch.mock.calls.filter(([, init]) => init?.method === 'DELETE')
        ).toHaveLength(1)
        expect(response.statusCode).toBe(expectedStatus)
        if (expectedStatus === 303) {
          expect(response.headers.location).toBe(
            '/notification/review-extracted-information'
          )
        } else {
          expectUploadPageWithServiceError(
            response,
            'We could not remove the document. Try again later.'
          )
        }
      }
    )

    async function postRemove(path, records) {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await server.app.supportingDocumentUploads.set(journeyId, records)
      const page = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      receiveCookies(jar, page)
      fetch.mockClear()
      const response = await server.inject({
        method: 'POST',
        url: `${url}/remove/${path}`,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: {
          crumb: load(page.payload)('form input[name="crumb"]').val(),
          journeyId
        }
      })
      return {
        response,
        records: await server.app.supportingDocumentUploads.get(journeyId)
      }
    }

    test('removes a saved file through the backend before updating the batch', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 204 }))

      const { response, records } = await postRemove('upload-1/file-1', [
        savedBatch
      ])

      expect(fetch).toHaveBeenCalledTimes(1)
      const [requestUrl, request] = fetch.mock.calls[0]
      expect(requestUrl.pathname).toBe(
        '/document-uploads/upload-1/document-sets/files/file-1'
      )
      expect(requestUrl.searchParams.get('organisationId')).toBe(
        auth.credentials.organisationId
      )
      expect(request.method).toBe('DELETE')
      expect(request.body).toBeUndefined()
      expect(response.statusCode).toBe(303)
      expect(records).toEqual([
        { ...savedBatch, files: [{ ...invoice, status: 'accepted' }] }
      ])
    })

    test('treats a file the backend no longer holds as removed', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 404 }))

      const { response, records } = await postRemove('upload-1/file-1', [
        savedBatch
      ])

      expect(response.statusCode).toBe(303)
      expect(records[0].files).toEqual([{ ...invoice, status: 'accepted' }])
    })

    test.each([
      [
        'backend error',
        () => Promise.resolve(new Response(null, { status: 409 }))
      ],
      ['network error', () => Promise.reject(new Error('Network unavailable'))]
    ])(
      'keeps the file pending removal and shows an error when DELETE returns a %s',
      async (_label, fail) => {
        fetch.mockImplementation(fail)

        const { response, records } = await postRemove('upload-1/file-1', [
          savedBatch
        ])

        const $ = load(response.payload)
        expect(response.statusCode).toBe(503)
        expectUploadPageWithServiceError(
          response,
          'We could not remove the document. Try again later.'
        )
        const row = $('[data-file-key="upload-1/file-1"]').closest('tr')
        expect(row.find('.govuk-tag').text().trim()).toBe('Uploaded')
        expect(row.find('form[data-upload-removal]').attr('action')).toBe(
          `${url}/remove/upload-1/file-1`
        )
        expect(records).toEqual([
          { ...savedBatch, pendingRemovalFileIds: ['file-1'] }
        ])
      }
    )

    test('shows a file selector for a new upload, not the existing picker, after Remove fails', async () => {
      const defaultFetch = fetch.getMockImplementation()
      fetch.mockImplementation(async (input, init) =>
        init.method === 'DELETE'
          ? new Response(null, { status: 503 })
          : defaultFetch(input, init)
      )

      const { response } = await postRemove('saved-upload/file-1', [
        { ...savedBatch, uploadId: 'saved-upload' }
      ])

      expect(response.statusCode).toBe(503)
      const $ = load(response.payload)
      // The GET page's picker was upload-1; a session takes one submission.
      expect($('form[enctype="multipart/form-data"]').attr('action')).toBe(
        `${uploaderBaseUrl}/upload-and-scan/upload-2`
      )
      expect($('#choose-files')).toHaveLength(0)
    })

    test('keeps both files without deleting if confirmation fails again during removal', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 500 }))
      const { response, records } = await postRemove('upload-1/file-1', [
        { ...savedBatch, saved: undefined }
      ])

      expect(response.statusCode).toBe(503)
      expectUploadPageWithServiceError(
        response,
        'We could not save your supporting documents. Try again later.'
      )
      expect(callsBesidesPicker()).toEqual(['POST'])
      expect(records[0].files).toEqual(savedBatch.files)
    })

    test('reports a failed removal when polling a batch whose removal is still pending', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const pendingRemoval = {
        ...savedBatch,
        pendingRemovalFileIds: ['file-1']
      }
      await server.app.supportingDocumentUploads.set(journeyId, [
        pendingRemoval
      ])
      fetch.mockClear()
      fetch.mockResolvedValue(new Response(null, { status: 503 }))

      const response = await server.inject({
        method: 'GET',
        url: `${url}/status/upload-1`,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })

      expect(response.statusCode).toBe(503)
      expect(response.result).toEqual({
        message: 'We could not remove the document. Try again later.'
      })
      expect(
        fetch.mock.calls.map(([input, init]) => [
          init.method,
          new URL(input).pathname
        ])
      ).toEqual([
        ['DELETE', '/document-uploads/upload-1/document-sets/files/file-1']
      ])
      expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
        [pendingRemoval]
      )
    })

    test('keeps an earlier failed removal pending when another file in the batch is removed', async () => {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      const batch = { ...savedBatch, uploadId: 'saved-upload' }
      await server.app.supportingDocumentUploads.set(journeyId, [batch])
      const defaultFetch = fetch.getMockImplementation()
      let deleteStatus = 503
      fetch.mockImplementation(async (input, init) =>
        init?.method === 'DELETE'
          ? new Response(null, { status: deleteStatus })
          : defaultFetch(input, init)
      )
      const page = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      receiveCookies(jar, page)
      const removeFile = (fileId) =>
        server.inject({
          method: 'POST',
          url: `${url}/remove/saved-upload/${fileId}`,
          auth,
          headers: { cookie: cookieHeader(jar) },
          payload: {
            crumb: load(page.payload)('form input[name="crumb"]').val(),
            journeyId
          }
        })
      const deletedPaths = () =>
        fetch.mock.calls
          .filter(([, init]) => init?.method === 'DELETE')
          .map(([input]) => new URL(input).pathname)

      expect((await removeFile('file-1')).statusCode).toBe(503)
      deleteStatus = 204
      fetch.mockClear()
      expect((await removeFile('file-2')).statusCode).toBe(303)

      expect(deletedPaths()).toEqual([
        '/document-uploads/saved-upload/document-sets/files/file-2'
      ])
      expect(
        (await server.app.supportingDocumentUploads.get(journeyId)).filter(
          ({ uploadId }) => uploadId === 'saved-upload'
        )
      ).toEqual([
        {
          ...batch,
          files: [{ ...catchCertificate, status: 'accepted' }],
          pendingRemovalFileIds: ['file-1']
        }
      ])

      fetch.mockClear()
      const refreshed = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      expect(refreshed.statusCode).toBe(200)
      expect(deletedPaths()).toEqual([
        '/document-uploads/saved-upload/document-sets/files/file-1'
      ])
      expect(load(refreshed.payload)('table tbody tr')).toHaveLength(0)
    })
  })
})
