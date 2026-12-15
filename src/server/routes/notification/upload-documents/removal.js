import { FileStatus } from '#/server/common/constants/file-status.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { removeSavedDocument } from '#/server/services/supporting-documents/client.js'
import { attachUploads } from './upload-lifecycle.js'
import { removalFailurePage, saveFailurePage } from './picker.js'
import { redirectToPage } from './upload-page.js'
import {
  attachedFiles,
  needsAttachment,
  removalPending,
  updateUploads,
  uploads
} from './upload-state.js'

function withRemovedFileIds(record, fileIds) {
  return {
    ...record,
    removedFileIds: [...new Set([...(record.removedFileIds ?? []), ...fileIds])]
  }
}

async function finishSavedRemoval(request, uploadId, fileId) {
  try {
    await removeSavedDocument(
      request,
      uploadId,
      fileId,
      request.auth.credentials.organisationId
    )
  } catch (error) {
    request.logger.error(
      { err: error },
      'Failed to remove saved supporting document'
    )
    return { records: await uploads(request), removalFailed: true }
  }
  const records = await updateUploads(request, (latest) =>
    latest.flatMap((record) => {
      if (record.uploadId !== uploadId || !removalPending(record, fileId)) {
        return [record]
      }
      const { pendingRemovalFileIds, ...batch } = record
      const files = batch.files.filter((file) => file.fileId !== fileId)
      const remaining = pendingRemovalFileIds.filter((id) => id !== fileId)
      return files.length
        ? [
            {
              ...batch,
              files,
              ...(remaining.length && { pendingRemovalFileIds: remaining })
            }
          ]
        : []
    })
  )
  return { records }
}

async function removeSavedFile(request, uploadId, fileId) {
  const records = await updateUploads(request, (latest) =>
    latest.map((record) =>
      record.uploadId === uploadId &&
      record.saved &&
      record.files.some((file) => file.fileId === fileId) &&
      !removalPending(record, fileId)
        ? {
            ...record,
            pendingRemovalFileIds: [
              ...(record.pendingRemovalFileIds ?? []),
              fileId
            ]
          }
        : record
    )
  )
  return records.some(
    (record) => record.uploadId === uploadId && removalPending(record, fileId)
  )
    ? finishSavedRemoval(request, uploadId, fileId)
    : { records }
}

export async function resumeSavedRemovals(request, records, uploadId) {
  let latest = records
  let removalFailed = false
  for (const record of records) {
    if (uploadId && record.uploadId !== uploadId) {
      continue
    }
    for (const fileId of record.pendingRemovalFileIds ?? []) {
      const result = await finishSavedRemoval(request, record.uploadId, fileId)
      latest = result.records
      removalFailed ||= result.removalFailed === true
    }
  }
  return { records: latest, removalFailed }
}

async function discardPending(request, h, uploadId) {
  const records = await updateUploads(request, (latest) =>
    latest.map((record) =>
      record.uploadId === uploadId && record.status === UploadStatus.pending
        ? withRemovedFileIds(
            record,
            record.files.map((file) => file.fileId)
          )
        : record
    )
  )
  const moved = records.some(
    (record) =>
      record.uploadId === uploadId && record.status !== UploadStatus.pending
  )
  return moved ? { records } : { response: redirectToPage(h, request) }
}

// Removing a whole upload must not forget a batch whose files may be attached in the BE.
async function discardUpload(request, h, batch, uploadId) {
  if (batch?.saved) {
    const fileIds = [
      ...(batch.pendingRemovalFileIds ?? []),
      ...attachedFiles(batch).map(({ fileId }) => fileId)
    ]
    for (const fileId of fileIds) {
      const result = await removeSavedFile(request, uploadId, fileId)
      if (result.removalFailed) {
        return {
          response: await removalFailurePage(h, request, result.records)
        }
      }
    }
  }
  let moved
  const updated = await updateUploads(request, (latest) => {
    moved = false
    return latest.flatMap((record) => {
      if (record.uploadId !== uploadId) {
        return [record]
      }
      if (
        attachedFiles(record).length ||
        record.pendingRemovalFileIds?.length ||
        needsAttachment(record) ||
        (record.status === UploadStatus.pending &&
          record.files?.some((file) => file.fileId))
      ) {
        moved = true
        return [record]
      }
      return []
    })
  })
  return moved ? { records: updated } : { response: redirectToPage(h, request) }
}

async function removeFile(request, h, batch, uploadId, fileId) {
  if (batch?.saved) {
    if (batch.files.some((file) => file.fileId === fileId)) {
      const result = await removeSavedFile(request, uploadId, fileId)
      if (result.removalFailed) {
        return {
          response: await removalFailurePage(h, request, result.records)
        }
      }
    }
    return { response: redirectToPage(h, request) }
  }
  // A marker is only safe while no set can have been sent; otherwise the next pass confirms and deletes.
  let moved
  const updated = await updateUploads(request, (latest) => {
    moved = false
    return latest.map((record) => {
      if (record.uploadId !== uploadId) {
        return record
      }
      if (record.saved || needsAttachment(record)) {
        moved = true
        return record
      }
      // A lost upload never gets a set write, so hiding its file is enough.
      return [
        UploadStatus.pending,
        UploadStatus.ready,
        UploadStatus.lost
      ].includes(record.status)
        ? withRemovedFileIds(record, [fileId])
        : record
    })
  })
  return moved ? { records: updated } : { response: redirectToPage(h, request) }
}

// A pending batch with no file IDs is removed as a whole upload.
function hasPendingFiles(batch) {
  return batch?.status === UploadStatus.pending && batch.files?.length
}

// Return records instead of a response when the batch moved on and needs another pass.
// A failed file was never attached, so Remove only clears it from the table (FISB-56).
async function clearFailedFile(request, h, uploadId, fileId) {
  const isFailedFile = (record) =>
    record.uploadId === uploadId &&
    record.files?.some(
      (file) => file.fileId === fileId && file.status === FileStatus.rejected
    )
  await updateUploads(request, (latest) =>
    latest.map((record) =>
      isFailedFile(record) ? withRemovedFileIds(record, [fileId]) : record
    )
  )
  return { response: redirectToPage(h, request) }
}

export async function removeUpload(request, h, records) {
  const { uploadId, fileId } = request.params
  let batch = records.find((record) => record.uploadId === uploadId)
  if (
    fileId &&
    batch?.files?.some(
      (file) => file.fileId === fileId && file.status === FileStatus.rejected
    )
  ) {
    return clearFailedFile(request, h, uploadId, fileId)
  }
  if (!fileId && hasPendingFiles(batch)) {
    return discardPending(request, h, uploadId)
  }
  // A ready set may already have committed. Confirm the unchanged write before deleting.
  if (batch && needsAttachment(batch)) {
    const confirmed = await attachUploads(
      request,
      records,
      (record) => record.uploadId === uploadId,
      { allowExhausted: true }
    )
    batch = confirmed.find((record) => record.uploadId === uploadId)
    if (batch && !batch.saved) {
      return {
        response: await saveFailurePage(h, request, confirmed)
      }
    }
  }
  return fileId
    ? removeFile(request, h, batch, uploadId, fileId)
    : discardUpload(request, h, batch, uploadId)
}
