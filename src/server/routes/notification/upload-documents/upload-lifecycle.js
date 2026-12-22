import { audit } from '@defra/cdp-auditing'
import { UploadRefreshHeader } from '#/common/upload-refresh-headers.js'
import { FileStatus } from '#/server/common/constants/file-status.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { UploadStatus } from '#/server/common/constants/upload-status.js'
import { UploaderErrorCode } from '#/server/common/constants/uploader-error-code.js'
import { saveDocumentSet } from '#/server/services/supporting-documents/client.js'
import {
  classifyUploadStatus,
  getUploadStatus
} from '#/server/services/supporting-documents/uploader.js'
import {
  shownInVisit,
  attachStuck,
  needsAttachment,
  toUploaderFileStatus,
  updateUploads,
  uploads
} from './upload-state.js'
import { currentUploadVisit, joinUploadVisit } from './visit.js'

// Unused pickers older than this are pruned once CDP says the session is missing.
const pickerStaleMs = 10 * 60 * 1000

// No row polls a batch hidden from this visit, so page loads and Continue check it instead.
export async function refreshHiddenBatches(request, records) {
  const visitId = currentUploadVisit(request)
  const batches = records.filter(
    (record) =>
      record.status === UploadStatus.pending && !shownInVisit(record, visitId)
  )
  return batches.length ? refreshUploads(request, batches) : records
}

// Absent values are omitted, never sent as null; the BE rejects null.
function documentSet(request, record) {
  const removed = record.removedFileIds ?? []
  return {
    organisationId: request.auth.credentials.organisationId,
    uploadStatus: UploadStatus.ready,
    files: record.files.map(
      ({ status, uploadFile, uploadStartedAt, ...file }) => ({
        ...(uploadFile ?? {
          ...file,
          fileStatus: file.fileStatus ?? toUploaderFileStatus(status)
        }),
        ...(uploadStartedAt && { uploadStartedAt }),
        // A rejected file is never attached, so the set keeps its rejection rather than removing it.
        ...(status !== FileStatus.rejected &&
          removed.includes(file.fileId) && { removed: true })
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

function rejectedFileIds(record) {
  return new Set(
    (record?.files ?? [])
      .filter(({ status }) => status === FileStatus.rejected)
      .map(({ fileId }) => fileId)
  )
}

// FISB-79 records each rejection once, and FILE_VIRUS raises a security event.
// CDP keeps only allowed ECS fields, so the file name and organisation go in the message.
function logRejection(request, record, file) {
  const virus = file.errorCode === UploaderErrorCode.virus
  const event = {
    action: 'supporting-document-rejected',
    category: virus ? 'malware' : 'file',
    kind: virus ? 'alert' : 'event',
    outcome: 'failure',
    reason: file.errorCode
  }
  const { userId, organisationId } = request.auth.credentials
  const upload = { uploadId: record.uploadId, fileId: file.fileId }
  request.logger[virus ? 'warn' : 'info'](
    {
      event,
      error: { code: file.errorCode, message: file.errorMessage },
      user: { id: userId },
      'cdp-uploader': upload
    },
    `Supporting document ${file.filename} rejected for organisation ${organisationId}`
  )
  // The audit stream is CDP's record of security events and keeps fields OpenSearch drops.
  if (virus) {
    audit(
      {
        event,
        user: { id: userId },
        organization: { id: organisationId },
        file: { name: file.filename },
        'cdp-uploader': upload
      },
      'Supporting document rejected because CDP Uploader found a virus'
    )
  }
}

function logRejections(request, previous, refreshed) {
  const before = new Map(previous.map((record) => [record.uploadId, record]))
  for (const record of refreshed) {
    const alreadyRejected = rejectedFileIds(before.get(record.uploadId))
    for (const file of record.files ?? []) {
      if (
        file.status === FileStatus.rejected &&
        !alreadyRejected.has(file.fileId)
      ) {
        logRejection(request, record, file)
      }
    }
  }
}

// Applies uploader results and records any newly rejected files.
async function applyUploaderResults(request, change) {
  let previous = []
  const refreshed = await updateUploads(request, (records) => {
    previous = records
    return change(records)
  })
  logRejections(request, previous, refreshed)
  return refreshed
}

export function addInitiatedUpload(request, batch) {
  return updateUploads(request, (records) => [...records, batch])
}

async function refreshPickers(request, records, recover = false) {
  return (await checkPickers(request, records, recover)).records
}

// Continue cannot tell an unused picker from another tab's upload that missed its redirect until CDP answers.
export function recoverPickers(request, records) {
  return checkPickers(request, records, true)
}

async function checkPickers(request, records, recover) {
  const now = Date.now()
  const old = (record) => now - Date.parse(record.startedAt) > pickerStaleMs
  const candidates = records.filter(
    (record) =>
      record.status === UploadStatus.initiated && (recover || old(record))
  )
  const updates = await fetchUpdates(request, candidates)
  const unverified =
    recover &&
    candidates.some(({ uploadId }) => updates.get(uploadId).statusFailure)
  // CDP can still report "initiated" while reading the multipart request.
  for (const record of candidates) {
    const { status } = updates.get(record.uploadId)
    const missing = status === UploadStatus.lost && old(record)
    const submitted =
      status === UploadStatus.pending || status === UploadStatus.ready
    if (!missing && !(recover && submitted)) {
      updates.delete(record.uploadId)
    }
  }
  if (!updates.size) {
    return { records, unverified }
  }
  const latest = await applyUploaderResults(request, (current) =>
    current.flatMap((record) => {
      const update = updates.get(record.uploadId)
      if (!update || record.status !== UploadStatus.initiated) {
        return record
      }
      return update.status === UploadStatus.lost
        ? []
        : mergeUpdate(record, update)
    })
  )
  return { records: latest, unverified }
}

export function canCheck({ status }) {
  return status === UploadStatus.initiated || status === UploadStatus.pending
}

async function fetchUploadUpdate(request, record, returned) {
  try {
    const result = await getUploadStatus(record.statusUrl)
    const update = classifyUploadStatus(result)
    if (
      update.status === UploadStatus.initiated &&
      (returned || record.status === UploadStatus.pending)
    ) {
      update.status = UploadStatus.ready
      update.files = []
    }
    return {
      ...update,
      statusFailure: false,
      emptyTime: result.form?.uploadStartedAt === '',
      observedAt: new Date(
        returned ? request.info.received : Date.now()
      ).toISOString()
    }
  } catch (error) {
    request.logger.error({ err: error }, 'Failed to check upload status')
    return {
      statusFailure: true,
      ...(returned && {
        status: UploadStatus.pending,
        observedAt: new Date(request.info.received).toISOString()
      })
    }
  }
}

// Overlapping status checks can finish out of order, so a file CDP has finished with keeps its result.
function keepFinishedFiles(record, files) {
  const finished = new Map(
    (record.files ?? [])
      .filter(
        ({ status }) =>
          status === FileStatus.accepted || status === FileStatus.rejected
      )
      .map((file) => [file.fileId, file])
  )
  return files.map((file) =>
    file.status === FileStatus.pending && finished.has(file.fileId)
      ? finished.get(file.fileId)
      : file
  )
}

function mergeUpdate(record, { observedAt, emptyTime, ...update }) {
  if (update.files) {
    update.files = keepFinishedFiles(record, update.files)
  }
  const updated = { ...record, ...update }
  if (
    updated.status === UploadStatus.pending ||
    updated.status === UploadStatus.ready
  ) {
    updated.uploadedAt ??= observedAt
    if (emptyTime) {
      updated.files = update.files.map((file) => ({
        ...file,
        uploadStartedAt: updated.uploadedAt
      }))
    }
  }
  return updated
}

async function fetchUpdates(request, batches, returned = false) {
  return new Map(
    await Promise.all(
      batches.map(async (batch) => [
        batch.uploadId,
        await fetchUploadUpdate(request, batch, returned)
      ])
    )
  )
}

async function refreshUploads(request, batches, returned = false) {
  const updates = await fetchUpdates(request, batches, returned)
  return applyUploaderResults(request, (records) =>
    records.map((record) => {
      const update = updates.get(record.uploadId)
      if (!update || !canCheck(record)) {
        return record
      }
      return mergeUpdate(record, update)
    })
  )
}

export async function refreshUpload(request, record, returned) {
  const refreshed = await refreshUploads(request, [record], returned)
  return (
    refreshed.find(({ uploadId }) => uploadId === record.uploadId) ?? {
      status: UploadStatus.lost
    }
  )
}

function returnedUpload(request, records) {
  const { draftId, returnId, uploadId } = request.query
  const sameDraft = draftId === request.app.notificationDraft.id
  return records.find(
    (record) =>
      (sameDraft && returnId && record.returnId === returnId) ||
      (uploadId && record.uploadId === uploadId)
  )
}

// Only the first load after the uploader announces a return, even if another tab checked the batch first.
export function newlyReturnedUploadId(request, records) {
  const returned = returnedUpload(request, records)
  return returned && !returned.returnHandled ? returned.uploadId : undefined
}

function markReturnHandled(request, uploadId) {
  return updateUploads(request, (latest) =>
    latest.map((record) =>
      record.uploadId === uploadId ? { ...record, returnHandled: true } : record
    )
  )
}

async function checkReturnedUploads(request, records) {
  const { draftId, check } = request.query
  const sameDraft = draftId === request.app.notificationDraft.id
  const returned = returnedUpload(request, records)
  joinUploadVisit(request, returned)
  const latest =
    returned && !returned.returnHandled
      ? await markReturnHandled(request, returned.uploadId)
      : records
  if (returned && canCheck(returned)) {
    await refreshUpload(request, returned, true)
    return uploads(request)
  }
  if (sameDraft && check === '1') {
    return refreshUploads(
      request,
      latest.filter(({ status }) => status === UploadStatus.pending)
    )
  }
  return latest
}

export async function refreshPageUploads(request, records) {
  const checked = await checkReturnedUploads(request, records)
  const refreshed = await refreshHiddenBatches(request, checked)
  const { returnId, uploadId, check } = request.query
  const recover =
    !returnId &&
    !uploadId &&
    !check &&
    !request.headers[UploadRefreshHeader.picker] &&
    !request.headers[UploadRefreshHeader.resultsOnly]
  const current = await refreshPickers(request, refreshed, recover)
  return attachUploads(request, current)
}
