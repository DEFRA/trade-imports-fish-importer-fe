import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { getAttachedDocuments } from '#/server/services/supporting-documents/client.js'

const restoreFailureMessage =
  'We could not load your supporting documents. Refresh the page to try again.'

const maxAttachAttempts = 2

// Files removed before attachment stay on the batch so the set write can send removed: true.
export function visibleFiles({ files, removedFileIds }) {
  return (files ?? []).filter(
    ({ fileId }) => !fileId || !(removedFileIds ?? []).includes(fileId)
  )
}

export function allRemoved(record) {
  return (record.files ?? []).length > 0 && visibleFiles(record).length === 0
}

export function removalPending(record, fileId) {
  return record.pendingRemovalFileIds?.includes(fileId)
}

export function attachedFiles(record) {
  return record.saved
    ? visibleFiles(record).filter(
        ({ status, fileId }) =>
          status === FileStatus.accepted && !removalPending(record, fileId)
      )
    : []
}

export function toUploaderFileStatus(status) {
  return status === FileStatus.accepted
    ? FileStatus.complete
    : FileStatus.rejected
}

function normalise(records) {
  return (records ?? []).map((record) => {
    if (
      record.status !== FileStatus.accepted &&
      record.status !== FileStatus.rejected
    ) {
      return record
    }
    const {
      filename,
      fileId,
      status,
      errorMessage,
      s3Key,
      s3Bucket,
      ...batch
    } = record
    return {
      ...batch,
      status: 'ready',
      uploadedAt: record.startedAt,
      files: [
        {
          filename,
          fileId,
          status,
          fileStatus: toUploaderFileStatus(status),
          errorMessage,
          s3Key,
          s3Bucket
        }
      ]
    }
  })
}

export async function uploads(request) {
  return normalise(
    await request.server.app.supportingDocumentUploads.get(
      request.app.notificationDraft.id
    )
  )
}

// The change runs against the latest records and may run again on contention, so it must not call the BE.
export async function updateUploads(request, change) {
  return normalise(
    await request.server.app.supportingDocumentUploads.update(
      request.app.notificationDraft.id,
      (records, token) => change(normalise(records), token)
    )
  )
}

// A no-JavaScript upload submitted without choosing a file returns ready with no files.
export function emptyUpload({ status, files }) {
  return status === 'ready' && !files?.length
}

export async function discardEmptyUploads(request, records) {
  if (!records.some(emptyUpload)) {
    return { records, discarded: false }
  }
  return {
    records: await updateUploads(request, (latest) =>
      latest.filter((record) => !emptyUpload(record))
    ),
    discarded: true
  }
}

export function needsAttachment({ status, saved, files }) {
  return status === 'ready' && !saved && (files?.length ?? 0) > 0
}

// A fully removed batch has no visible row or error, so only a conflict stops its retries.
export function attachStuck(record) {
  return (
    needsAttachment(record) &&
    (record.attachConflict ||
      (!allRemoved(record) &&
        (record.attachFailures ?? 0) >= maxAttachAttempts))
  )
}

// Hidden batches whose removed: true write still has to reach the BE.
export function awaitingRemovalWrite(record) {
  return (
    allRemoved(record) &&
    !record.saved &&
    !record.attachConflict &&
    (record.status === 'pending' || needsAttachment(record))
  )
}

export function inProgress(record) {
  return (
    !allRemoved(record) &&
    (record.status === 'pending' ||
      (needsAttachment(record) && !attachStuck(record)))
  )
}

// A lost upload and a rejected file still listed (not pending removal) both show as Failed.
export function listsFailedFile(record) {
  return (
    record.status === 'lost' ||
    (record.status === 'ready' &&
      visibleFiles(record).some(
        (file) =>
          file.status === FileStatus.rejected &&
          !removalPending(record, file.fileId)
      ))
  )
}

export function blocksSave(record) {
  return attachStuck(record) && !allRemoved(record)
}

function selectionTime(batch) {
  const time = Date.parse(batch.files?.[0]?.uploadStartedAt)
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time
}

export function bySelectionTime(a, b) {
  return selectionTime(a) - selectionTime(b)
}

function restoredRecords(documents) {
  const batches = new Map()
  for (const { uploadId, fileId, filename, uploadStartedAt } of documents) {
    if (!batches.has(uploadId)) {
      batches.set(uploadId, {
        uploadId,
        status: 'ready',
        saved: true,
        files: []
      })
    }
    batches.get(uploadId).files.push({
      fileId,
      filename,
      status: FileStatus.accepted,
      fileStatus: FileStatus.complete,
      uploadStartedAt
    })
  }
  return [...batches.values()].sort(bySelectionTime)
}

// The FE cache is short-lived, so rows attached in earlier visits come back from the BE.
export async function loadUploads(request) {
  const { records: cached, token } =
    await request.server.app.supportingDocumentUploads.snapshot(
      request.app.notificationDraft.id
    )
  const records = normalise(cached)
  if (records.length) {
    return { records }
  }
  try {
    const documents = await getAttachedDocuments(
      request,
      request.app.notification.id,
      request.auth.credentials.organisationId
    )
    const restored = restoredRecords(documents)
    if (!restored.length) {
      return { records: restored }
    }
    // Keep any write made while the BE was read, such as a Remove that restored and deleted first.
    return {
      records: await updateUploads(request, (latest, latestToken) =>
        latestToken === token ? restored : latest
      )
    }
  } catch (error) {
    request.logger.error(
      { err: error, status: error.status },
      'Failed to restore supporting documents'
    )
    return {
      records: [],
      restoreFailure: {
        error: restoreFailureMessage,
        errorHref: '#main-content',
        restoreFailed: true,
        statusCode:
          error.status >= statusCodes.badRequest &&
          error.status < statusCodes.internalServerError
            ? statusCodes.internalServerError
            : statusCodes.serviceUnavailable
      }
    }
  }
}

export function fileStatuses(record) {
  return visibleFiles(record).map(({ status }) => status)
}
