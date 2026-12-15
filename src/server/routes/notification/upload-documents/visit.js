import { randomUUID } from 'node:crypto'

const sessionKey = 'supportingDocumentsVisit'

// FISB-56 shows failed files only on the visit that uploaded them, so each fresh page load starts a visit.
export function currentUploadVisit(request) {
  const visit = request.yar.get(sessionKey)
  return visit?.draftId === request.app.notificationDraft.id
    ? visit.id
    : undefined
}

export function startUploadVisit(request) {
  const id = randomUUID()
  request.yar.set(sessionKey, { id, draftId: request.app.notificationDraft.id })
  return id
}
