import { randomUUID } from 'node:crypto'

const visitIdPattern =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

function carriedVisit(request) {
  const visitId = request.payload?.visitId ?? request.query.visitId
  return typeof visitId === 'string' && visitIdPattern.test(visitId)
    ? visitId
    : undefined
}

// FISB-56 lists failed files only on the visit that uploaded them. The page carries its visit in its
// refresh URL and forms, so each tab keeps its own and a plain page load starts a new one.
export function currentUploadVisit(request) {
  request.app.uploadVisitId ??= carriedVisit(request) ?? randomUUID()
  return request.app.uploadVisitId
}

// The uploader's redirect carries no visit, so a returned batch rejoins the visit that opened its picker.
export function joinUploadVisit(request, batch) {
  if (batch?.visitId && !carriedVisit(request)) {
    request.app.uploadVisitId = batch.visitId
  }
}
