import { config } from '#/config/config.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'

async function sendSupportingDocuments(request, options) {
  const { method, path, payload } = options
  const traceHeader = config.get('tracing.header')
  const traceId = request.headers[traceHeader.toLowerCase()]
  const response = await fetch(
    new URL(path, config.get('notificationApiUrl')),
    {
      method,
      headers: {
        accept: 'application/json',
        ...(payload && { 'content-type': 'application/json' }),
        ...(traceId && { [traceHeader]: traceId })
      },
      redirect: 'manual',
      ...(payload && { body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(10000)
    }
  )
  return readResponse(response, options)
}

async function readResponse(
  response,
  { method, operation, allowNotFound, expectedStatuses, readBody }
) {
  const succeeded = expectedStatuses
    ? expectedStatuses.includes(response.status)
    : response.ok
  if (succeeded && readBody) {
    return response.json()
  }
  if (
    succeeded ||
    (allowNotFound && response.status === statusCodes.notFound)
  ) {
    return response.body?.cancel()
  }
  await response.body?.cancel()
  const error = new Error(
    `${operation} API ${method} failed with status ${response.status}`
  )
  error.status = response.status
  throw error
}

export function registerUploadSession(request, notificationId, payload) {
  return sendSupportingDocuments(request, {
    method: 'POST',
    path: `/notifications/${encodeURIComponent(notificationId)}/document-uploads`,
    payload,
    operation: 'Upload session registration'
  })
}

// Only 201 (attached) or 200 (identical retry) confirms the documents are attached.
export function saveDocumentSet(request, uploadId, payload) {
  return sendSupportingDocuments(request, {
    method: 'POST',
    path: `/document-uploads/${encodeURIComponent(uploadId)}/document-sets`,
    payload,
    operation: 'Document set',
    expectedStatuses: [statusCodes.ok, statusCodes.created]
  })
}

// A 404 means the backend no longer holds the file, so a retried removal succeeds.
export function removeSavedDocument(request, uploadId, fileId, organisationId) {
  const query = new URLSearchParams({ organisationId })
  return sendSupportingDocuments(request, {
    method: 'DELETE',
    path: `/document-uploads/${encodeURIComponent(uploadId)}/document-sets/files/${encodeURIComponent(fileId)}?${query}`,
    operation: 'Document removal',
    allowNotFound: true
  })
}

export async function getAttachedDocuments(
  request,
  notificationId,
  organisationId
) {
  const query = new URLSearchParams({ organisationId })
  const body = await sendSupportingDocuments(request, {
    method: 'GET',
    path: `/notifications/${encodeURIComponent(notificationId)}/documents?${query}`,
    operation: 'Attached documents',
    readBody: true
  })
  const text = (value) => (typeof value === 'string' ? value : null)
  if (
    !Array.isArray(body?.documents) ||
    !body.documents.every(
      (document) =>
        typeof document?.fileId === 'string' &&
        typeof document?.uploadId === 'string'
    )
  ) {
    throw new Error('Attached documents API GET returned an invalid body')
  }
  return body.documents.map(
    ({ fileId, uploadId, filename, uploadStartedAt }) => ({
      fileId,
      uploadId,
      filename: text(filename),
      uploadStartedAt: text(uploadStartedAt)
    })
  )
}
