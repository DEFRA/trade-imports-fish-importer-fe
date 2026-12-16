import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { config } from '#/config/config.js'
import {
  acceptedMimeTypes,
  classifyUploadStatus,
  getUploadStatus,
  initiateUpload
} from '#/server/services/supporting-documents/uploader.js'
import {
  getAttachedDocuments,
  registerUploadSession,
  removeSavedDocument,
  saveDocumentSet
} from '#/server/services/supporting-documents/client.js'
import { UploadStoreContentionError } from '#/server/services/supporting-documents/upload-store.js'

const pagePath = '/notification/upload-documents'
const saveFailureMessage =
  'We could not save your supporting documents. Try again later.'
const restoreFailureMessage =
  'We could not load your supporting documents. Refresh the page to try again.'
const maxAttachAttempts = 2
// A Remove or Discard follows its batch at most from pending to ready to saved.
const maxRemovalPasses = 3
const uploadExpiryMs = 10 * 60 * 1000
const uploadDateParts = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/London'
})
const fileTypeNames = {
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG'
}

function formatUploadDate(timestamp) {
  const part = Object.fromEntries(
    uploadDateParts
      .formatToParts(Date.parse(timestamp))
      .map(({ type, value }) => [type, value])
  )
  return `${part.day}/${part.month}/${part.year} ${part.hour}:${part.minute}`
}

function uploadDate(timestamp) {
  return timestamp && !Number.isNaN(Date.parse(timestamp))
    ? formatUploadDate(timestamp)
    : ''
}

function acceptedFileTypes() {
  const names = acceptedMimeTypes.map((type) => fileTypeNames[type] ?? type)
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`
    : names.join('')
}

// Files removed before attachment stay on the batch so the set write can send removed: true.
function visibleFiles({ files, removedFileIds }) {
  return (files ?? []).filter(
    ({ fileId }) => !fileId || !(removedFileIds ?? []).includes(fileId)
  )
}

function allRemoved(record) {
  return (record.files ?? []).length > 0 && visibleFiles(record).length === 0
}

function removalPending(record, fileId) {
  return record.pendingRemovalFileIds?.includes(fileId)
}

function attachedFiles(record) {
  return record.saved
    ? visibleFiles(record).filter(
        ({ status, fileId }) =>
          status === FileStatus.accepted && !removalPending(record, fileId)
      )
    : []
}

function uploadedCount(records) {
  const count = records
    .filter(({ status }) => status === 'ready')
    .flatMap(attachedFiles).length
  return `${count} ${count === 1 ? 'document' : 'documents'} uploaded`
}

function requireSavedCommodities(request, h) {
  if (
    !Array.isArray(request.app.notification.commodities) ||
    request.app.notification.commodities.length === 0
  ) {
    return h
      .redirect('/notification/commodity-details')
      .code(statusCodes.seeOther)
      .takeover()
  }
  return null
}

const initiationFailureMessage = 'We could not start the upload. Try again.'
const initiationFailure = {
  error: initiationFailureMessage,
  errorHref: '#choose-files'
}
const removalFailureMessage =
  'We could not remove the document. Try again later.'
const noUploadsMessage =
  'Upload at least one document successfully before continuing'
const uploadingMessage =
  'Wait for all files to finish uploading before continuing'
const rejectedFilesMessage = 'Remove the rejected files before continuing'

function maximumFileSize() {
  const bytes = config.get('cdpUploaderMaxFileSize')
  if (bytes % 1000000 === 0) {
    return `${bytes / 1000000}MB`
  }
  return `${Math.ceil(bytes / 1000)}KB`
}

function toUploaderFileStatus(status) {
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

async function uploads(request) {
  return normalise(
    await request.server.app.supportingDocumentUploads.get(
      request.app.notificationDraft.id
    )
  )
}

// The change runs against the latest records and may run again on contention, so it must not call the BE.
async function updateUploads(request, change) {
  return normalise(
    await request.server.app.supportingDocumentUploads.update(
      request.app.notificationDraft.id,
      (records, token) => change(normalise(records), token)
    )
  )
}

function needsAttachment({ status, saved, files }) {
  return (
    status === 'ready' &&
    !saved &&
    (files ?? []).some((file) => file.status === FileStatus.accepted)
  )
}

// A fully removed batch has no visible row or error, so only a conflict stops its retries.
function attachStuck(record) {
  return (
    needsAttachment(record) &&
    (record.attachConflict ||
      (!allRemoved(record) &&
        (record.attachFailures ?? 0) >= maxAttachAttempts))
  )
}

// Hidden batches whose removed: true write still has to reach the BE.
function awaitingRemovalWrite(record) {
  return (
    allRemoved(record) &&
    !record.saved &&
    !record.attachConflict &&
    (record.status === 'pending' || needsAttachment(record))
  )
}

async function refreshRemovedBatches(request, records) {
  const batches = records.filter(
    (record) => allRemoved(record) && record.status === 'pending'
  )
  return batches.length ? refreshUploads(request, batches) : records
}

function inProgress(record) {
  return (
    !allRemoved(record) &&
    (record.status === 'pending' ||
      (needsAttachment(record) && !attachStuck(record)))
  )
}

function blocksSave(record) {
  return attachStuck(record) && !allRemoved(record)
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

function selectionTime(batch) {
  const time = Date.parse(batch.files?.[0]?.uploadStartedAt)
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time
}

function bySelectionTime(a, b) {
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
async function loadUploads(request) {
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

function restoreFailurePage(h, request, { statusCode, ...options }) {
  return renderUploadPage(h, request, [], options).code(statusCode)
}

async function attachUploads(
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

function displayFileStatus(record, file) {
  if (removalPending(record, file.fileId)) {
    return 'removing'
  }
  if (file.status !== FileStatus.accepted) {
    return file.status
  }
  if (!record.saved) {
    return 'pending'
  }
  return record.status === 'ready' ? 'uploaded' : file.status
}

function addInitiatedUpload(request, batch) {
  return updateUploads(request, (records) => [...records, batch])
}

async function pruneMissingPickers(request, records) {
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

async function newUpload(request) {
  const { notification, notificationDraft } = request.app
  const initiation = await initiateUpload(
    notificationDraft.id,
    notification.reference,
    pagePath
  )
  await registerUploadSession(request, notification.id, {
    organisationId: request.auth.credentials.organisationId,
    uploadId: initiation.uploadId
  })
  return {
    ...initiation,
    status: 'initiated',
    startedAt: new Date().toISOString()
  }
}

function renderUploadPage(
  h,
  request,
  records,
  {
    error: summaryError,
    errorHref: summaryErrorHref = '#supporting-documents',
    fileSelectorError,
    tableError,
    openUpload,
    restoreFailed = false
  } = {}
) {
  const hasPending = records.some(
    (record) => inProgress(record) || record.pendingRemovalFileIds?.length
  )
  const stuck = records.some(blocksSave)
  const error = fileSelectorError ?? tableError ?? summaryError
  // Link the summary to whichever file control is on the page (Decision 17),
  // or to the inline error above the table (Decision 14).
  let errorHref = summaryErrorHref
  if (fileSelectorError) {
    errorHref = openUpload?.uploadUrl ? '#supporting-document' : '#choose-files'
  } else if (tableError) {
    errorHref = '#supporting-documents-error'
  }
  const errorList = [
    ...(error ? [{ text: error, href: errorHref }] : []),
    ...(stuck && error !== saveFailureMessage
      ? [{ text: saveFailureMessage, href: '#supporting-documents' }]
      : [])
  ]
  return h.view('notification/upload-documents/index', {
    pageTitle: `${errorList.length ? 'Error: ' : ''}Supporting documents`,
    journeyId: request.app.notificationDraft.id,
    restoreFailed,
    uploads: records
      .filter(({ status }) => status !== 'initiated')
      .filter((record) => !allRemoved(record))
      .sort(bySelectionTime)
      .map((record) => ({
        ...record,
        files: visibleFiles(record).map((file) => ({
          ...file,
          status: displayFileStatus(record, file),
          uploadDate: uploadDate(file.uploadStartedAt)
        })),
        inProgress: inProgress(record) || record.pendingRemovalFileIds?.length,
        fileStatuses: fileStatuses(record).join(',')
      })),
    removalChecks: records
      .filter(awaitingRemovalWrite)
      .map(({ uploadId }) => uploadId),
    hasPending,
    uploadUrl: openUpload?.uploadUrl,
    openUploadId: openUpload?.uploadId,
    knownUploadIds: records
      .filter(({ status }) => status !== 'initiated')
      .map(({ uploadId }) => uploadId),
    uploadHint: `Upload files in ${acceptedFileTypes()} format. Maximum file size: ${maximumFileSize()} per file. Select no more than ${config.get('uploadMaxFilesPerSelection')} files at a time.`,
    uploadedCount: uploadedCount(records),
    uploadingMessage,
    fileSelectorError,
    tableError,
    errorList
  })
}

function canCheck({ status }) {
  return status === 'initiated' || status === 'pending'
}

function fileStatuses(record) {
  return visibleFiles(record).map(({ status }) => status)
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

async function refreshUpload(request, record, returned) {
  const refreshed = await refreshUploads(request, [record], returned)
  return (
    refreshed.find(({ uploadId }) => uploadId === record.uploadId) ?? {
      status: 'lost'
    }
  )
}

// A contended update did not commit; earlier changes (such as a pending removal) remain retryable.
function retryableOnContention(controller, { json = false } = {}) {
  return {
    async handler(request, h) {
      try {
        return await controller.handler(request, h)
      } catch (error) {
        if (!(error instanceof UploadStoreContentionError)) {
          throw error
        }
        request.logger.error(
          { err: error },
          'Supporting document uploads kept changing during an update'
        )
        if (json || request.headers.accept?.includes('application/json')) {
          return h
            .response({ message: saveFailureMessage })
            .type('application/json')
            .code(statusCodes.serviceUnavailable)
        }
        return renderUploadPage(h, request, await uploads(request), {
          error: saveFailureMessage
        }).code(statusCodes.serviceUnavailable)
      }
    }
  }
}

export const uploadDocumentsController = retryableOnContention({
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }

    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    const resumed = await resumeSavedRemovals(request, loaded.records)
    let records = resumed.records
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
      records = await uploads(request)
    } else if (sameDraft && check === '1') {
      records = await refreshUploads(
        request,
        records.filter(({ status }) => status === 'pending')
      )
    }
    records = await refreshRemovedBatches(request, records)

    const now = Date.now()
    const isExpired = (record) =>
      record.status === 'pending' &&
      now - Date.parse(record.uploadedAt ?? record.startedAt) > uploadExpiryMs
    if (records.some(isExpired)) {
      records = await updateUploads(request, (latest) =>
        latest.map((record) =>
          isExpired(record) ? { ...record, status: 'expired' } : record
        )
      )
    }
    records = await pruneMissingPickers(request, records)
    records = await attachUploads(request, records)

    // A results refresh can keep the picker already held by this page, not another tab's.
    const pickerId = request.headers['x-upload-picker']
    let openUpload = records.find(
      (record) => record.status === 'initiated' && record.uploadId === pickerId
    )
    if (!openUpload && request.headers['x-upload-results-only'] !== '1') {
      try {
        openUpload = await newUpload(request)
      } catch (error) {
        request.logger.error(
          { err: error },
          'Failed to initiate supporting document upload'
        )
        return renderUploadPage(h, request, records, initiationFailure).code(
          statusCodes.serviceUnavailable
        )
      }
      records = await addInitiatedUpload(request, openUpload)
    }
    return resumed.removalFailed
      ? removalFailurePage(h, request, records, openUpload)
      : renderUploadPage(h, request, records, { openUpload })
  }
})

export const initiateUploadController = retryableOnContention({
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }
    if (!request.headers.accept?.includes('application/json')) {
      // The redirected page allocates its own picker; don't allocate one that no form will use.
      return h.redirect(pagePath).code(statusCodes.seeOther)
    }
    const { records, restoreFailure } = await loadUploads(request)
    if (restoreFailure) {
      return h
        .response({ message: restoreFailure.error })
        .type('application/json')
        .code(restoreFailure.statusCode)
    }
    let batch
    try {
      batch = await newUpload(request)
    } catch (error) {
      request.logger.error(
        { err: error },
        'Failed to initiate supporting document upload'
      )
      return h
        .response({ message: initiationFailureMessage })
        .type('application/json')
        .code(statusCodes.internalServerError)
    }
    await pruneMissingPickers(request, records)
    await addInitiatedUpload(request, batch)
    return h.response({ uploadUrl: batch.uploadUrl }).code(statusCodes.ok)
  }
})

export const uploadStatusController = retryableOnContention(
  {
    async handler(request, h) {
      const prerequisite = requireSavedCommodities(request, h)
      if (prerequisite) {
        return prerequisite
      }
      const current = await uploads(request)
      const resumed = await resumeSavedRemovals(
        request,
        current,
        request.params.uploadId
      )
      if (resumed.removalFailed) {
        return h
          .response({ message: removalFailureMessage })
          .code(statusCodes.serviceUnavailable)
      }
      const record = resumed.records.find(
        ({ uploadId }) => uploadId === request.params.uploadId
      )
      if (!record) {
        return h.response({ status: 'lost' }).code(statusCodes.notFound)
      }
      const refreshed = canCheck(record)
        ? await refreshUpload(request, record)
        : record
      if (refreshed.statusFailure && canCheck(refreshed)) {
        return h
          .response({ status: refreshed.status, statusFailure: true })
          .code(statusCodes.serviceUnavailable)
      }
      const updated =
        (await attachUploads(request, await uploads(request))).find(
          ({ uploadId }) => uploadId === record.uploadId
        ) ?? refreshed
      const status =
        updated.status === 'ready' &&
        (inProgress(updated) || awaitingRemovalWrite(updated))
          ? 'attaching'
          : updated.status
      return h
        .response({ status, fileStatuses: fileStatuses(updated) })
        .code(statusCodes.ok)
    }
  },
  { json: true }
)

function withRemovedFileIds(record, fileIds) {
  return {
    ...record,
    removedFileIds: [...new Set([...(record.removedFileIds ?? []), ...fileIds])]
  }
}

function removalFailurePage(h, request, records, openUpload) {
  return renderUploadPage(h, request, records, {
    error: removalFailureMessage,
    openUpload
  }).code(statusCodes.serviceUnavailable)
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

async function resumeSavedRemovals(request, records, uploadId) {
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

// Discard must not forget a batch whose files may be attached in the BE.
// Returns records instead of a response when the batch has moved on and the next pass must use them.
async function discardUpload(request, h, loadedRecords, uploadId) {
  let records = loadedRecords
  let batch = records.find((record) => record.uploadId === uploadId)
  const pendingFileIds = (batch?.files ?? []).map((file) => file.fileId)
  // A pending batch with no file IDs keeps the existing Discard behaviour until a safe outcome is agreed.
  if (batch?.status === 'pending' && pendingFileIds.length) {
    let moved
    const updated = await updateUploads(request, (latest) => {
      moved = false
      return latest.map((record) => {
        if (record.uploadId !== uploadId) {
          return record
        }
        if (record.status !== 'pending') {
          moved = true
          return record
        }
        return withRemovedFileIds(
          record,
          record.files.map((file) => file.fileId)
        )
      })
    })
    return moved
      ? { records: updated }
      : { response: h.redirect(pagePath).code(statusCodes.seeOther) }
  }
  // A ready set may already have committed. Confirm the unchanged write before deleting.
  if (batch && needsAttachment(batch)) {
    records = await attachUploads(
      request,
      records,
      (record) => record.uploadId === uploadId,
      { allowExhausted: true }
    )
    batch = records.find((record) => record.uploadId === uploadId)
    if (batch && !batch.saved) {
      return {
        response: renderUploadPage(h, request, records, {
          error: saveFailureMessage
        }).code(statusCodes.serviceUnavailable)
      }
    }
  }
  if (batch?.saved) {
    const fileIds = [
      ...(batch.pendingRemovalFileIds ?? []),
      ...attachedFiles(batch).map(({ fileId }) => fileId)
    ]
    for (const fileId of fileIds) {
      const result = await removeSavedFile(request, uploadId, fileId)
      if (result.removalFailed) {
        return {
          response: removalFailurePage(h, request, result.records)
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
        (record.status === 'pending' &&
          record.files?.some((file) => file.fileId))
      ) {
        moved = true
        return [record]
      }
      return []
    })
  })
  return moved
    ? { records: updated }
    : { response: h.redirect(pagePath).code(statusCodes.seeOther) }
}

async function removeFile(request, h, loadedRecords, uploadId, fileId) {
  let records = loadedRecords
  const batch = records.find((record) => record.uploadId === uploadId)
  // A ready set may already have committed. Confirm the unchanged write before deleting.
  if (batch && needsAttachment(batch)) {
    records = await attachUploads(
      request,
      records,
      (record) => record.uploadId === uploadId,
      { allowExhausted: true }
    )
    if (
      records.some((record) => record.uploadId === uploadId && !record.saved)
    ) {
      return {
        response: renderUploadPage(h, request, records, {
          error: saveFailureMessage
        }).code(statusCodes.serviceUnavailable)
      }
    }
  }
  const saved = records.find(
    (record) => record.uploadId === uploadId && record.saved
  )
  if (saved) {
    if (saved.files.some((file) => file.fileId === fileId)) {
      const result = await removeSavedFile(request, uploadId, fileId)
      if (result.removalFailed) {
        return {
          response: removalFailurePage(h, request, result.records)
        }
      }
    }
    return { response: h.redirect(pagePath).code(statusCodes.seeOther) }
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
      return record.status === 'pending' || record.status === 'ready'
        ? withRemovedFileIds(record, [fileId])
        : record
    })
  })
  return moved
    ? { records: updated }
    : { response: h.redirect(pagePath).code(statusCodes.seeOther) }
}

export const removeUploadController = retryableOnContention({
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }
    const { uploadId, fileId } = request.params
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    let records = loaded.records
    for (let pass = 0; pass < maxRemovalPasses; pass++) {
      const result = fileId
        ? await removeFile(request, h, records, uploadId, fileId)
        : await discardUpload(request, h, records, uploadId)
      if (result.response) {
        return result.response
      }
      records = result.records
    }
    return renderUploadPage(h, request, records, {
      error: saveFailureMessage
    }).code(statusCodes.serviceUnavailable)
  }
})

export const saveUploadsController = retryableOnContention({
  async handler(request, h) {
    const prerequisite = requireSavedCommodities(request, h)
    if (prerequisite) {
      return prerequisite
    }
    const loaded = await loadUploads(request)
    if (loaded.restoreFailure) {
      return restoreFailurePage(h, request, loaded.restoreFailure)
    }
    // Send due removal writes and let an explicit Continue retry a temporarily exhausted set.
    const records = await attachUploads(
      request,
      await refreshRemovedBatches(request, loaded.records),
      (record) =>
        !record.attachConflict && (allRemoved(record) || attachStuck(record)),
      { allowExhausted: true }
    )
    const hasAttached = records.some(
      (record) => record.status === 'ready' && attachedFiles(record).length
    )

    if (records.some(blocksSave)) {
      return renderUploadPage(h, request, records, {
        error: saveFailureMessage
      }).code(statusCodes.serviceUnavailable)
    }
    if (records.some(inProgress)) {
      return renderUploadPage(h, request, records, {
        tableError: uploadingMessage
      }).code(statusCodes.badRequest)
    }
    if (
      records.some(
        (record) =>
          record.status === 'ready' &&
          visibleFiles(record).some(
            (file) => file.status === FileStatus.rejected
          )
      )
    ) {
      return renderUploadPage(h, request, records, {
        tableError: rejectedFilesMessage
      }).code(statusCodes.badRequest)
    }
    if (!hasAttached) {
      return renderUploadPage(h, request, records, {
        fileSelectorError: noUploadsMessage
      }).code(statusCodes.badRequest)
    }

    return h
      .redirect('/notification/review-extracted-information')
      .code(statusCodes.seeOther)
  }
})
