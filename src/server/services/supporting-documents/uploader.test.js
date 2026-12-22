import { config } from '#/config/config.js'
import { getUploadStatus, initiateUpload } from './uploader.js'
import { classifyUploadStatus } from './uploader.js'

const originalConfig = {
  cdpEnvironment: config.get('cdpEnvironment'),
  cdpUploaderUrl: config.get('cdpUploaderUrl'),
  cdpDocumentsBucket: config.get('cdpDocumentsBucket')
}

const initiateArgs = [
  'draft-1',
  'GBN-FIS-26-AXN04',
  '/notification/upload-documents'
]

beforeEach(() => {
  config.set('cdpEnvironment', 'local')
  config.set('cdpUploaderUrl', 'https://uploader.example.test')
  config.set('cdpDocumentsBucket', '')
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
  config.set('cdpEnvironment', originalConfig.cdpEnvironment)
  config.set('cdpUploaderUrl', originalConfig.cdpUploaderUrl)
  config.set('cdpDocumentsBucket', originalConfig.cdpDocumentsBucket)
})

describe('classifyUploadStatus', () => {
  test.each(['lost', 'initiated'])(
    'returns the %s status without file details',
    (uploadStatus) => {
      expect(classifyUploadStatus({ uploadStatus })).toEqual({
        status: uploadStatus
      })
    }
  )

  test('throws for an unknown upload status', () => {
    expect(() => classifyUploadStatus({ uploadStatus: 'unknown' })).toThrow(
      'CDP Uploader returned an unknown upload status'
    )
  })

  test('uses the safe message for a virus-rejected file', () => {
    const result = classifyUploadStatus({
      uploadStatus: 'ready',
      form: {
        file: {
          fileId: 'unsafe-file',
          filename: 'document.pdf',
          fileStatus: 'rejected',
          errorCode: 'FILE_VIRUS',
          errorMessage: 'The selected file contains a virus'
        }
      }
    })

    expect(result.files[0]).toMatchObject({
      status: 'rejected',
      errorMessage:
        'This file could not be uploaded. Try a different file, or contact us if this keeps happening'
    })
  })

  test.each([
    ['FILE_EMPTY', 'The selected file is empty'],
    ['FILE_TOO_LARGE', 'The selected file must be smaller than 10MB'],
    ['FILE_INVALID_TYPE', 'The selected file must be a PDF, JPEG or PNG'],
    [
      'FILE_UPLOAD_FAILED',
      'The selected file could not be uploaded – try again'
    ],
    ['FILE_DOWNLOAD_FAILED', 'The selected file could not be downloaded']
  ])(
    'maps %s to the supporting documents message',
    (errorCode, errorMessage) => {
      const result = classifyUploadStatus({
        uploadStatus: 'ready',
        form: {
          file: {
            fileId: 'rejected-file',
            filename: 'document.pdf',
            fileStatus: 'rejected',
            hasError: true,
            errorCode,
            errorMessage: 'Upstream diagnostic',
            s3Key: 'quarantine/rejected-file',
            s3Bucket: 'quarantine'
          }
        }
      })

      expect(result.files[0]).toMatchObject({
        status: 'rejected',
        errorCode,
        errorMessage,
        uploadFile: {
          fileStatus: 'rejected',
          errorCode,
          errorMessage
        }
      })
      expect(JSON.stringify(result.files[0].uploadFile)).not.toContain(
        'quarantine'
      )
      expect(result.files[0].uploadFile).not.toHaveProperty('s3Key')
      expect(result.files[0].uploadFile).not.toHaveProperty('s3Bucket')
    }
  )

  test('gives a rejected file with no error code or message the could-not-be-uploaded reason', () => {
    const result = classifyUploadStatus({
      uploadStatus: 'ready',
      form: {
        file: {
          fileId: 'rejected-file',
          filename: 'document.pdf',
          fileStatus: 'rejected',
          hasError: true
        }
      }
    })

    expect(result.files[0]).toMatchObject({
      status: 'rejected',
      errorMessage: 'The selected file could not be uploaded – try again',
      uploadFile: {
        errorMessage: 'The selected file could not be uploaded – try again'
      }
    })
  })

  test('takes each file status from CDP without re-checking its format', () => {
    const result = classifyUploadStatus({
      uploadStatus: 'pending',
      form: {
        files: [
          {
            fileId: 'mime-match',
            filename: 'document.bin',
            fileStatus: 'complete',
            detectedContentType: 'application/pdf'
          },
          {
            fileId: 'extension-match',
            filename: 'photo.JPG',
            fileStatus: 'complete',
            detectedContentType: 'application/octet-stream'
          },
          {
            fileId: 'unexpected-type',
            fileStatus: 'complete',
            s3Key: 'notifications/unexpected-type',
            s3Bucket: 'test-bucket',
            detectedContentType: 'text/plain'
          },
          {
            fileId: 'rejected-with-reason',
            filename: 'empty.pdf',
            fileStatus: 'rejected',
            errorCode: 'EMPTY',
            errorParams: { empty: true },
            errorMessage: 'The file is empty'
          },
          {
            fileId: 'rejected-without-reason',
            filename: 'unsafe.pdf',
            fileStatus: 'rejected'
          },
          {
            fileId: 'still-pending',
            filename: 'waiting.pdf',
            fileStatus: 'pending'
          },
          null,
          { fileId: 123, filename: 'invalid-id.pdf', fileStatus: 'complete' }
        ]
      }
    })

    expect(result.status).toBe('pending')
    expect(result.files.map(({ fileId, status }) => [fileId, status])).toEqual([
      ['mime-match', 'accepted'],
      ['extension-match', 'accepted'],
      ['unexpected-type', 'accepted'],
      ['rejected-with-reason', 'rejected'],
      ['rejected-without-reason', 'rejected'],
      ['still-pending', 'pending']
    ])
    expect(result.files[2]).not.toHaveProperty('errorMessage')
    expect(result.files[2].uploadFile).toMatchObject({
      fileStatus: 'complete',
      s3Key: 'notifications/unexpected-type',
      s3Bucket: 'test-bucket'
    })
    expect(result.files[3].errorMessage).toBe('The file is empty')
    expect(result.files[3].uploadFile).toMatchObject({
      errorCode: 'EMPTY',
      errorMessage: 'The file is empty'
    })
    expect(result.files[3].uploadFile).not.toHaveProperty('errorParams')
  })

  test('marks a ready upload ready only when every file is no longer pending', () => {
    expect(
      classifyUploadStatus({
        uploadStatus: 'ready',
        form: {
          files: [{ fileId: 'pending-file', fileStatus: 'pending' }]
        }
      })
    ).toMatchObject({ status: 'pending' })

    expect(classifyUploadStatus({ uploadStatus: 'ready' })).toEqual({
      status: 'ready',
      files: []
    })
  })

  describe('initiateUpload', () => {
    test.each([
      [
        'missing uploader URL',
        { cdpUploaderUrl: '' },
        'CDP Uploader URL is not configured'
      ],
      [
        'missing deployed bucket',
        { cdpEnvironment: 'dev' },
        'CDP Uploader S3 bucket is not configured'
      ]
    ])(
      'rejects with a configuration error for %s',
      async (_label, settings, message) => {
        for (const [key, value] of Object.entries(settings)) {
          config.set(key, value)
        }

        await expect(initiateUpload(...initiateArgs)).rejects.toThrow(message)
        expect(fetch).not.toHaveBeenCalled()
      }
    )

    test('throws when the uploader rejects initiation', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 503 }))

      await expect(initiateUpload(...initiateArgs)).rejects.toThrow(
        'CDP Uploader initiate failed with status 503'
      )
    })

    test('on CDP, sends a relative redirect and keeps the relative upload path for the browser', async () => {
      config.set('cdpEnvironment', 'dev')
      config.set('cdpUploaderUrl', 'https://uploader.example.test/')
      config.set('cdpDocumentsBucket', 'documents-bucket')
      fetch.mockResolvedValue(
        Response.json({
          uploadId: 'upload-1',
          uploadUrl: '/upload-and-scan/upload-1',
          statusUrl: 'https://uploader.example.test/status/upload-1'
        })
      )

      const result = await initiateUpload(...initiateArgs)

      expect(result).toMatchObject({
        uploadId: 'upload-1',
        uploadUrl: '/upload-and-scan/upload-1',
        statusUrl: 'https://uploader.example.test/status/upload-1'
      })
      expect(result.returnId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      )
      expect(fetch).toHaveBeenCalledWith(
        'https://uploader.example.test/initiate',
        expect.objectContaining({
          method: 'POST',
          signal: expect.any(AbortSignal)
        })
      )
      const payload = JSON.parse(fetch.mock.calls[0][1].body)
      expect(payload.redirect).toBe(
        `/notification/upload-documents?draftId=draft-1&returnId=${result.returnId}`
      )
      expect(payload).toMatchObject({
        s3Bucket: 'documents-bucket',
        s3Path: 'notifications/GBN-FIS-26-AXN04',
        mimeTypes: ['application/pdf', 'image/jpeg', 'image/png']
      })
    })

    test('locally, sends the same relative redirect and gives the browser the full uploader address', async () => {
      fetch.mockResolvedValue(
        Response.json({
          uploadId: 'upload-1',
          uploadUrl: '/upload-and-scan/upload-1',
          statusUrl: '/status/upload-1'
        })
      )

      const result = await initiateUpload(...initiateArgs)

      expect(result).toMatchObject({
        uploadUrl: 'https://uploader.example.test/upload-and-scan/upload-1',
        statusUrl: 'https://uploader.example.test/status/upload-1'
      })
      expect(JSON.parse(fetch.mock.calls[0][1].body).redirect).toBe(
        `/notification/upload-documents?draftId=draft-1&returnId=${result.returnId}`
      )
    })

    test.each([
      ['null response', null],
      ['missing upload ID', { uploadUrl: '/upload', statusUrl: '/status' }],
      ['missing upload URL', { uploadId: 'upload-1', statusUrl: '/status' }],
      [
        'non-string status URL',
        { uploadId: 'upload-1', uploadUrl: '/upload', statusUrl: 42 }
      ],
      [
        'blank status URL',
        { uploadId: 'upload-1', uploadUrl: '/upload', statusUrl: '  ' }
      ]
    ])('rejects an incomplete %s', async (_label, response) => {
      fetch.mockResolvedValue(Response.json(response))

      await expect(initiateUpload(...initiateArgs)).rejects.toThrow(
        'CDP Uploader initiate returned an incomplete response'
      )
    })

    test.each([
      ['unsupported protocol', 'file:///tmp/status'],
      ['URL username', 'https://user:password@uploader.example.test/status'],
      ['URL password', 'https://:password@uploader.example.test/status']
    ])('rejects a status URL containing %s', async (_label, statusUrl) => {
      fetch.mockResolvedValue(
        Response.json({
          uploadId: 'upload-1',
          uploadUrl: '/upload',
          statusUrl
        })
      )

      await expect(initiateUpload(...initiateArgs)).rejects.toThrow(
        'CDP Uploader initiate returned an invalid status URL'
      )
    })
  })

  describe('getUploadStatus', () => {
    test('requires a saved status URL', async () => {
      await expect(getUploadStatus()).rejects.toThrow(
        'No status URL saved for this CDP upload'
      )
      expect(fetch).not.toHaveBeenCalled()
    })

    test('returns lost when the uploader no longer has the upload', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 404 }))

      await expect(
        getUploadStatus('https://uploader.example.test/status')
      ).resolves.toEqual({
        uploadStatus: 'lost'
      })
    })

    test('throws when the uploader status request fails', async () => {
      fetch.mockResolvedValue(new Response(null, { status: 500 }))

      await expect(
        getUploadStatus('https://uploader.example.test/status')
      ).rejects.toThrow('CDP Uploader status failed with status 500')
    })

    test('returns the uploader status response', async () => {
      const body = { uploadStatus: 'pending' }
      fetch.mockResolvedValue(Response.json(body))

      await expect(
        getUploadStatus('https://uploader.example.test/status')
      ).resolves.toEqual(body)
      expect(fetch).toHaveBeenCalledWith(
        'https://uploader.example.test/status',
        { redirect: 'error', signal: expect.any(AbortSignal) }
      )
    })
  })
})
