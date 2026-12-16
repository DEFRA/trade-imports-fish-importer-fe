import { statusCodes } from '#/server/common/constants/status-codes.js'
import { saveDocumentSet } from '#/server/services/supporting-documents/client.js'
import {
  classifyUploadStatus,
  getUploadStatus
} from '#/server/services/supporting-documents/uploader.js'
import {
  allRemoved,
  attachStuck,
  needsAttachment,
  toUploaderFileStatus,
  updateUploads,
  uploads
} from './upload-state.js'

const uploadExpiryMs = 10 * 60 * 1000

export async function refreshRemovedBatches(request, records) {
  const batches = records.filter(
    (record) => allRemoved(record) && record.status === 'pending'
  )
  return batches.length ? refreshUploads(request, batches) : records
}

// Absent values are omitted, never sent as null; the BE rejects null.
function documentSet(request, record) {
  const removed = record.removedFileIds ?? []
  return {
    organisationId: request.auth.credentials.organisationId,
    uploadStatus: 'ready',
    files: record.files.map(
      ({ status, uploadFile, uploadStartedAt, ...file }) => ({
        ...(uploadFile ?? {
          ...file,
          fileStatus: file.fileStatus ?? toUploaderFileStatus(status)
        }),
        ...(uploadStartedAt && { uploadStartedAt }),
        ...(removed.includes(file.fileId) && { removed: true })
      })
    )
  }
}

export async function attachUploads(
  request,
  records,
  include = () => true,
  { allowExhausted = false } = {}
) {
  const candidates = records.filter(
    (record) =>
      needsAttachment(record) &&
      (!attachStuck(record) || (allowExhausted && !record.attachConflict)) &&
      include(record)
  )
  if (!candidates.length) {
    return records
  }
  const outcomes = new Map(
    await Promise.all(
      candidates.map(async (record) => {
        const payload = documentSet(request, record)
        try {
          await saveDocumentSet(request, record.uploadId, payload)
          return [record.uploadId, { payload, saved: true }]
        } catch (error) {
          request.logger.error(
            { err: error },
            'Failed to attach supporting documents'
          )
          return [
            record.uploadId,
            { payload, conflict: error.status === statusCodes.conflict }
          ]
        }
      })
    )
  )
  // The BE confirmed only the set that was sent, so a batch that has changed since is not marked saved.
  return updateUploads(request, (latest) =>
    latest.map((record) => {
      const outcome = outcomes.get(record.uploadId)
      if (
        !outcome ||
        record.saved ||
        JSON.stringify(documentSet(request, record)) !==
          JSON.stringify(outcome.payload)
      ) {
        return record
      }
      if (outcome.saved) {
        return { ...record, saved: true }
      }
      return outcome.conflict
        ? { ...record, attachConflict: true }
        : { ...record, attachFailures: (record.attachFailures ?? 0) + 1 }
    })
  )
}

export function addInitiatedUpload(request, batch) {
  return updateUploads(request, (records) => [...records, batch])
}

export async function pruneMissingPickers(request, records) {
  const now = Date.now()
  const candidates = records.filter(
    (record) =>
      record.status === 'initiated' &&
      now - Date.parse(record.startedAt) > uploadExpiryMs
  )
  // CDP can still report "initiated" while reading the multipart request.
  const missing = new Set(
    (
      await Promise.all(
        candidates.map(async (record) => {
          const { status } = await fetchUploadUpdate(request, record)
          return status === 'lost' ? record.uploadId : null
        })
      )
    ).filter(Boolean)
  )
  if (!missing.size) {
    return records
  }
  return updateUploads(request, (latest) =>
    latest.filter(
      (record) => record.status !== 'initiated' || !missing.has(record.uploadId)
    )
  )
}

export function canCheck({ status }) {
  return status === 'initiated' || status === 'pending'
}

async function fetchUploadUpdate(request, record, returned) {
  try {
    const update = classifyUploadStatus(
      await getUploadStatus(record.statusUrl),
      record.uploadedAt ??
        (returned ? new Date(request.info.received).toISOString() : null)
    )
    if (
      update.status === 'initiated' &&
      (returned || record.status === 'pending')
    ) {
      return { status: 'ready', files: [], statusFailure: false }
    }
    return { ...update, statusFailure: false }
  } catch (error) {
    request.logger.error({ err: error }, 'Failed to check upload status')
    return { statusFailure: true, ...(returned && { status: 'pending' }) }
  }
}

async function refreshUploads(request, batches, returned = false) {
  const updates = new Map(
    await Promise.all(
      batches.map(async (batch) => [
        batch.uploadId,
        await fetchUploadUpdate(request, batch, returned)
      ])
    )
  )
  return updateUploads(request, (records) =>
    records.map((record) => {
      const update = updates.get(record.uploadId)
      if (!update || !canCheck(record)) {
        return record
      }
      const updated = { ...record, ...update }
      if (updated.status === 'pending' || updated.status === 'ready') {
        updated.uploadedAt ??= new Date(request.info.received).toISOString()
      }
      return updated
    })
  )
}

export async function refreshUpload(request, record, returned) {
  const refreshed = await refreshUploads(request, [record], returned)
  return (
    refreshed.find(({ uploadId }) => uploadId === record.uploadId) ?? {
      status: 'lost'
    }
  )
}

async function checkReturnedUploads(request, records) {
  const { draftId, returnId, uploadId, check } = request.query
  const sameDraft = draftId === request.app.notificationDraft.id
  const returned = records.find(
    (record) =>
      canCheck(record) &&
      ((sameDraft && returnId && record.returnId === returnId) ||
        (uploadId && record.uploadId === uploadId))
  )
  if (returned) {
    await refreshUpload(request, returned, true)
    return uploads(request)
  }
  if (sameDraft && check === '1') {
    return refreshUploads(
      request,
      records.filter(({ status }) => status === 'pending')
    )
  }
  return records
}

async function expirePending(request, records) {
  const now = Date.now()
  const isExpired = (record) =>
    record.status === 'pending' &&
    now - Date.parse(record.uploadedAt ?? record.startedAt) > uploadExpiryMs
  if (!records.some(isExpired)) {
    return records
  }
  return updateUploads(request, (latest) =>
    latest.map((record) =>
      isExpired(record) ? { ...record, status: 'expired' } : record
    )
  )
}

export async function refreshPageUploads(request, records) {
  const checked = await checkReturnedUploads(request, records)
  const refreshed = await refreshRemovedBatches(request, checked)
  const expired = await expirePending(request, refreshed)
  const current = await pruneMissingPickers(request, expired)
  return attachUploads(request, current)
}
