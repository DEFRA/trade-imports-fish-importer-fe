import { load } from 'cheerio'
import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { notificationsClient } from '#/server/services/notifications/client.js'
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

const url = '/notification/upload-documents'
const uploaderBaseUrl = 'http://localhost:7337'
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
    role: 'importer',
    organisationId: 'test-org-north-quay-seafood'
  }
}

describe('upload supporting documents routes', () => {
  let server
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
    vi.resetAllMocks()
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async (input) =>
          new URL(input).pathname.endsWith('/document-uploads')
            ? new Response(null, { status: 201 })
            : Response.json(uploaderSession)
        )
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
      `form-action 'self' ${uploaderBaseUrl}`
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
    expect($.text()).toContain(
      'The Port Health Authority may ask for additional information if further evidence is needed.'
    )
    expect($.text()).not.toContain('Prototype only')
    const initiatePayload = JSON.parse(fetch.mock.calls[0][1].body)
    expect(initiatePayload).not.toHaveProperty('metadata')
    expect(initiatePayload.s3Path).toBe('notifications/GBN-FIS-26-AXN04')
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      new URL(
        `/notifications/${journeyId}/document-uploads`,
        config.get('notificationApiUrl')
      ),
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'content-type': 'application/json' })
      })
    )
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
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
      'Upload files in PDF, JPEG or PNG format. Maximum file size: 10MB per file.'
    )
    expect($('#uploaded-documents-count').text().trim()).toBe(
      '0 documents uploaded'
    )
    const startedAtField = uploadForm.find('input[name="uploadStartedAt"]')
    expect(startedAtField.attr('type')).toBe('hidden')
    expect(startedAtField.val()).toBe('')
    const noScriptUpload = uploadForm.find('button[data-upload-submit]')
    expect(noScriptUpload.text().trim()).toBe('Upload documents')
    expect(uploadForm.find('[data-upload-progress]').attr('role')).toBe(
      'status'
    )
    const $preview = load(
      `<table>${$('template[data-upload-preview]').html()}</table>`
    )
    expect($preview('.govuk-tag').text().trim()).toBe('Uploading')
    expect($preview('.govuk-tag').hasClass('govuk-tag--purple')).toBe(true)
    expect($preview('[data-upload-date]')).toHaveLength(1)
    expect($preview('button')).toHaveLength(0)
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

  test('keeps the page usable when automatic upload initiation fails', async () => {
    const jar = {}
    await saveTransportAndCommodity(jar)
    const originalMaxFileSize = config.get('cdpUploaderMaxFileSize')
    config.set('cdpUploaderMaxFileSize', 10000001)
    fetch.mockRejectedValueOnce(new Error('Uploader unavailable'))

    try {
      const response = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      const $ = load(response.payload)

      expect(response.statusCode).toBe(503)
      expect($('title').text()).toContain('Error: Supporting documents')
      expect($('.govuk-error-summary__title').text().trim()).toBe(
        'There is a problem'
      )
      const errorLink = $('.govuk-error-summary__list a')
      expect(errorLink.text()).toBe('We could not start the upload. Try again.')
      expect(errorLink.attr('href')).toBe('#choose-files')
      expect($('h1')).toHaveLength(1)
      expect(
        $('.govuk-error-summary').nextAll('h1, .govuk-caption-l')
      ).toHaveLength(2)
      expect($.text()).toContain('Maximum file size: 10001KB per file.')
      expect($('form[enctype="multipart/form-data"]')).toHaveLength(0)
      expect(
        $('form[action="/notification/upload-documents/initiate"]')
      ).toHaveLength(1)
      expect($('#choose-files').text()).toContain('Choose files')
    } finally {
      config.set('cdpUploaderMaxFileSize', originalMaxFileSize)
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
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.lastCall[0]).toBe(`${uploaderBaseUrl}${statusPath}`)
    }
  )

  test('marks returned and pending batches ready when no upload was completed', async () => {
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
    fetch
      .mockResolvedValueOnce(Response.json({ uploadStatus: 'initiated' }))
      .mockResolvedValueOnce(Response.json({ uploadStatus: 'initiated' }))

    const returned = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&returnId=return-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(returned.statusCode).toBe(200)
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'returned-upload', status: 'ready', files: [] },
      { uploadId: 'pending-upload', status: 'pending' }
    ])

    const checked = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&check=1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(checked.statusCode).toBe(200)
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'returned-upload', status: 'ready', files: [] },
      { uploadId: 'pending-upload', status: 'ready', files: [] }
    ])
  })

  test('marks old uploads expired and saves the changed status', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'old-upload',
        status: 'pending',
        startedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString()
      }
    ])

    const response = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })

    expect(response.statusCode).toBe(200)
    expect(load(response.payload)('table').text()).toContain('Expired')
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([{ uploadId: 'old-upload', status: 'expired' }])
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
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toMatchObject([
      { uploadId: 'returned-upload', status: 'pending', statusFailure: true }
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
      { uploadId: 'upload-3', status: 'pending', statusFailure: true }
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
    const { redirect } = JSON.parse(fetch.mock.calls[0][1].body)
    const returnUrl = new URL(redirect)
    const uploaderReturn = returnUrl.pathname + returnUrl.search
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
    fetch.mockResolvedValueOnce(Response.json(pending))
    const checking = await server.inject({
      method: 'GET',
      url: uploaderReturn,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(checking.statusCode).toBe(200)
    expect(returnUrl.searchParams.get('draftId')).toBe(journeyId)
    expect(fetch.mock.lastCall[0]).toBe(`${uploaderBaseUrl}${statusPath}`)
    const $checking = load(checking.payload)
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
    expect($checking('form[enctype="multipart/form-data"]')).toHaveLength(0)
    expect($checking('button').text()).not.toContain('Check upload status')
    const $noScripts = load(checking.payload, { scriptingEnabled: false })
    const manual = $noScripts('noscript form')
    expect(manual.attr('method')).toBe('get')
    expect(manual.find('input[name="draftId"]').val()).toBe(journeyId)
    expect(manual.find('input[name="check"]').val()).toBe('1')
    expect(manual.find('button').text().trim()).toBe('Check upload status')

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
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const $completed = load(completed.payload)
    const completedRows = $completed('table tbody tr')
    expect(completedRows).toHaveLength(2)
    expect(completedRows.first().text()).toContain('Uploaded')
    expect(completedRows.last().text()).toContain('The file is empty')
    expect(
      completedRows
        .toArray()
        .map((row) => $completed(row).find('td').eq(1).text().trim())
    ).toEqual(['11/12/2026 09:05', '11/12/2026 09:05'])
    expect($completed('noscript')).toHaveLength(0)
    const action = completedRows.first().find('td').last().find('form')
    expect(action.attr('action')).toBe(`${url}/remove/upload-1/file-1`)
    expect(action.find('button').attr('aria-label')).toBeUndefined()
    expect(action.find('button').text().trim()).toBe(
      `Remove ${catchCertificate.filename}`
    )
    expect(action.find('button .govuk-visually-hidden').text().trim()).toBe(
      catchCertificate.filename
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
      [
        '02/07/2026 10:10',
        '02/07/2026 10:10',
        '02/07/2026 10:10',
        '02/07/2026 10:20'
      ]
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

  test('keeps the absolute status URL server-side when starting another upload', async () => {
    const jar = {}
    const journeyId = await startJourney(jar)
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    const $ = load(page.payload)
    fetch.mockResolvedValueOnce(
      Response.json({ uploadStatus: 'ready', form: {} })
    )
    await server.inject({
      method: 'GET',
      url: `${url}?uploadId=upload-1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    const uploadUrl = `${uploaderBaseUrl}/upload-and-scan/upload-2`
    const statusUrl = 'https://uploader.example.test/status/upload-2'
    fetch.mockClear()
    fetch.mockResolvedValueOnce(
      Response.json({ uploadId: 'upload-2', uploadUrl, statusUrl })
    )

    const initiated = await server.inject({
      method: 'POST',
      url: `${url}/initiate`,
      auth,
      headers: { cookie: cookieHeader(jar), accept: 'application/json' },
      payload: {
        crumb: $('form input[name="crumb"]').val(),
        journeyId
      }
    })

    expect(initiated.statusCode).toBe(200)
    expect(initiated.result).toEqual({ uploadUrl })
    const initiatePayload = JSON.parse(fetch.mock.calls[0][1].body)
    expect(initiatePayload.s3Bucket).toBe(documentsBucket)
    expect(fetch.mock.lastCall[0].pathname).toBe(
      `/notifications/${journeyId}/document-uploads`
    )
    expect(JSON.parse(fetch.mock.lastCall[1].body)).toEqual({
      organisationId: auth.credentials.organisationId,
      uploadId: 'upload-2'
    })
    fetch.mockResolvedValueOnce(Response.json({ uploadStatus: 'pending' }))
    const status = await server.inject({
      method: 'GET',
      url: `${url}/status/upload-2`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })

    expect(status.statusCode).toBe(200)
    expect(fetch.mock.lastCall[0]).toBe(statusUrl)
  })

  test('redirects browser initiation to the page when an upload is already open', async () => {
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
    fetch.mockClear()
    const response = await server.inject({
      method: 'POST',
      url: `${url}/initiate`,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $('form input[name="crumb"]').val(),
        journeyId
      }
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(url)
    expect(fetch).not.toHaveBeenCalled()
    expect(
      await server.app.supportingDocumentUploads.get(journeyId)
    ).toHaveLength(1)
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
      const page = await server.inject({
        method: 'GET',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      receiveCookies(jar, page)
      const $ = load(page.payload)
      if (failure === 'CDP initiation') {
        fetch.mockRejectedValueOnce(new Error('Uploader unavailable'))
      } else {
        fetch
          .mockResolvedValueOnce(Response.json(uploaderSession))
          .mockResolvedValueOnce(new Response(null, { status: 503 }))
      }

      const response = await server.inject({
        method: 'POST',
        url: `${url}/initiate`,
        auth,
        headers: { cookie: cookieHeader(jar), accept: 'application/json' },
        payload: {
          crumb: $('form input[name="crumb"]').val(),
          journeyId
        }
      })

      expect(response.statusCode).toBe(500)
      expect(response.result).toEqual({
        message: 'We could not start the upload. Try again.'
      })
      expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
        readyUploads
      )
    }
  )

  test('shows an error summary when a form post cannot start an upload', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      { uploadId: 'ready-upload', status: 'ready', files: [] }
    ])
    const page = await server.inject({
      method: 'GET',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    receiveCookies(jar, page)
    fetch.mockRejectedValueOnce(new Error('Uploader unavailable'))

    const response = await server.inject({
      method: 'POST',
      url: `${url}/initiate`,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: load(page.payload)('form input[name="crumb"]').val(),
        journeyId
      }
    })
    const $ = load(response.payload)

    expect(response.statusCode).toBe(503)
    expect($('title').text()).toContain('Error: Supporting documents')
    expect($('.govuk-error-summary__list a').attr('href')).toBe('#choose-files')
    expect($('#choose-files').text()).toContain('Choose more files')
  })

  test('returns lost when the status route has no matching upload', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    const readyRecords = [
      { uploadId: 'ready-upload', status: 'ready', files: [] }
    ]
    await server.app.supportingDocumentUploads.set(journeyId, readyRecords)
    const checked = await server.inject({
      method: 'GET',
      url: `${url}?draftId=${journeyId}&check=1`,
      auth,
      headers: { cookie: cookieHeader(jar) }
    })
    expect(checked.statusCode).toBe(200)
    expect(fetch).not.toHaveBeenCalled()
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
      readyRecords
    )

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

    expect(response.statusCode).toBe(400)
    expect(load(response.payload)('[role="alert"]').text()).toContain(
      'supporting document'
    )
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
    const initiate = await server.inject({
      method: 'POST',
      url: `${url}/initiate`,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: {
        crumb: $transport('form input[name="crumb"]').val(),
        journeyId
      }
    })
    receiveCookies(jar, initiate)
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
    expect(initiate.statusCode).toBe(303)
    expect(initiate.headers.location).toBe('/notification/commodity-details')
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

    expect(response.statusCode).toBe(400)
    expect(load(response.payload)('[role="alert"]').text()).toContain('pending')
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
      }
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
      { uploadId: 'pending-upload', status: 'pending' }
    ])

    await remove('ready-upload/file-1')
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual([
      { uploadId: 'pending-upload', status: 'pending', files: [] }
    ])

    await remove('pending-upload')
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
      []
    )
  })

  test('does not restore a batch removed while its status is being checked', async () => {
    const jar = {}
    const journeyId = await saveTransportAndCommodity(jar)
    await server.app.supportingDocumentUploads.set(journeyId, [
      {
        uploadId: 'upload-1',
        status: 'pending',
        statusUrl: `${uploaderBaseUrl}/status/upload-1`,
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
    const crumb = load(page.payload)('form input[name="crumb"]').val()
    const statusResult = Promise.withResolvers()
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
      expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
        []
      )
    } finally {
      statusResult.resolve(Response.json({ uploadStatus: 'pending' }))
    }

    const result = await checking
    expect(result.statusCode).toBe(200)
    expect(result.result).toEqual({ status: 'lost', fileStatuses: [] })
    expect(await server.app.supportingDocumentUploads.get(journeyId)).toEqual(
      []
    )
  })

  test('does not save uploads from a stale journey form', async () => {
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
    await saveTransportAndCommodity(jar)
    fetch.mockClear()

    const response = await server.inject({
      method: 'POST',
      url,
      auth,
      headers: { cookie: cookieHeader(jar) },
      payload: { crumb, journeyId: oldJourneyId }
    })

    expect(response.statusCode).toBe(303)
    expect(response.headers.location).toBe(url)
    expect(fetch).not.toHaveBeenCalled()
  })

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
    const readyBatch = (uploadId = 'upload-1', extra = {}) => ({
      uploadId,
      status: 'ready',
      uploadedAt: '2026-12-11T10:10:00.000Z',
      files: [
        { ...catchCertificate, status: 'accepted', fileStatus: 'complete' }
      ],
      ...extra
    })

    async function openPage(jar, path = url) {
      const response = await server.inject({
        method: 'GET',
        url: path,
        auth,
        headers: { cookie: cookieHeader(jar) }
      })
      receiveCookies(jar, response)
      const $ = load(response.payload)
      return {
        response,
        $,
        statuses: () =>
          $('table tbody tr')
            .toArray()
            .map((row) => $(row).find('td').first().text().trim()),
        count: () => $('#uploaded-documents-count').text().trim(),
        error: () => $('.govuk-error-summary__list').text().trim(),
        crumb: $('form input[name="crumb"]').val()
      }
    }

    async function saveAndContinue(jar, journeyId, crumb) {
      return server.inject({
        method: 'POST',
        url,
        auth,
        headers: { cookie: cookieHeader(jar) },
        payload: { crumb, journeyId }
      })
    }

    async function seed(records) {
      const jar = {}
      const journeyId = await saveTransportAndCommodity(jar)
      await server.app.supportingDocumentUploads.set(journeyId, records)
      fetch.mockClear()
      return { jar, journeyId }
    }

    test('attaches a batch when CDP reports ready and only then shows it as uploaded', async () => {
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
      expect(setRequest.body).not.toContain('uploadStartedAt')
      expect(setRequest.body).not.toContain('removed')
      expect(page.statuses()).toEqual([
        'Uploaded',
        expect.stringContaining('Rejected')
      ])
      expect(page.$('table tbody .govuk-tag').first().attr('class')).toContain(
        'govuk-tag--green'
      )
      expect(page.count()).toBe('1 document uploaded')

      fetch.mockClear()
      const response = await saveAndContinue(jar, journeyId, page.crumb)
      expect(response.statusCode).toBe(303)
      expect(response.headers.location).toBe(
        '/notification/review-extracted-information'
      )
      expect(fetch).not.toHaveBeenCalled()
    })

    test('attaches legacy file records using their uploader statuses', async () => {
      const startedAt = new Date().toISOString()
      const { jar } = await seed([
        {
          uploadId: 'legacy-accepted',
          status: 'accepted',
          fileId: 'legacy-file-1',
          filename: 'certificate.pdf',
          startedAt
        },
        {
          uploadId: 'legacy-rejected',
          status: 'rejected',
          fileId: 'legacy-file-2',
          filename: 'unsupported.txt',
          startedAt,
          errorMessage: 'The selected file must be a PDF, JPG or PNG'
        }
      ])
      fetch.mockResolvedValue(new Response(null, { status: 201 }))

      await openPage(jar)

      expect(
        documentSetCalls().map(([, request]) => JSON.parse(request.body).files)
      ).toEqual([
        [
          expect.objectContaining({
            fileId: 'legacy-file-1',
            fileStatus: 'complete'
          })
        ]
      ])
    })

    test('attaches a batch once and does not send it again', async () => {
      const { jar } = await seed([readyBatch()])
      fetch.mockResolvedValue(new Response(null, { status: 201 }))

      await openPage(jar)
      const page = await openPage(jar)

      expect(documentSetCalls()).toHaveLength(1)
      expect(page.statuses()).toEqual(['Uploaded'])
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
        const blocked = await saveAndContinue(jar, journeyId, first.crumb)
        expect(blocked.statusCode).toBe(400)

        fetch.mockResolvedValueOnce(new Response(null, { status: 200 }))
        const retried = await openPage(jar)

        const [firstAttempt, retry] = documentSetCalls()
        expect(retry[1].body).toBe(firstAttempt[1].body)
        expect(retried.statuses()).toEqual(['Uploaded'])
        expect(retried.count()).toBe('1 document uploaded')
      }
    )

    test('shows an error and blocks continuing when the retry also fails', async () => {
      const { jar, journeyId } = await seed([readyBatch()])
      fetch.mockResolvedValue(new Response(null, { status: 503 }))

      await openPage(jar)
      const page = await openPage(jar)

      expect(page.statuses()).toEqual(['Uploading'])
      expect(page.error()).toBe(
        'We could not save your supporting documents. Try again later.'
      )
      expect(page.$('[data-upload-status-id]')).toHaveLength(0)
      const blocked = await saveAndContinue(jar, journeyId, page.crumb)
      expect(blocked.statusCode).toBe(503)
      expect(load(blocked.payload)('[role="alert"]').text()).toContain(
        'We could not save your supporting documents. Try again later.'
      )
    })

    test('shows an error after a conflict without retrying it', async () => {
      const { jar } = await seed([readyBatch()])
      fetch.mockResolvedValue(new Response(null, { status: 409 }))

      const first = await openPage(jar)
      const second = await openPage(jar)

      expect(documentSetCalls()).toHaveLength(1)
      expect(first.error()).toBe(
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

    test('dates each file from its selection time, keeps it out of the set write and reuses it on retry', async () => {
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

      fetch.mockResolvedValueOnce(new Response(null, { status: 200 }))
      const retried = await openPage(jar)

      const [firstAttempt, retry] = documentSetCalls()
      expect(firstAttempt[1].body).not.toContain('uploadStartedAt')
      expect(retry[1].body).toBe(firstAttempt[1].body)
      expect(retried.statuses()).toEqual(['Uploaded', 'Uploaded'])
      expect(dates(retried)).toEqual(['02/07/2026 10:10', '02/07/2026 10:10'])
    })

    test.each([
      ['no-JavaScript upload', ''],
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
      'keeps the saved file and shows an error when removal returns a %s',
      async (_label, fail) => {
        fetch.mockImplementation(fail)

        const { response, records } = await postRemove('upload-1/file-1', [
          savedBatch
        ])

        const $ = load(response.payload)
        expect(response.statusCode).toBe(503)
        expect($('title').text()).toContain('Error:')
        expect($('.govuk-error-summary').text()).toContain(
          'We could not remove the document'
        )
        expect(records).toEqual([savedBatch])
      }
    )

    test('does not call the backend for a batch that has not been saved', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 500 }))
      const { response } = await postRemove('upload-1/file-1', [
        { ...savedBatch, saved: undefined }
      ])

      expect(response.statusCode).toBe(303)
      expect(fetch).not.toHaveBeenCalled()
    })
  })
})
