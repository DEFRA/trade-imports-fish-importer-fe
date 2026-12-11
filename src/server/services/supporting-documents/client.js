import { config } from '#/config/config.js'

async function sendSupportingDocuments(
  request,
  { method, path, payload, operation, allowNotFound = false, expectedStatuses }
) {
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
  await response.body?.cancel()
  const succeeded = expectedStatuses
    ? expectedStatuses.includes(response.status)
    : response.ok
  if (!succeeded && !(allowNotFound && response.status === 404)) {
    const error = new Error(
      `${operation} API ${method} failed with status ${response.status}`
    )
    error.status = response.status
    throw error
  }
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
    expectedStatuses: [200, 201]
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
